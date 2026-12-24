import { describe, expect, it } from "vitest";
import { localDateTime, nextRoundStart, roundStartWithOffset } from "../../src/lib/date-utils.js";

describe("round start", () => {
  const tournament = new Date(2026, 10, 29, 15, 0).toISOString();

  it("uses the tournament start for round one", () => {
    expect(nextRoundStart(tournament, [])).toBe("2026-11-29T15:00");
  });

  it("adds 30 minutes to the highest numbered round's saved start regardless of board order", () => {
    expect(nextRoundStart(tournament, [
      { roundNumber: 2, roundStart: new Date(2026, 10, 29, 15, 45).toISOString() },
      { roundNumber: 1, roundStart: new Date(2026, 10, 29, 16, 0).toISOString() },
      { roundNumber: null, roundStart: null },
    ])).toBe("2026-11-29T16:15");
  });

  it("advances the date when the suggestion crosses midnight", () => {
    expect(nextRoundStart(tournament, [
      { roundNumber: 1, roundStart: new Date(2026, 10, 29, 23, 45).toISOString() },
    ])).toBe("2026-11-30T00:15");
  });

  it.each(["2026-07-10T00:15", "2026-11-29T15:30"])("preserves local time and date for %s", local => {
    const sent = roundStartWithOffset(local);
    expect(sent.startsWith(local)).toBe(true);
    expect(new Date(sent).toISOString()).toBe(new Date(local).toISOString());
    expect(localDateTime(new Date(sent).toISOString())).toBe(local);
  });

  it("rejects invalid local times", () => {
    expect(() => roundStartWithOffset("2026-02-31T12:00")).toThrow();
  });

  it("sends the local calendar day and exact instant for automatic pairings", () => {
    const now = new Date(2026, 6, 10, 0, 15, 44, 123);
    const sent = roundStartWithOffset(now);
    expect(sent).toMatch(/^2026-07-10T00:15:44\.123[+-]\d{2}:\d{2}$/);
    expect(Date.parse(sent)).toBe(now.getTime());
  });
});
