import { describe, expect, it } from "vitest";
import { zodResolver } from "@hookform/resolvers/zod";
import { tournamentCreateSchema } from "../../src/lib/schemas.js";

describe("tournament form resolver", () => {
  const resolve = zodResolver(tournamentCreateSchema);
  const options = { fields: {}, shouldUseNativeValidation: false };

  it("applies the tournament defaults when the form omits optional selections", async () => {
    const result = await resolve({ name: "Club Open" }, undefined, options);
    expect(result.errors).toEqual({});
    expect(result.values).toEqual({
      name: "Club Open",
      format: "swiss",
      pairingMethod: "seeded_by_rating",
    });
  });

  it("returns field errors and no submission values for an invalid form", async () => {
    const result = await resolve({ name: "", totalRounds: 0 }, undefined, options);
    expect(result.values).toEqual({});
    expect(result.errors).toMatchObject({
      name: { message: "Name is required" },
      totalRounds: { message: expect.any(String) },
    });
  });
});
