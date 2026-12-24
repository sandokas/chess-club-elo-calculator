function localTimestamp(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, -1);
}

// datetime-local uses the browser's wall clock, including the offset on the event date.
export function localDateTime(value: string | Date): string {
  return localTimestamp(new Date(value)).slice(0, 16);
}

export function roundStartWithOffset(value: string | Date): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || (typeof value === "string" && localDateTime(date) !== value)) {
    throw new Error("Choose a valid local date and time.");
  }
  const local = typeof value === "string" ? `${value}:00` : localTimestamp(date);
  const offset = -date.getTimezoneOffset();
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offset) % 60).padStart(2, "0");
  return `${local}${offset < 0 ? "-" : "+"}${hours}:${minutes}`;
}

const suggestedRoundIntervalMs = 30 * 60_000;

export function nextRoundStart(
  tournamentStart: string | null | undefined,
  matches: readonly { roundNumber: number | null; roundStart: string | null }[]
): string {
  let latest = 0;
  let previousStart: string | null = null;
  for (const match of matches) {
    if (match.roundNumber && match.roundNumber > latest) {
      latest = match.roundNumber;
      previousStart = match.roundStart;
    }
  }
  if (!previousStart) return localDateTime(tournamentStart || new Date());
  return localDateTime(new Date(Date.parse(previousStart) + suggestedRoundIntervalMs));
}
