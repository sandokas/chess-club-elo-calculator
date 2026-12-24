import { ratingConfig } from "@chess-club/config";
import { matches, playerRatings, rounds } from "@chess-club/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchRatingAuditValues } from "../src/lib/ratings/audit.js";
import { getPlayerById } from "../src/services/players.js";
import { recomputeClubRatings } from "../src/services/ratings.js";
import { updateMatchResult } from "../src/services/tournaments.js";
import { createTestApp, type TestApp } from "./helpers/app.js";
import { seedAuthenticatedOwner, seedClub, seedPlayer, seedTournament } from "./helpers/seed.js";

describe("full club rating repair", () => {
  let testApp: TestApp;
  const playedOn = "2026-06-20";
  const legacyIds = [
    "10000000-0000-4000-8000-000000000000",
    "20000000-0000-4000-8000-000000000000",
    "30000000-0000-4000-8000-000000000000"
  ] as const;
  const readAudits = (clubId: string) => testApp.db.select().from(matches)
    .where(eq(matches.clubId, clubId)).orderBy(matches.id);
  const readRatings = async (clubId: string) => (await testApp.db.select().from(playerRatings)
    .where(eq(playerRatings.clubId, clubId)).orderBy(playerRatings.playerId))
    .map(({ updatedAt, ...rating }) => rating);

  beforeAll(async () => { testApp = await createTestApp(); });
  afterAll(async () => { await testApp.app.close(); });

  it("uses round order for legacy UUIDs across entry, replay, history, correction and undo", async () => {
    const { db } = testApp;
    const { club } = await seedAuthenticatedOwner(db);
    const { id: tournamentId } = await seedTournament(db, { clubId: club.id, status: "active" });
    const a = await seedPlayer(db, { clubId: club.id });
    const b = await seedPlayer(db, { clubId: club.id });
    const [one, two, three] = await db.insert(rounds)
      .values([1, 2, 3].map(number => ({ tournamentId, number }))).returning();
    const board = { clubId: club.id, tournamentId, playedOn, whitePlayerId: a.id, blackPlayerId: b.id };
    const [last, middle, first] = await db.insert(matches).values([
      { ...board, id: legacyIds[0], roundId: three!.id },
      { ...board, id: legacyIds[1], roundId: two!.id,
        whitePlayerId: b.id, blackPlayerId: a.id },
      { ...board, id: legacyIds[2], roundId: one!.id }
    ]).returning();
    const record = async (id: string, result: number | null) => {
      expect(await updateMatchResult(db, id, result)).toEqual({ match: { id, result } });
    };
    const history = async () => (await getPlayerById(db, a.id)).matches.map(m => m.id);

    await record(first!.id, 1);
    await record(middle!.id, 0.5);
    const beforeLast = await readRatings(club.id);
    await record(last!.id, 0);
    expect(await updateMatchResult(db, first!.id, null)).toMatchObject({ error: "ValidationError" });
    await record(last!.id, 1);
    const expected = await readRatings(club.id);
    const expectedAudits = await readAudits(club.id);
    await recomputeClubRatings(db, club.id);
    expect(await readAudits(club.id)).toEqual(expectedAudits);
    expect(await readRatings(club.id)).toEqual(expected);
    expect(await history()).toEqual([last!.id, middle!.id, first!.id]);
    await record(last!.id, null);
    expect(await readRatings(club.id)).toEqual(beforeLast);
    expect(await history()).toEqual([middle!.id, first!.id]);
  });

  it("groups same-day tournaments and places unnumbered games last within their tournament", async () => {
    const { db } = testApp;
    const club = await seedClub(db, {});
    const [early, late] = (await Promise.all([1, 2].map(() =>
      seedTournament(db, { clubId: club.id, status: "active" })
    ))).sort((a, b) => a.id.localeCompare(b.id));
    const white = await seedPlayer(db, { clubId: club.id });
    const black = await seedPlayer(db, { clubId: club.id });
    const [round] = await db.insert(rounds).values({ tournamentId: early!.id, number: 2 }).returning();
    const board = { clubId: club.id, playedOn, whitePlayerId: white.id, blackPlayerId: black.id };
    const [other, unnumbered, numbered] = await db.insert(matches).values([
      { ...board, tournamentId: late!.id, id: legacyIds[0] },
      { ...board, tournamentId: early!.id, id: legacyIds[1] },
      { ...board, tournamentId: early!.id, id: legacyIds[2], roundId: round!.id }
    ]).returning();
    for (const game of [numbered!, unnumbered!, other!]) {
      expect(await updateMatchResult(db, game.id, 0.5)).toHaveProperty("match.id", game.id);
    }
    await recomputeClubRatings(db, club.id);
    expect((await getPlayerById(db, white.id)).matches.map(m => m.id))
      .toEqual([other!.id, unnumbered!.id, numbered!.id]);
    expect(await updateMatchResult(db, other!.id, null)).toHaveProperty("match.result", null);
    expect((await db.select().from(playerRatings)).map(r => r.lastGameMatchId))
      .toEqual([unnumbered!.id, unnumbered!.id]);
  });

  it("restores incremental audits and current ratings in canonical order", async () => {
    const { db } = testApp;
    const { club, session } = await seedAuthenticatedOwner(db);
    const tournament = await seedTournament(db, { clubId: club.id, status: "active" });
    const white = await seedPlayer(db, { clubId: club.id });
    const black = await seedPlayer(db, { clubId: club.id, active: false });
    const opponent = await seedPlayer(db, { clubId: club.id });
    const otherClub = await seedClub(db, {});
    await seedPlayer(db, { clubId: otherClub.id });
    const otherRatings = await db.select().from(playerRatings).where(eq(playerRatings.clubId, otherClub.id));

    const [later] = await db.insert(matches).values({
      clubId: club.id, tournamentId: tournament.id,
      whitePlayerId: opponent.id, blackPlayerId: white.id, playedOn: "2026-06-21"
    }).returning();
    const [first, second] = await db.insert(matches).values([
      { clubId: club.id, tournamentId: tournament.id, whitePlayerId: white.id, blackPlayerId: black.id, playedOn },
      { clubId: club.id, tournamentId: tournament.id, whitePlayerId: black.id, blackPlayerId: white.id, playedOn }
    ]).returning();
    const [sameDateFirst, sameDateSecond] = [first!, second!].sort((a, b) => a.id.localeCompare(b.id));
    for (const [match, result] of [[sameDateFirst!, 1], [sameDateSecond!, 0.5], [later!, 0]] as const) {
      expect(await updateMatchResult(db, match.id, result)).toEqual({ match: { id: match.id, result } });
    }

    const expectedAudits = await readAudits(club.id);
    const expectedRatings = await readRatings(club.id);
    expect(expectedRatings.find((row) => row.playerId === white.id)).toMatchObject({
      gamesPlayed: 3, lastGameDate: later!.playedOn, lastGameMatchId: later!.id
    });

    await db.update(matches).set(matchRatingAuditValues(null)).where(eq(matches.clubId, club.id));
    await db.update(playerRatings).set({ gamesPlayed: 0, lastGameDate: null, lastGameMatchId: first!.id })
      .where(eq(playerRatings.clubId, club.id));
    await db.delete(playerRatings).where(eq(playerRatings.playerId, black.id));

    const response = await testApp.app.inject({
      method: "POST",
      url: `/clubs/${club.id}/ratings/recompute`,
      cookies: { sid: session.token }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ playersUpdated: 3 });
    expect(await readAudits(club.id)).toEqual(expectedAudits);
    expect(await readRatings(club.id)).toEqual(expectedRatings);
    expect(await db.select().from(playerRatings).where(eq(playerRatings.clubId, otherClub.id)))
      .toEqual(otherRatings);
  });

  it("resets stale ratings when the only matches are byes or unplayed", async () => {
    const { db } = testApp;
    const club = await seedClub(db, {});
    const tournament = await seedTournament(db, { clubId: club.id });
    const white = await seedPlayer(db, { clubId: club.id });
    const black = await seedPlayer(db, { clubId: club.id });
    const [bye] = await db.insert(matches).values([
      { clubId: club.id, tournamentId: tournament.id, playedOn, whitePlayerId: white.id,
        result: 1, whiteEloAfter: ratingConfig.defaultElo + 12 },
      { clubId: club.id, tournamentId: tournament.id, playedOn, whitePlayerId: white.id,
        blackPlayerId: black.id, blackLastPlayedBefore: playedOn }
    ]).returning();
    await db.update(playerRatings).set({
      elo: ratingConfig.defaultElo + 12, gamesPlayed: 1, lastGameDate: playedOn, lastGameMatchId: bye!.id
    }).where(eq(playerRatings.playerId, white.id));

    expect(await recomputeClubRatings(db, club.id)).toMatchObject({ playersUpdated: 2 });
    const repairedRatings = await db.select().from(playerRatings).where(eq(playerRatings.clubId, club.id));
    for (const rating of repairedRatings) {
      expect(rating).toMatchObject({
        elo: ratingConfig.defaultElo,
        glickoRating: ratingConfig.g2DefaultRating,
        glickoRd: ratingConfig.g2DefaultRd,
        glickoVol: ratingConfig.g2DefaultVol,
        gamesPlayed: 0,
        lastGameDate: null,
        lastGameMatchId: null
      });
    }
    const repairedMatches = await db.select().from(matches).where(eq(matches.clubId, club.id));
    expect(repairedMatches).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: bye!.id, result: 1, ...matchRatingAuditValues(null) }),
      expect.objectContaining({ blackPlayerId: black.id, result: null, ...matchRatingAuditValues(null) })
    ]));
  });

  it("rolls back audit and rating changes when player rating persistence fails", async () => {
    const { db } = testApp;
    const club = await seedClub(db, {});
    const tournament = await seedTournament(db, { clubId: club.id });
    const white = await seedPlayer(db, { clubId: club.id });
    const black = await seedPlayer(db, { clubId: club.id });
    const [match] = await db.insert(matches).values({
      clubId: club.id, tournamentId: tournament.id, whitePlayerId: white.id, blackPlayerId: black.id,
      playedOn, result: 1
    }).returning();

    await expect(db.transaction(async (tx) => {
      const originalRatings = await tx.select().from(playerRatings)
        .where(eq(playerRatings.clubId, club.id)).orderBy(playerRatings.playerId);
      await tx.execute(sql`
        CREATE FUNCTION pg_temp.reject_rating_repair() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF EXISTS (SELECT 1 FROM player_ratings WHERE club_id = NEW.club_id AND games_played > 0) THEN
            RAISE EXCEPTION 'forced rating repair failure';
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER reject_rating_repair BEFORE UPDATE ON player_ratings
        FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_rating_repair();
      `);

      await expect(recomputeClubRatings(tx, club.id)).rejects.toHaveProperty("cause.message", "forced rating repair failure");
      expect(await tx.select().from(matches).where(eq(matches.id, match!.id))).toEqual([match]);
      expect(await tx.select().from(playerRatings)
        .where(eq(playerRatings.clubId, club.id)).orderBy(playerRatings.playerId)).toEqual(originalRatings);
      tx.rollback();
    })).rejects.toThrow("Rollback");
  });
});
