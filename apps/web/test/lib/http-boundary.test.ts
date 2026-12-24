import { parseSync } from "vite";
import { expect, it } from "vitest";

function violations(file: string, source: string) {
  const { program, errors } = parseSync(file, source);
  expect(errors, file).toEqual([]);
  const found: string[] = [];
  function visit(value: unknown) {
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, any>;
    if (node.type === "CallExpression") {
      const callee = node.callee;
      if (callee.name === "fetch" || callee.property?.name === "fetch" || callee.property?.value === "fetch") {
        found.push("direct fetch");
      }
    }
    const text = node.type === "TemplateElement" ? node.value.cooked : node.value;
    if (typeof text === "string" && /\/api(?:\/|$|\?)/.test(text)) found.push("hardcoded API prefix");
    Object.values(node).forEach(visit);
  }
  visit(program);
  return found;
}

it("keeps fetch and the API prefix in the shared HTTP client", () => {
  const sources = import.meta.glob(["../../src/**/*.{ts,tsx,js,jsx}", "!../../src/lib/http.ts"], {
    eager: true, query: "?raw", import: "default"
  });
  expect(Object.keys(sources).length).toBeGreaterThan(0);
  for (const [file, source] of Object.entries(sources)) {
    expect(violations(file, source as string), file).toEqual([]);
  }
});

it("detects direct requests and API paths, ignoring comments", () => {
  expect(violations("sample.ts", 'fetch("/clubs"); window.fetch("/api/auth"); const url = `/api/${id}`; // /api'))
    .toEqual(["direct fetch", "direct fetch", "hardcoded API prefix", "hardcoded API prefix"]);
});
