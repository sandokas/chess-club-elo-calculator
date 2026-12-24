import { tournamentPlayers } from "@chess-club/db";
import { and, eq, sql } from "drizzle-orm";
import type { DbTransaction } from "./ratings.js";

export async function incrementPairingCounts(
  tx: DbTransaction,
  tournamentId: string,
  whitePlayerId: string,
  blackPlayerId: string
) {
  const member = (id: string) => and(
    eq(tournamentPlayers.tournamentId, tournamentId),
    eq(tournamentPlayers.playerId, id)
  );
  await tx.update(tournamentPlayers)
    .set({ whiteCount: sql`${tournamentPlayers.whiteCount} + 1` })
    .where(member(whitePlayerId));
  await tx.update(tournamentPlayers)
    .set({ blackCount: sql`${tournamentPlayers.blackCount} + 1` })
    .where(member(blackPlayerId));
}
