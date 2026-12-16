import { ratingConfig } from "@chess-club/config";
import { matches, playerRatings } from "@chess-club/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchRatingAuditValues } from "../src/lib/ratings/audit.js";
import { recomputeClubRatings } from "../src/services/ratings.js";
import { updateMatchResult } from "../src/services/tournaments.js";
import { createTestApp, type TestApp } from "./helpers/app.js";
import { seedAuthenticatedOwner, seedClub, seedPlayer, seedTournament } from "./helpers/seed.js";

describe("full club rating repair", () => {
  let testApp: TestApp;
  const playedOn = "2026-06-20";

  beforeAll(async () => { testApp = await createTestApp(); });
  afterAll(async () => { await testApp.app.close(); });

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

    const readAudits = () => db.select().from(matches)
      .where(eq(matches.clubId, club.id)).orderBy(matches.id);
    const readRatings = async () => (await db.select().from(playerRatings)
      .where(eq(playerRatings.clubId, club.id)).orderBy(playerRatings.playerId))
      .map(({ updatedAt, ...rating }) => rating);
    const expectedAudits = await readAudits();
    const expectedRatings = await readRatings();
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
    expect(await readAudits()).toEqual(expectedAudits);
    expect(await readRatings()).toEqual(expectedRatings);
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
