import { loadTestDatabaseEnv } from "@chess-club/config";
import { beforeEach, afterAll } from "vitest";
import { createPool } from "@chess-club/db";
import { truncateAll } from "./helpers/db.js";

const { url, databaseName } = loadTestDatabaseEnv();

// ---------------------------------------------------------------------------
// Test isolation: TRUNCATE every app table before each test.
//
// We use a dedicated, file-scoped admin pool for truncation so that wiping
// data doesn't depend on any particular test's app instance. The pool is
// closed once when the test process exits.
//
// See TESTING.md for why TRUNCATE was chosen over transactional rollback or
// per-test fresh DBs.
// ---------------------------------------------------------------------------
const adminPool = createPool(url.href);

beforeEach(async () => {
  await truncateAll(adminPool, databaseName);
});

afterAll(async () => {
  await adminPool.end();
});
