import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Repo-root + .env loading — SINGLE SOURCE OF TRUTH
// ---------------------------------------------------------------------------
// Every script, app, and test that needs to read the repo-root .env (or any
// other path relative to the repo root) MUST use these helpers. Do NOT compute
// `../../..` paths in callers; that duplicates a fragile assumption about
// directory depth.

/**
 * Walk up from a starting directory until a `pnpm-workspace.yaml` is found,
 * which marks the monorepo root. Throws if not found.
 */
export function findRepoRoot(startDir: string = dirname(fileURLToPath(import.meta.url))): string {
  let dir = resolve(startDir);
  while (true) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Could not locate repo root (pnpm-workspace.yaml) walking up from ${startDir}`
      );
    }
    dir = parent;
  }
}

/**
 * Load an env file from the repo root into process.env. No-op if the file is
 * missing. Returns the absolute path that was loaded (or attempted).
 *
 * Standard dotenv semantics: existing process env vars take precedence. Call
 * this multiple times in priority order — the FIRST call's keys win, later
 * calls only fill in keys that are still unset. Example:
 *
 *   loadRepoEnv(".env.test.local"); // test-specific values win first
 *   loadRepoEnv(".env");            // fills in remaining shared keys
 */
export function loadRepoEnv(filename: string = ".env"): string {
  const path = resolve(findRepoRoot(), filename);
  loadDotenv({ path, quiet: true });
  return path;
}

const testDatabaseName = "chess_club_test";

export function validateTestDatabaseUrl(databaseUrl: string | undefined): {
  url: URL;
  databaseName: string;
} {
  // Avoid including a connection string or a URL parser error in diagnostics.
  const error = new Error(
    `Set DATABASE_URL to a PostgreSQL URL for ${testDatabaseName} in the environment or .env.test.local. Use an explicit host and omit any query or fragment.`
  );
  if (!databaseUrl || /[\s?#]/.test(databaseUrl)) throw error;

  const url = URL.parse(databaseUrl);
  if (
    !url ||
    (url.protocol !== "postgres:" && url.protocol !== "postgresql:") ||
    !/^(?:[a-z0-9._-]+|\[[a-f0-9:]+\])$/i.test(url.hostname) ||
    url.pathname !== `/${testDatabaseName}`
  ) {
    throw error;
  }
  // The driver decodes credentials. Invalid escapes should fail here as well.
  try {
    decodeURIComponent(url.username);
    decodeURIComponent(url.password);
  } catch {
    throw error;
  }
  return { url, databaseName: testDatabaseName };
}

export function loadTestDatabaseEnv() {
  loadRepoEnv(".env.test.local");
  // The shared .env may fill other settings after the test target is known.
  const database = validateTestDatabaseUrl(process.env.DATABASE_URL);
  process.env.DATABASE_URL = database.url.href;
  loadRepoEnv();
  return database;
}

const envSchema = z.object({
  // Environment
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Database
  DATABASE_URL: z.string().url(),
  
  // Auth
  SESSION_COOKIE_SECRET: z.string().min(32),
  GOOGLE_OAUTH_CLIENT_ID: z.string(),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string(),
  OAUTH_REDIRECT_URL: z.string().url(),
  
  // CORS
  ALLOWED_ORIGINS: z.string().default("http://localhost:5173"),
  
  // URLs
  WEB_BASE_URL: z.string().url().default("http://localhost:5173"),
  
  // Bootstrap
  BOOTSTRAP_OWNER_EMAIL: z.string().optional().transform((val) => {
    if (!val || val.trim() === "") return undefined;
    const emailSchema = z.string().email();
    return emailSchema.parse(val);
  }),

  // API
  // Enable only when the API is private behind one trusted reverse proxy.
  TRUST_PROXY: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  API_HOST: z.string(),
  API_PORT: z.string().transform((val) => parseInt(val, 10))
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  // SECRETS MANAGER HOOK: To integrate a secrets manager (e.g., HashiCorp Vault, AWS Secrets Manager),
  // fetch secrets here before calling envSchema.parse(). This is the single seam for secrets injection.
  // Current implementation reads from process.env directly.
  return envSchema.parse(source);
}

// ---------------------------------------------------------------------------
// Rating configuration — SINGLE SOURCE OF TRUTH
// ---------------------------------------------------------------------------
// All rating defaults (initial Elo, Glicko rating/RD/vol, K-factors, etc.) are
// defined here and loaded once from `configs/business_config.json`. Every API
// site, import script, and library function MUST read from this module.
// Hardcoding any of these values elsewhere is a bug.

const businessConfig = z.object({
  MIN_GAMES_FOR_OFFICIAL: z.number().int().nonnegative(),
  RATING_SYSTEM: z.enum(["elo", "glicko2", "both"]),
  DEFAULT_ELO: z.number(),
  ELO_K_THRESHOLDS: z.tuple([z.number(), z.number()]),
  ELO_K_VALUES: z.tuple([z.number(), z.number(), z.number()]),
  ELO_DECIMALS: z.number().int().nonnegative(),
  G2_DEFAULT_RATING: z.number(),
  G2_DEFAULT_RD: z.number().positive(),
  G2_DEFAULT_VOL: z.number().positive(),
  G2_RD_INCREASE_PER_DAY: z.number().nonnegative()
}).transform((values) => ({
  minGamesForOfficial: values.MIN_GAMES_FOR_OFFICIAL,
  ratingSystem: values.RATING_SYSTEM,
  defaultElo: values.DEFAULT_ELO,
  eloKThresholds: values.ELO_K_THRESHOLDS,
  eloKValues: values.ELO_K_VALUES,
  eloDecimals: values.ELO_DECIMALS,
  g2DefaultRating: values.G2_DEFAULT_RATING,
  g2DefaultRd: values.G2_DEFAULT_RD,
  g2DefaultVol: values.G2_DEFAULT_VOL,
  g2RdIncreasePerDay: values.G2_RD_INCREASE_PER_DAY
}));

export type RatingConfig = z.infer<typeof businessConfig>;

// pnpm runs package scripts from the package directory. Resolve the checked-in
// defaults once from the workspace, including when running the bundled API.
const defaultsPath = resolve(findRepoRoot(), "configs/business_config.json");
const businessDefaults = JSON.parse(readFileSync(defaultsPath, "utf8"));
export const defaultRatingConfig = businessConfig.parse(businessDefaults);

/** Optional override files inherit omitted fields from the workspace defaults. */
export function loadRatingConfig(path: string): RatingConfig {
  try {
    const overrides = JSON.parse(readFileSync(path, "utf8"));
    return businessConfig.parse({ ...businessDefaults, ...overrides });
  } catch {
    return defaultRatingConfig;
  }
}

export const ratingConfig = process.env.BUSINESS_CONFIG_PATH
  ? loadRatingConfig(resolve(process.env.BUSINESS_CONFIG_PATH))
  : defaultRatingConfig;
