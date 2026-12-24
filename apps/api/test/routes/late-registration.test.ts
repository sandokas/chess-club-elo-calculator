import { matches, playerRatings, players, rounds, tournamentPlayers } from "@chess-club/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchRatingAuditValues } from "../../src/lib/ratings/audit.js";
import { createTestApp, type TestApp } from "../helpers/app.js";
import { seedAuthenticatedOwner, seedPlayer, seedTournament } from "../helpers/seed.js";

describe("first round registration", () => {
  let testApp: TestApp;
  beforeAll(async () => { testApp = await createTestApp(); });
  afterAll(async () => { await testApp.app.close(); });

  async function firstRound() {
    const { db, app } = testApp;
    const { club, session } = await seedAuthenticatedOwner(db);
    const tournament = await seedTournament(db, { clubId: club.id, status: "active" });
    const white = await seedPlayer(db, { clubId: club.id });
    await db.insert(tournamentPlayers).values({ tournamentId: tournament.id, playerId: white.id });
    const cookies = { sid: session.token };
    const url = `/tournaments/${tournament.id}`;
    const response = await app.inject({
      method: "POST", url: `${url}/rounds`, cookies,
      payload: {
        startsOn: "2025-07-10T00:15:00+01:00",
        pairings: [{ whitePlayerId: white.id, blackPlayerId: null }]
      }
    });
    expect(response.statusCode).toBe(201);
    const [bye] = await db.select().from(matches);
    expect(bye).toMatchObject({ whitePlayerId: white.id, blackPlayerId: null, result: 1 });
    const add = (payload: { playerId: string } | { displayName: string }) => app.inject({
      method: "POST", url: `${url}/players${"displayName" in payload ? "/new" : ""}`, cookies, payload
    });
    return { club, tournament, bye: bye!, white, add };
  }

  it.each(["existing", "new"])("converts the bye in place for a late entrant (%s player)", async (kind) => {
    const { db } = testApp;
    const { club, tournament, bye, add } = await firstRound();
    const input = kind === "existing"
      ? { playerId: (await seedPlayer(db, { clubId: club.id })).id }
      : { displayName: "Late entrant" };
    const response = await add(input);
    expect(response.statusCode).toBe(201);
    const { playerId } = response.json().tournamentPlayer;
    expect(playerId).toEqual(input.playerId ?? expect.any(String));
    expect(await db.select().from(matches)).toMatchObject([{
      id: bye.id, roundId: bye.roundId, boardNumber: bye.boardNumber, playedOn: bye.playedOn,
      whitePlayerId: bye.whitePlayerId, blackPlayerId: playerId, result: null,
      ...matchRatingAuditValues(null)
    }]);
    const roster = await db.select().from(tournamentPlayers)
      .where(eq(tournamentPlayers.tournamentId, tournament.id));
    expect(roster).toEqual(expect.arrayContaining([
      expect.objectContaining({ playerId: bye.whitePlayerId, whiteCount: 1, blackCount: 0 }),
      expect.objectContaining({ playerId, whiteCount: 0, blackCount: 1 })
    ]));
    expect(await db.select().from(playerRatings)).toMatchObject([{ gamesPlayed: 0 }, { gamesPlayed: 0 }]);
  });

  it("keeps the bye when registration duplicates a player or name", async () => {
    const { db } = testApp;
    const { bye, white, add } = await firstRound();
    expect((await add({ playerId: white.id })).statusCode).toBe(400);
    expect((await add({ displayName: white.displayName })).statusCode).toBe(400);
    expect(await db.select().from(tournamentPlayers)).toHaveLength(1);
    expect(await db.select().from(matches)).toEqual([bye]);
  });

  it("uses the only bye once when two players join concurrently", async () => {
    const { db } = testApp;
    const { bye, add } = await firstRound();
    const responses = await Promise.all(["Ada", "Ben"].map(displayName => add({ displayName })));
    expect(responses.map(r => r.statusCode)).toEqual([201, 201]);
    const boards = await db.select().from(matches);
    expect(boards).toMatchObject([{ id: bye.id, result: null }]);
    expect(responses.map(r => r.json().tournamentPlayer.playerId)).toContain(boards[0]!.blackPlayerId);
    const roster = await db.select().from(tournamentPlayers);
    expect(roster).toHaveLength(3);
    expect(roster.filter(p => p.whiteCount === 1)).toHaveLength(1);
    expect(roster.filter(p => p.blackCount === 1)).toHaveLength(1);
  });

  it("preserves a past bye and rejects registration once round two exists", async () => {
    const { db } = testApp;
    const { tournament, bye, add } = await firstRound();
    await db.insert(rounds).values({ tournamentId: tournament.id, number: 2 });
    const response = await add({ displayName: "Late entrant" });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/first round/i);
    expect(await db.select().from(players)).toHaveLength(1);
    expect(await db.select().from(matches)).toEqual([bye]);
  });
});
