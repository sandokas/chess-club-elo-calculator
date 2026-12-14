import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts"],
  format: ["esm"],
  target: "node24",
  // Workspace exports point to TypeScript. Bundle them for plain Node at runtime.
  noExternal: [/^@chess-club\//]
});
