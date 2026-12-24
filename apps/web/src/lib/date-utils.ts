// datetime-local uses the browser's wall clock, including the offset on the event date.
export function localDateTime(value: string | Date): string {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function roundStartWithOffset(local: string): string {
  const date = new Date(local);
  if (!Number.isFinite(date.getTime()) || localDateTime(date) !== local) {
    throw new Error("Choose a valid local date and time.");
  }
  const offset = -date.getTimezoneOffset();
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offset) % 60).padStart(2, "0");
  return `${local}:00${offset < 0 ? "-" : "+"}${hours}:${minutes}`;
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
