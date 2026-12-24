import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { COOKIE_NAME } from "../src/lib/auth/cookies.js";
import { createTestApp, closeTestApp, type TestApp } from "./helpers/app.js";
import { seedAuthenticatedOwner, seedPlayer, seedTournament } from "./helpers/seed.js";

let api: TestApp;
let web: ViteDevServer;
let browser: Browser;
let page: Page;
let clubId: string;
let failures: string[];

beforeAll(async () => {
  api = await createTestApp();
  const address = await api.app.listen({ host: "127.0.0.1", port: 0 });
  vi.stubEnv("VITE_API_TARGET", address);
  web = await createServer({
    root: resolve(import.meta.dirname, "../../web"),
    server: { host: "127.0.0.1", port: 0, watch: null, hmr: false }
  });
  await web.listen();
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await web?.close();
  if (api) await closeTestApp(api);
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  const { club, session } = await seedAuthenticatedOwner(api.db);
  clubId = club.id;
  const url = web.resolvedUrls!.local[0]!;
  page = await browser.newPage({ baseURL: url });
  page.setDefaultTimeout(10000);
  await page.context().addCookies([{ name: COOKIE_NAME, value: session.token, url, httpOnly: true }]);
  failures = [];
  page.on("pageerror", error => failures.push(error.message));
  page.on("response", response => {
    if (response.status() >= 400) failures.push(response.status() + " " + new URL(response.url()).pathname);
  });
});

afterEach(async ({ task }) => {
  if (task.result?.state === "fail" || failures?.length) {
    console.error(failures, await page?.locator("body").innerText());
  }
  await page?.context().close();
  expect(failures).toEqual([]);
});

async function viewAll(resource: "players" | "tournaments") {
  await page.goto("/");
  await page.getByRole("link", { name: "View all" }).and(page.locator(`[href="/${resource}"]`)).click();
  await page.waitForURL("/" + resource);
}

it("opens all tournaments, filters the list and opens the matching tournament", async () => {
  const cup = await seedTournament(api.db, { clubId, name: "Spring Cup" });
  await seedTournament(api.db, { clubId, name: "Winter Open", status: "completed" });
  await viewAll("tournaments");
  const rows = page.getByRole("table").getByRole("link");
  await expect.poll(() => rows.count()).toBe(2);
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByPlaceholder("Search by name...").fill("Spring");
  await expect.poll(() => rows.allTextContents()).toEqual([cup.name]);
  await rows.first().click();
  await page.waitForURL("/tournaments/" + cup.id);
  await page.getByRole("heading", { name: cup.name }).waitFor();
});

it("creates a tournament from the empty list and persists it across a reload", async () => {
  await viewAll("tournaments");
  await page.getByRole("button", { name: "Create your first tournament" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Club Championship");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  const title = page.getByRole("heading", { name: "Club Championship" });
  await title.waitFor();
  await page.reload();
  await title.waitFor();
});

it("opens a player from View all on a phone-sized screen", async () => {
  const player = await seedPlayer(api.db, { clubId, displayName: "Ada Knight" });
  await page.setViewportSize({ width: 390, height: 844 });
  await viewAll("players");
  await page.getByRole("link", { name: player.displayName }).click();
  await page.waitForURL("/players/" + player.id);
  await page.getByRole("heading", { name: player.displayName }).waitFor();
});

it("adds players, pairs a round and saves a draw that survives reload", async () => {
  const cup = await seedTournament(api.db, { clubId, name: "Evening Open", format: "manual" });
  await page.goto("/tournaments/" + cup.id);
  const input = page.getByPlaceholder("New player name");
  for (const name of ["Ada Knight", "Max Bishop"]) {
    await input.fill(name);
    await input.press("Enter");
    await page.getByText(name, { exact: true }).waitFor();
  }
  await page.getByRole("button", { name: "Generate First Round" }).click();
  await page.getByLabel("Board 1 White").selectOption({ label: "Ada Knight" });
  await page.getByLabel("Board 1 Black").selectOption({ label: "Max Bishop" });
  await page.getByRole("button", { name: "Save pairings" }).click();
  const result = page.getByRole("row").filter({ hasText: "Ada Knight" }).getByRole("combobox");
  const saved = page.waitForResponse(response =>
    response.request().method() === "PUT" && response.url().endsWith("/result"));
  await result.selectOption({ label: "½-½" });
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect.poll(() => result.inputValue()).toBe("0.5");
});
