import { ratingConfig } from "@chess-club/config";
import { clubs, matches, playerRatings, players, rounds, type Db } from "@chess-club/db";
import { and, desc, eq, isNotNull, isNull, not, or, sql } from "drizzle-orm";
import { matchRatingAuditValues } from "../lib/ratings/audit.js";
import { applyRatedMatch, defaultRatingProfile, type RatingProfile } from "../lib/ratings/ratings.js";

export type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const isRatedMatch = and(isNotNull(matches.result), isNotNull(matches.blackPlayerId))!;

// Group same-day tournaments before comparing their round numbers. The null flag
// puts unnumbered games last and COALESCE keeps row comparisons free of NULLs.
export const ratingRoundJoin = eq(rounds.id, matches.roundId);
const ratingMatchOrder = [
  matches.playedOn, matches.tournamentId, isNull(rounds.number),
  sql`coalesce(${rounds.number}, 0)`, matches.id
];
export const newestRatingFirst = ratingMatchOrder.map(column => desc(column));

export function matchInvolvesPlayer(playerId: string) {
  return or(eq(matches.whitePlayerId, playerId), eq(matches.blackPlayerId, playerId));
}

export function relativeRatingMatch(direction: "before" | "after", matchId: string) {
  const columns = sql.join(ratingMatchOrder, sql`, `);
  const operator = direction === "before" ? sql`<` : sql`>`;
  // Select the reference tuple by primary key using the same expressions as replay.
  return sql`(${columns}) ${operator} (
    SELECT ${columns} FROM ${matches} LEFT JOIN ${rounds} ON ${ratingRoundJoin}
    WHERE ${matches.id} = ${matchId}
  )`;
}

export async function lockClubRatings(tx: DbTransaction, clubId: string) {
  // Serialize mutations in this club through the end of the enclosing transaction.
  await tx.select({ id: clubs.id }).from(clubs).where(eq(clubs.id, clubId)).for("update");
}

export async function persistPlayerRating(
  tx: DbTransaction,
  clubId: string,
  playerId: string,
  profile: RatingProfile,
  lastGameMatchId: string | null
) {
  const state = {
    clubId,
    elo: profile.elo,
    glickoRating: profile.glicko.rating,
    glickoRd: profile.glicko.rd,
    glickoVol: profile.glicko.vol,
    gamesPlayed: profile.gamesPlayed,
    lastGameDate: profile.lastGameDate,
    lastGameMatchId,
    updatedAt: new Date()
  };
  await tx.insert(playerRatings)
    .values({ playerId, ...state })
    .onConflictDoUpdate({ target: playerRatings.playerId, set: state });
}

export async function recomputeClubRatings(db: Db | DbTransaction, clubId: string) {
  return db.transaction(async (tx) => {
    await lockClubRatings(tx, clubId);

    const clubPlayers = await tx.select({ id: players.id })
      .from(players)
      .where(eq(players.clubId, clubId));
    if (clubPlayers.length === 0) {
      return { playersUpdated: 0, message: "No players found in club" };
    }

    const states = new Map(clubPlayers.map(({ id }) => [id, {
      profile: defaultRatingProfile(ratingConfig),
      matchId: null as string | null
    }]));
    const ratedMatches = await tx.select({
      id: matches.id,
      whitePlayerId: matches.whitePlayerId,
      blackPlayerId: matches.blackPlayerId,
      result: matches.result,
      playedOn: matches.playedOn
    }).from(matches)
      .leftJoin(rounds, ratingRoundJoin)
      .where(and(eq(matches.clubId, clubId), isRatedMatch))
      .orderBy(...ratingMatchOrder);

    const clearAudit = matchRatingAuditValues(null);
    const auditFields = Object.keys(clearAudit) as Array<keyof typeof clearAudit>;
    await tx.update(matches)
      .set(clearAudit)
      .where(and(
        eq(matches.clubId, clubId),
        not(isRatedMatch),
        or(...auditFields.map((field) => isNotNull(matches[field])))
      ));

    for (const match of ratedMatches) {
      const { id, whitePlayerId, blackPlayerId, result, playedOn } = match;
      if (blackPlayerId === null || result === null) {
        throw new Error(`Rated match ${id} is missing a result or opponent`);
      }
      const white = states.get(whitePlayerId);
      const black = states.get(blackPlayerId);
      if (!white || !black) {
        throw new Error(`Match ${id} references a player outside the club`);
      }
      const applied = applyRatedMatch(white.profile, black.profile, result, new Date(playedOn), ratingConfig);
      if (!applied.black) {
        throw new Error(`Rated match ${id} did not produce both ratings`);
      }
      states.set(whitePlayerId, { profile: applied.white, matchId: id });
      states.set(blackPlayerId, { profile: applied.black, matchId: id });
      await tx.update(matches).set(matchRatingAuditValues(applied.audit)).where(eq(matches.id, id));
    }

    for (const [id, { profile, matchId }] of states) {
      await persistPlayerRating(tx, clubId, id, profile, matchId);
    }
    return { playersUpdated: states.size, message: "Ratings recomputed successfully" };
  });
}
