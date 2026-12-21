import { defineConfig, type Plugin } from "vitest/config";
import { spacetimedbModuleTestPlugin } from "spacetimedb/server/test-utils/vitest";

/**
 * Work around a SpacetimeDB 2.19.0 packaging split where
 * `dist/server/test-utils/index.mjs` bundles a private `Range` class distinct
 * from `spacetimedb/server`'s exported `Range`, causing `range instanceof Range`
 * checks during btree index range scans to miss module-constructed `Range`
 * instances. Re-binding `Range` in the test-utils bundle to `spacetimedb/server`
 * keeps index scans aligned with the production module without altering any
 * production code.
 */
function spacetimedbSharedRangePlugin(): Plugin {
  const localRangeDef =
    /\/\/ src\/server\/range\.ts\nvar Range = class \{[\s\S]*?\n\};/;
  return {
    name: "spacetimedb-shared-range",
    enforce: "post",
    transform(code, id) {
      const cleanId = id.split("?", 1)[0];
      if (!cleanId.endsWith("/spacetimedb/dist/server/test-utils/index.mjs")) {
        return null;
      }
      if (!localRangeDef.test(code)) {
        return null;
      }
      return {
        code:
          'import { Range } from "spacetimedb/server";\n' +
          code.replace(
            localRangeDef,
            "// src/server/range.ts (shared from spacetimedb/server)",
          ),
        map: null,
      };
    },
  };
}

export default defineConfig({
  plugins: [spacetimedbModuleTestPlugin(), spacetimedbSharedRangePlugin()],
  test: {
    include: [
      "packages/**/*.test.ts",
      "apps/**/*.test.ts",
      "scripts/*.test.ts",
    ],
    exclude: ["reference/**", "assets/**"],
    // Match CI: native geometry/renderer suites are CPU and memory intensive.
    maxWorkers: 2,
  },
});
