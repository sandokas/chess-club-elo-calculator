import type { z } from "zod";
import { createValidationError } from "./errors.js";

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const message = result.error.issues.map(e => `${e.path.join(".")}: ${e.message}`).join("; ");
    throw createValidationError(message);
  }
  return result.data;
}

export { parseInput as parseBody, parseInput as parseQuery };
