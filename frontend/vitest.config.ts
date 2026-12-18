import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

const patchFixtures = new URL("../backend/tests/fixtures/patches/", import.meta.url);
const examplesDirectory = fileURLToPath(new URL("../examples/", import.meta.url));

export default defineConfig((environment) => mergeConfig(viteConfig(environment), {
  test: {
    setupFiles: ["./tests/dialogSetup.ts"],
    coverage: {
      provider: "v8",
      reportOnFailure: true,
      include: ["src/**/*.{ts,tsx,js}"],
      exclude: ["src/**/*.test.*", "src/**/*.d.ts", "src/**/scope.testHelpers.ts"],
      reportsDirectory: "../output/coverage/frontend",
      reporter: ["text-summary", "json", "json-summary", "lcovonly"]
    },
    // Concurrent jsdom renders can exhaust the integration tests' wall-clock budgets.
    maxWorkers: 3
  },
  resolve: {
    // The production template loader imports the checked-in template patch.
    // Tests always resolve that import to their own fixed snapshot instead.
    alias: [{
      find: /^(?:\.\.\/)+examples\/instruments\/template\/analog_drumkit\.patch\.json$/,
      replacement: fileURLToPath(new URL("analog_drumkit.patch.json", patchFixtures))
    }]
  },
  plugins: [{
    name: "test-fixture-isolation",
    enforce: "pre",
    load(id) {
      if (id.startsWith(examplesDirectory)) {
        throw new Error("Tests must use fixtures under a tests directory, not developer examples.");
      }
    }
  }]
}));
