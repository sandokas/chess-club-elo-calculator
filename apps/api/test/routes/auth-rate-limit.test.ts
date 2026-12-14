import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";

describe("auth rate limits", () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    app = await createApp({ authRateLimits: { oauthMax: 1, sessionMax: 2 } });
  });

  afterAll(async () => {
    await app.close();
  });

  it("limits both OAuth steps independently per IP and sends Retry-After", async () => {
    for (const url of ["/auth/google/start", "/auth/google/callback"]) {
      expect((await app.inject({ url })).statusCode).toBe(302);
      const blocked = await app.inject({ url, headers: { "x-forwarded-for": "192.0.2.1" } });
      expect(blocked.statusCode).toBe(429);
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
      expect(blocked.headers["set-cookie"]).toBeUndefined();
      expect((await app.inject({ url, remoteAddress: "192.0.2.2" })).statusCode).toBe(302);
    }
  });

  it("shares the session budget between me and logout but leaves health unaffected", async () => {
    expect((await app.inject("/auth/me")).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/auth/logout" })).statusCode).toBe(200);
    expect((await app.inject("/auth/me")).statusCode).toBe(429);
    expect((await app.inject("/health")).statusCode).toBe(200);
  });
});
