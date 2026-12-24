import { matches, playerRatings, rounds, tournamentPlayers, tournaments } from "@chess-club/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRatedMatch } from "../../src/services/ratings.js";
import { closeTestApp, createTestApp, type TestApp } from "../helpers/app.js";
import { seedAuthenticatedOwner, seedPlayer, seedTournament } from "../helpers/seed.js";

describe("round playing dates", () => {
  let testApp: TestApp;
  beforeAll(async () => { testApp = await createTestApp(); });
  afterAll(async () => { await closeTestApp(testApp); });

  async function createRound(pairing: "manual" | "automatic" = "automatic") {
    const { app, db } = testApp;
    const { club, session } = await seedAuthenticatedOwner(db);
    const tournament = await seedTournament(db, { clubId: club.id, status: "active", format: "swiss" });
    const ids: string[] = [];
    for (const displayName of ["Ada", "Ben", "Cam"]) {
      const player = await seedPlayer(db, { clubId: club.id, displayName });
      ids.push(player.id);
      await db.insert(tournamentPlayers).values({ playerId: player.id, tournamentId: tournament.id });
    }
    const cookies = { sid: session.token };
    const response = await app.inject({
      method: "POST", url: `/tournaments/${tournament.id}/rounds`, cookies,
      payload: {
        startsOn: "2025-07-12T00:15:00+01:00",
        pairings: pairing === "manual" ? [{ whitePlayerId: ids[0], blackPlayerId: ids[1] }] : undefined
      }
    });
    expect(response.statusCode).toBe(201);
    const roundId: string = response.json().round.id;
    const edit = (startsOn: string) => app.inject({
      method: "PUT", url: `/rounds/${roundId}/starts-on`, cookies, payload: { startsOn }
    });
    const boards = () => db.select().from(matches).where(eq(matches.roundId, roundId)).orderBy(matches.boardNumber);
    const ratings = () => db.select().from(playerRatings).orderBy(playerRatings.playerId);
    return { club, tournament, cookies, roundId, edit, boards, ratings };
  }

  it("uses the submitted day for automatic boards and reschedules unplayed games and byes without replay", async () => {
    const { edit, boards, ratings } = await createRound();
    const before = await boards();
    expect(before).toHaveLength(2);
    expect(before.map(m => m.playedOn)).toEqual(["2025-07-12", "2025-07-12"]);
    expect(before.find(m => m.blackPlayerId === null)?.result).toBe(1);
    const originalRatings = await ratings();
    const response = await edit("2025-07-14T23:45:00-03:00");
    expect(response.statusCode).toBe(200);
    expect(response.json().round.startsOn).toBe("2025-07-15T02:45:00.000Z");
    expect(await boards()).toEqual(before.map(m => ({ ...m, playedOn: "2025-07-14" })));
    expect(await ratings()).toEqual(originalRatings);
  });

  it("replays dependent results after a date correction and leaves ratings untouched on a time-only edit", async () => {
    const { app, db } = testApp;
    const { club, tournament, cookies, edit, boards, ratings } = await createRound("manual");
    const first = (await boards()).find(m => m.blackPlayerId !== null)!;
    const [second] = await db.insert(matches).values({
      clubId: club.id, tournamentId: tournament.id,
      whitePlayerId: first.blackPlayerId!, blackPlayerId: first.whitePlayerId,
      playedOn: "2025-07-13"
    }).returning();
    for (const game of [first, second!]) {
      const response = await app.inject({
        method: "PUT", url: `/matches/${game.id}/result`, cookies, payload: { result: 1 }
      });
      expect(response.statusCode).toBe(200);
    }

    expect((await edit("2025-07-14T00:15:00+01:00")).statusCode).toBe(200);
    const [earlier, later] = await db.select().from(matches).where(isRatedMatch).orderBy(matches.playedOn);
    expect(earlier).toMatchObject({ id: second!.id, whiteLastPlayedBefore: null });
    expect(later).toMatchObject({
      id: first.id, playedOn: "2025-07-14", whiteLastPlayedBefore: second!.playedOn,
      whiteEloBefore: earlier!.blackEloAfter, blackEloBefore: earlier!.whiteEloAfter
    });
    const corrected = await ratings();
    for (const playerId of [first.whitePlayerId, first.blackPlayerId]) {
      expect(corrected.find(r => r.playerId === playerId)).toMatchObject({
        gamesPlayed: 2, lastGameDate: "2025-07-14", lastGameMatchId: first.id
      });
    }
    expect((await edit("2025-07-14T17:00:00+01:00")).statusCode).toBe(200);
    expect(await ratings()).toEqual(corrected);
  });

  it("leaves the date unchanged for completed tournaments", async () => {
    const { tournament, roundId, edit, boards } = await createRound();
    const { db } = testApp;
    await db.update(tournaments).set({ status: "completed" }).where(eq(tournaments.id, tournament.id));
    const original = await boards();
    expect((await edit("2025-07-20")).statusCode).toBe(400);
    expect(await boards()).toEqual(original);
    const [round] = await db.select().from(rounds).where(eq(rounds.id, roundId));
    expect(round!.startsOn!.toISOString()).toBe("2025-07-11T23:15:00.000Z");
  });
});
