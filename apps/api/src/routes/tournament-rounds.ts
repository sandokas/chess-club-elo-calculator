import { type FastifyInstance } from "fastify";
import { eq, ne, and, isNull, sql } from "drizzle-orm";
import { tournaments, rounds, matches, tournamentPlayers } from "@chess-club/db";
import { z } from "zod";
import { resolveClubIdFromRound, resolveClubIdFromTournament } from "../lib/auth/rbac.js";
import { createNotFoundError, createValidationError } from "../lib/errors.js";
import { eligiblePlayers, generateSwissPairings } from "../lib/swiss-pairing.js";
import { incrementPairingCounts } from "../services/pairings.js";
import { isRatedMatch, lockClubRatings, recomputeClubRatings } from "../services/ratings.js";
import { updateMatchResult } from "../services/tournaments.js";

const roundStart = z.union([z.iso.date(), z.iso.datetime({ offset: true, local: true })])
  .refine(value => Number.isFinite(Date.parse(value)));

function roundDates(value = new Date().toISOString()) {
  // Keep the submitted calendar day even when the start falls on another UTC date.
  return { startsOn: new Date(value), playedOn: value.slice(0, 10) };
}

const roundInput = z.object({
  startsOn: roundStart.optional(),
  pairings: z.array(z.object({
    whitePlayerId: z.string().uuid(),
    blackPlayerId: z.string().uuid().nullable()
  })).min(1).optional()
});

interface TournamentParams {
  id: string;
}

export async function registerTournamentRoundsRoutes(app: FastifyInstance) {
  // Round management endpoints
  app.post<{ Params: TournamentParams; Body: unknown }>("/tournaments/:id/rounds", { preHandler: [app.auth.requireTournamentClubRole("organizer")] }, async (request, reply) => {
    const input = roundInput.safeParse(request.body);
    if (!input.success) return reply.status(400).send({ error: "ValidationError", message: "Check the round date and complete every board." });
    const { startsOn, pairings: manual } = input.data;
      
    const tournamentId = request.params.id;
    const clubId = await resolveClubIdFromTournament(app.db, tournamentId);
    if (!clubId) throw createNotFoundError("Tournament not found");

    const round = await app.db.transaction(async (tx) => {
      // Late registration can turn a bye into a pending game before the next round.
      await lockClubRatings(tx, clubId);
      const [tournament] = await tx.select().from(tournaments)
        .where(eq(tournaments.id, tournamentId)).for("update");
      if (!tournament) throw createNotFoundError("Tournament not found");
      if (tournament.status === "completed") throw createValidationError("Tournament is completed.");

      const [last] = await tx.select({ maxRound: sql`MAX(${rounds.number})`.mapWith(Number) })
        .from(rounds).where(eq(rounds.tournamentId, tournamentId));
      const nextRoundNumber = (last?.maxRound || 0) + 1;
      if (tournament.totalRounds && nextRoundNumber > tournament.totalRounds) {
        throw createValidationError(`Cannot generate more rounds. Tournament has ${tournament.totalRounds} total rounds.`);
      }

      const [incomplete] = await tx.select({ id: matches.id }).from(matches)
        .innerJoin(rounds, eq(rounds.id, matches.roundId))
        .where(and(eq(rounds.tournamentId, tournamentId), isNull(matches.result)))
        .limit(1);
      if (incomplete) throw createValidationError("Cannot generate new round while previous matches have no results");

      let pairings;
      if (manual) {
        const roster = await tx.select({ id: tournamentPlayers.playerId }).from(tournamentPlayers)
          .where(eligiblePlayers(tournamentId, nextRoundNumber));
        const available = new Set(roster.map(player => player.id));
        for (const board of manual) {
          if (!available.delete(board.whitePlayerId) ||
              (board.blackPlayerId !== null && !available.delete(board.blackPlayerId))) {
            throw createValidationError("Choose each eligible tournament player at most once.");
          }
        }
        pairings = manual.map((board, index) => ({ ...board, boardNumber: index + 1 }));
      } else {
        if (tournament.format === "manual" || tournament.pairingMethod === "manual") {
          throw createValidationError("Enter the pairings for this round.");
        }
        pairings = await generateSwissPairings(tx, tournamentId, nextRoundNumber, {
          pairingMethod: tournament.pairingMethod || "seeded_by_rating",
          roundNumber: nextRoundNumber
        });
      }
      if (pairings.length === 0) {
        throw createValidationError("Unable to generate pairings - not enough players or all players dropped out");
      }

      const dates = roundDates(startsOn);
      const [round] = await tx.insert(rounds).values({
        tournamentId: tournament.id,
        number: nextRoundNumber,
        status: "scheduled",
        startsOn: dates.startsOn
      }).returning({ id: rounds.id });
      if (!round) throw new Error("Failed to create round");

      for (const pairing of pairings) {
        await tx.insert(matches).values({
          clubId: tournament.clubId,
          tournamentId: tournament.id,
          roundId: round.id,
          whitePlayerId: pairing.whitePlayerId,
          blackPlayerId: pairing.blackPlayerId,
          boardNumber: pairing.boardNumber,
          playedOn: dates.playedOn,
          result: pairing.blackPlayerId === null ? 1 : null
        });

        if (pairing.blackPlayerId !== null) {
          await incrementPairingCounts(tx, tournament.id, pairing.whitePlayerId, pairing.blackPlayerId);
        }
      }
      return { id: round.id, number: nextRoundNumber, matches: pairings };
    });
    return reply.status(201).send({ round });
  });

  app.put<{ Params: { id: string }; Body: { startsOn: string } }>("/rounds/:id/starts-on", { preHandler: [app.auth.requireRoundClubRole("organizer")] }, async (request, reply) => {
    const input = roundStart.safeParse(request.body?.startsOn);
    if (!input.success) {
      return reply.status(400).send({ error: "ValidationError", message: "startsOn must be a valid date" });
    }

    const { startsOn, playedOn } = roundDates(input.data);
    const roundId = request.params.id;
    const clubId = await resolveClubIdFromRound(app.db, roundId);
    if (!clubId) throw createNotFoundError("Round not found");
    const round = await app.db.transaction(async (tx) => {
      await lockClubRatings(tx, clubId);
      const [tournament] = await tx.select({ status: tournaments.status }).from(tournaments)
        .innerJoin(rounds, eq(tournaments.id, rounds.tournamentId))
        .where(eq(rounds.id, roundId))
        .for("update");
      if (!tournament) throw createNotFoundError("Round not found");
      if (tournament.status === "completed") throw createValidationError("Tournament is completed.");

      const [updated] = await tx.update(rounds).set({ startsOn })
        .where(eq(rounds.id, roundId))
        .returning({
          id: rounds.id, tournamentId: rounds.tournamentId, number: rounds.number,
          status: rounds.status, startsOn: rounds.startsOn
        });

      const changed = await tx.update(matches).set({ playedOn })
        .where(and(eq(matches.clubId, clubId), eq(matches.roundId, roundId), ne(matches.playedOn, playedOn)))
        .returning({ rated: isRatedMatch });
      if (changed.some(({ rated }) => rated)) {
        await recomputeClubRatings(tx, clubId);
      }
      return updated;
    });
    return reply.status(200).send({ round });
  });

  app.get<{ Params: TournamentParams }>("/tournaments/:id/rounds", { preHandler: [app.auth.requireTournamentClubRole("member")] }, async (request, reply) => {
    const result = await app.db.execute(sql`
      SELECT
        r.id,
        r.number,
        r.status,
        r.starts_on AS "startsOn",
        r.created_at AS "createdAt",
        COUNT(m.id)::int AS "matchCount"
      FROM rounds r
      LEFT JOIN matches m ON m.round_id = r.id
      WHERE r.tournament_id = ${request.params.id}
      GROUP BY r.id
      ORDER BY r.number ASC
    `);

    return { rounds: result.rows };
    
  });

  app.delete<{ Params: { id: string } }>("/rounds/:id", { preHandler: [app.auth.requireRoundClubRole("organizer")] }, async (request, reply) => {
    // Check if round exists
    const roundResult = await app.db.select({ id: rounds.id }).from(rounds).where(eq(rounds.id, request.params.id)).limit(1);

    if (roundResult.length === 0) {
        return reply.status(404).send({
          error: "NotFound",
          message: "Round not found"
        });
      }

    // Check if any matches in the round have results (excluding bye matches)
    const matchesWithResultsResult = await app.db.select({ count: sql`COUNT(*)`.mapWith(Number) }).from(matches).where(and(eq(matches.roundId, request.params.id), isRatedMatch));

    if ((matchesWithResultsResult[0]?.count || 0) > 0) {
        return reply.status(400).send({
          error: "ValidationError",
          message: "Cannot delete round with match results. Please undo match results first by setting them to null."
        });
      }

    // Delete all matches associated with the round
    await app.db.delete(matches).where(eq(matches.roundId, request.params.id));

    // Delete the round
    await app.db.delete(rounds).where(eq(rounds.id, request.params.id));

    return reply.status(204).send();
    
  });

  // Match result endpoints
  app.put<{ Params: { id: string }; Body: { result: number | null } }>("/matches/:id/result", { preHandler: [app.auth.requireMatchClubRole("organizer")] }, async (request, reply) => {
    const { result } = request.body;

    if (result !== null && result !== 1 && result !== 0.5 && result !== 0) {
        return reply.status(400).send({
          error: "ValidationError",
          message: "result must be 1 (white wins), 0.5 (draw), 0 (black wins), or null to undo"
        });
      }

    const updateResult = await updateMatchResult(app.db, request.params.id, result);
    if (!updateResult) {
        return reply.status(404).send({
          error: "NotFound",
          message: "Match not found"
        });
      }

    if ("error" in updateResult) {
        return reply.status(400).send({
          error: updateResult.error,
          message: updateResult.message
        });
      }

    return reply.status(200).send(updateResult);
    
  });

  app.get<{ Params: { id: string } }>("/rounds/:id/matches", { preHandler: [app.auth.requireRoundClubRole("member")] }, async (request, reply) => {
    const result = await app.db.execute(sql`
      SELECT
        m.id,
        m.white_player_id AS "whitePlayerId",
        wp.display_name AS "whitePlayerName",
        m.black_player_id AS "blackPlayerId",
        bp.display_name AS "blackPlayerName",
        m.result,
        m.played_on AS "playedOn",
        m.board_number AS "boardNumber"
      FROM matches m
      JOIN players wp ON wp.id = m.white_player_id
      JOIN players bp ON bp.id = m.black_player_id
      WHERE m.round_id = ${request.params.id}
      ORDER BY m.board_number ASC
    `);

    return { matches: result.rows };

  });
}
