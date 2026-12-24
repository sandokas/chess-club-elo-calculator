import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

export default mergeConfig(base, defineConfig({
  test: { include: ["test/**/*.e2e.ts"], testTimeout: 30000, hookTimeout: 60000 }
}));
