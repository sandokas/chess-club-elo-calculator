import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { defaultRatingConfig, findRepoRoot, loadRatingConfig } from "../src/index.js";

it("uses workspace defaults from package directories and applies partial overrides", () => {
  const file = join(findRepoRoot(), "configs/business_config.json");
  const raw = JSON.parse(readFileSync(file, "utf8"));
  expect(defaultRatingConfig).toMatchObject({
    defaultElo: raw.DEFAULT_ELO,
    g2DefaultRating: raw.G2_DEFAULT_RATING,
    eloKValues: raw.ELO_K_VALUES
  });
  const directory = mkdtempSync(join(tmpdir(), "club-ratings-"));
  try {
    const path = join(directory, "override.json");
    const defaultElo = defaultRatingConfig.defaultElo + 1;
    writeFileSync(path, JSON.stringify({ DEFAULT_ELO: defaultElo }));
    expect(loadRatingConfig(path)).toEqual({ ...defaultRatingConfig, defaultElo });
  } finally {
    rmSync(directory, { recursive: true });
  }
});
