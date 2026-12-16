import { describe, expect, it } from "vitest";
import { validateTestDatabaseUrl } from "../src/index.js";

describe("validateTestDatabaseUrl", () => {
  it.each([
    "postgres://chess_club:test-password@localhost:5432/chess_club_test",
    "postgresql://postgres:test-password@127.0.0.1:49153/chess_club_test",
    "postgres://postgres:test-password@postgres/chess_club_test",
    "postgres://postgres:test-password@[::1]:5432/chess_club_test"
  ])("accepts a dedicated test database at %s", (databaseUrl) => {
    const { url, databaseName } = validateTestDatabaseUrl(databaseUrl);
    expect(url.href).toBe(databaseUrl);
    expect(databaseName).toBe("chess_club_test");
  });

  it.each([
    undefined,
    "",
    "not-a-url",
    "https://localhost/chess_club_test",
    "postgres:///chess_club_test",
    "postgres://localhost",
    "postgres://localhost/chess_club",
    "postgres://localhost/chess_club_test_backup",
    "postgres://localhost/%63hess_club_test",
    "postgres://localhost/chess_club_test?dbname=chess_club",
    "postgres://localhost/chess_club_test?host=another-host",
    "postgres://localhost/chess_club_test#fragment",
    "postgres://%2Ftmp/chess_club_test",
    "postgres://postgres:%ZZ@localhost/chess_club_test"
  ])("rejects an unsafe or invalid target %s", (databaseUrl) => {
    expect(() => validateTestDatabaseUrl(databaseUrl)).toThrow(
      "Set DATABASE_URL to a PostgreSQL URL for chess_club_test"
    );
  });

  it("omits credentials and the URL from errors", () => {
    const databaseUrl = "postgres://postgres:private-password@localhost/chess_club";
    expect(() => validateTestDatabaseUrl(databaseUrl)).toThrow(
      /^(?!.*private-password).*chess_club_test/
    );
  });
});
