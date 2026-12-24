import { afterEach, expect, it, vi } from "vitest";
import { apiBaseUrl, deleteJson, fetchJson, patchJson, postJson, putJson } from "../../src/lib/http.js";

afterEach(() => vi.restoreAllMocks());

it.each([["POST", postJson], ["PUT", putJson], ["PATCH", patchJson]] as const)(
  "sends %s through the proxy as JSON", async (method, send) => {
    const body = { name: "Club" };
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json(body));
    await expect(send("/clubs/id", body)).resolves.toEqual(body);
    expect(request).toHaveBeenCalledWith(`${apiBaseUrl}/clubs/id`, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
    });
  }
);

it("does not declare a JSON body for logout and accepts empty mutation responses", async () => {
  const request = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(""));
  await expect(postJson("/auth/logout")).resolves.toBeUndefined();
  expect(request).toHaveBeenCalledWith(`${apiBaseUrl}/auth/logout`, { method: "POST" });
  await expect(deleteJson("/clubs/id")).resolves.toBeUndefined();
  expect(request).toHaveBeenCalledWith(`${apiBaseUrl}/clubs/id`, { method: "DELETE" });
});

it("preserves API status and messages and handles HTML responses safely", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ message: "Invalid session" }, { status: 401 }))
    .mockResolvedValueOnce(new Response("<html>", { status: 502 }))
    .mockResolvedValueOnce(new Response("<html>"));
  await expect(fetchJson("/auth/me")).rejects.toMatchObject({ status: 401, message: "Invalid session" });
  await expect(fetchJson("/clubs")).rejects.toThrow("API responded with 502");
  await expect(fetchJson("/clubs")).rejects.toThrow("invalid response");
});
