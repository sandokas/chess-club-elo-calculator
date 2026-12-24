import type { FastifyInstance } from "fastify";
import { eq, and, sql, isNull, desc } from "drizzle-orm";
import { tournaments, players, tournamentPlayers, matches, rounds, type Db } from "@chess-club/db";
import {
  addPlayerToTournamentSchema, createPlayerInTournamentSchema, updateTournamentPlayerSchema,
  type AddPlayerToTournamentInput, type CreatePlayerInTournamentInput
} from "../lib/schemas/tournament-player.js";
import { parseBody } from "../lib/validate.js";
import { createNotFoundError, createValidationError } from "../lib/errors.js";
import { resolveClubIdFromTournament } from "../lib/auth/rbac.js";
import { matchRatingAuditValues } from "../lib/ratings/audit.js";
import { createPlayer } from "../services/players.js";
import { incrementPairingCounts } from "../services/pairings.js";
import { lockClubRatings, type DbTransaction } from "../services/ratings.js";

type TournamentParams = {
  id: string;
};

async function fillFirstRoundBye(tx: DbTransaction, tournamentId: string, roundId: string, playerId: string) {
  // A bye already has a board and a playing date. Reuse both and remove its automatic win.
  const [bye] = await tx.select({ id: matches.id, whitePlayerId: matches.whitePlayerId })
    .from(matches)
    .where(and(eq(matches.tournamentId, tournamentId), eq(matches.roundId, roundId), isNull(matches.blackPlayerId)))
    .orderBy(matches.boardNumber, matches.id)
    .limit(1)
    .for("update");
  if (!bye) return;

  await tx.update(matches)
    .set({ blackPlayerId: playerId, result: null, ...matchRatingAuditValues(null) })
    .where(eq(matches.id, bye.id));
  await incrementPairingCounts(tx, tournamentId, bye.whitePlayerId, playerId);
}

async function registerPlayer(
  db: Db,
  tournamentId: string,
  input: AddPlayerToTournamentInput | CreatePlayerInTournamentInput
) {
  const clubId = await resolveClubIdFromTournament(db, tournamentId);
  if (!clubId) throw createNotFoundError("Tournament not found");

  return db.transaction(async (tx) => {
    await lockClubRatings(tx, clubId);
    const [tournament] = await tx.select({ status: tournaments.status })
      .from(tournaments).where(eq(tournaments.id, tournamentId)).for("update");
    if (!tournament) throw createNotFoundError("Tournament not found");

    let roundId: string | undefined;
    if (tournament.status === "active") {
      // A later round can exist even if round one's status still says scheduled.
      const [latest] = await tx.select({ id: rounds.id, number: rounds.number, status: rounds.status })
        .from(rounds).where(eq(rounds.tournamentId, tournamentId))
        .orderBy(desc(rounds.number)).limit(1);
      if (latest?.number !== 1 || latest.status === "completed") {
        throw createValidationError("Can only add players during first round or in draft status");
      }
      roundId = latest.id;
    } else if (tournament.status !== "draft") {
      throw createValidationError("Can only add players to tournaments in draft status");
    }

    let playerId: string;
    if ("playerId" in input) {
      playerId = input.playerId;
      const [player] = await tx.select({ clubId: players.clubId }).from(players).where(eq(players.id, playerId));
      if (!player) throw createNotFoundError("Player not found");
      if (player.clubId !== clubId) throw createValidationError("Player belongs to a different club");
    } else {
      playerId = (await createPlayer(tx, clubId, input.displayName)).id;
    }

    const [registration] = await tx.insert(tournamentPlayers)
      .values({ tournamentId, playerId })
      .onConflictDoNothing()
      .returning({ tournamentId: tournamentPlayers.tournamentId, playerId: tournamentPlayers.playerId });
    if (!registration) throw createValidationError("Player already in tournament");
    if (roundId) await fillFirstRoundBye(tx, tournamentId, roundId, playerId);
    return registration;
  });
}

export async function registerTournamentPlayerRoutes(app: FastifyInstance) {
  app.post<{ Params: TournamentParams; Body: AddPlayerToTournamentInput }>("/tournaments/:id/players", { preHandler: [app.auth.requireTournamentClubRole("organizer")] }, async (request, reply) => {
    const input = parseBody(addPlayerToTournamentSchema, request.body);
    const tournamentPlayer = await registerPlayer(app.db, request.params.id, input);
    return reply.status(201).send({ tournamentPlayer });
  });

  app.post<{ Params: TournamentParams; Body: CreatePlayerInTournamentInput }>("/tournaments/:id/players/new", { preHandler: [app.auth.requireTournamentClubRole("organizer")] }, async (request, reply) => {
    const input = parseBody(createPlayerInTournamentSchema, request.body);
    const tournamentPlayer = await registerPlayer(app.db, request.params.id, input);
    return reply.status(201).send({ tournamentPlayer });
  });

  // Remove player from tournament
  app.delete<{ Params: TournamentParams & { playerId: string } }>("/tournaments/:id/players/:playerId", { preHandler: [app.auth.requireTournamentClubRole("organizer")] }, async (request, reply) => {
    const { id: tournamentId, playerId } = request.params;

    // Check tournament exists and is in draft status
    const tournamentResult = await app.db.select({ id: tournaments.id, status: tournaments.status }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    if (tournamentResult.length === 0 || !tournamentResult[0]) {
      throw createNotFoundError("Tournament not found");
    }

    if (tournamentResult[0]?.status !== "draft") {
      throw createValidationError("Can only remove players from tournaments in draft status");
    }

    const tournamentPlayerResult = await app.db.select({ tournamentId: tournamentPlayers.tournamentId, playerId: tournamentPlayers.playerId }).from(tournamentPlayers).where(and(eq(tournamentPlayers.tournamentId, tournamentId), eq(tournamentPlayers.playerId, playerId))).limit(1);

    if (tournamentPlayerResult.length === 0) {
      throw createNotFoundError("Player not in tournament");
    }

    await app.db.delete(tournamentPlayers).where(and(eq(tournamentPlayers.tournamentId, tournamentId), eq(tournamentPlayers.playerId, playerId)));

    return reply.status(200).send({ message: "Player removed from tournament successfully" });
  });

  // Mark player as dropout
  app.put<{ Params: TournamentParams & { playerId: string }; Body: { droppedOutRound: number } }>("/tournaments/:id/players/:playerId/dropout", { preHandler: [app.auth.requireTournamentClubRole("organizer")] }, async (request, reply) => {
    const body = parseBody(updateTournamentPlayerSchema, request.body);
    const { droppedOutRound } = body;
    const { id: tournamentId, playerId } = request.params;

    // Check tournament exists and is active
    const tournamentResult = await app.db.select({ id: tournaments.id, status: tournaments.status }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    if (tournamentResult.length === 0 || !tournamentResult[0]) {
      throw createNotFoundError("Tournament not found");
    }

    const tournament = tournamentResult[0];

    if (!tournament) {
      throw createNotFoundError("Tournament not found");
    }

    if (tournament.status !== "active") {
      throw createValidationError("Can only mark dropout for active tournaments");
    }

    const result = await app.db.update(tournamentPlayers)
      .set({ droppedOutRound })
      .where(and(eq(tournamentPlayers.tournamentId, tournamentId), eq(tournamentPlayers.playerId, playerId)))
      .returning();

    if (result.length === 0) {
      throw createNotFoundError("Player not in tournament");
    }

    return reply.status(200).send({ tournamentPlayer: { tournamentId: result[0]?.tournamentId, playerId: result[0]?.playerId, droppedOutRound: result[0]?.droppedOutRound } });
  });

  // List tournament players
  app.get<{ Params: TournamentParams }>("/tournaments/:id/players", { preHandler: [app.auth.requireTournamentClubRole("member")] }, async (request, reply) => {
    const result = await app.db.execute(sql`
      SELECT
        tp.player_id AS "playerId",
        p.display_name AS "displayName",
        tp.seed,
        tp.dropped_out_round AS "droppedOutRound",
        tp.white_count AS "whiteCount",
        tp.black_count AS "blackCount",
        COALESCE(SUM(CASE WHEN m.result = 1 THEN 1 WHEN m.result = 0.5 THEN 0.5 WHEN m.result = 0 THEN 0 END), 0) AS points,
        COUNT(DISTINCT m.id)::int AS "matchesPlayed"
      FROM tournament_players tp
      JOIN players p ON p.id = tp.player_id
      LEFT JOIN matches m ON (m.white_player_id = tp.player_id OR m.black_player_id = tp.player_id)
        AND m.tournament_id = tp.tournament_id
        AND m.result IS NOT NULL
      WHERE tp.tournament_id = ${request.params.id}
      GROUP BY tp.player_id, p.display_name, tp.seed, tp.dropped_out_round, tp.white_count, tp.black_count
      ORDER BY points DESC, p.display_name ASC
    `);

    return reply.send({ players: result.rows });
  });
}
