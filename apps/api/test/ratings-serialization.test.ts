import { eq, sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { clubs, players } from "@chess-club/db";
import { recomputeClubRatings } from "../src/services/ratings.js";
import { closeTestApp, createTestApp } from "./helpers/app.js";
import { seedClub } from "./helpers/seed.js";

it("waits for the club writer before reading the roster for repair", async () => {
  const testApp = await createTestApp();
  const { db } = testApp;
  let repair: ReturnType<typeof recomputeClubRatings> | undefined;
  try {
    const club = await seedClub(db);
    await db.transaction(async (tx) => {
      await tx.select({ id: clubs.id }).from(clubs).where(eq(clubs.id, club.id)).for("update");
      await tx.insert(players).values({ clubId: club.id, displayName: "Pending player" });
      repair = recomputeClubRatings(db, club.id);

      // Observe an actual lock wait instead of assuming a slow request is blocked.
      await expect.poll(async () => {
        await tx.execute(sql`SELECT pg_stat_clear_snapshot()`);
        const result = await tx.execute(sql`
          SELECT EXISTS (
            SELECT 1 FROM pg_stat_activity
            WHERE pg_backend_pid() = ANY(pg_blocking_pids(pid))
          ) AS waiting
        `);
        return result.rows[0]?.waiting;
      }, { timeout: 3000 }).toBe(true);
    });
    await expect(repair).resolves.toMatchObject({ playersUpdated: 1 });
  } finally {
    await closeTestApp(testApp);
  }
});
