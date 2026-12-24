import { expect, it, vi } from "vitest";
import { loadClubTournaments } from "../../src/lib/hooks/use-tournaments.js";
import { apiBaseUrl } from "../../src/lib/http.js";

it("requests the full tournament list through the API proxy", async () => {
  const signal = new AbortController().signal;
  const fetchRequest = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ tournaments: [] }));
  try {
    await loadClubTournaments("club-id", { page: 1, limit: 20, name: "A & B", status: "" }, signal);
    expect(fetchRequest).toHaveBeenCalledWith(
      `${apiBaseUrl}/clubs/club-id/tournaments?page=1&limit=20&name=A+%26+B`,
      { signal }
    );
  } finally {
    fetchRequest.mockRestore();
  }
});
