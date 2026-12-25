import { defineConfig, type Plugin } from "vitest/config";
import { spacetimedbModuleTestPlugin } from "spacetimedb/server/test-utils/vitest";
import { sharedAndOwn, TimedSequencer } from "./scripts/test-parts.ts";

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

/**
 * Makes module tests faster. The test database of SpacetimeDB 2.19.0 builds an object for every
 * table and index of the module again for each transaction, and one for every column for each view.
 * That took a quarter of the time of a world test, and a transaction uses only a few of the 300
 * tables. Here a table is built when it is first used, and the query builder once. Nothing else
 * changes: both are made from the schema alone. A newer SDK that this no longer fits is only slower.
 */
function spacetimedbLazyTablesPlugin(): Plugin {
  const dbView = /function makeDbView\(schema, backend\) \{[\s\S]*?\n\}\n/;
  const lazyDbView = `function makeDbView(schema, backend) {
  const db = {};
  for (const table of Object.values(schema.schemaType.tables)) {
    let view;
    Object.defineProperty(db, table.accessorName, {
      enumerable: true,
      get: () => (view ??= makeTableView(schema.typespace, table.tableDef, backend, "", table.isOutbox)),
    });
  }
  return freeze3(db);
}
`;
  const builderCall = "from: makeQueryBuilder(this.#schema.schemaType)";
  const builders = `const queryBuilders = new WeakMap();
function queryBuilderOf(schema) {
  let known = queryBuilders.get(schema);
  if (!known) queryBuilders.set(schema, (known = makeQueryBuilder(schema)));
  return known;
}
`;
  return {
    name: "spacetimedb-lazy-tables",
    enforce: "post",
    transform(code, id) {
      const cleanId = id.split("?", 1)[0];
      if (
        !cleanId.endsWith("/spacetimedb/dist/server/test-utils/index.mjs") ||
        !dbView.test(code)
      ) {
        return null;
      }
      return {
        code: code
          .replace(dbView, () => builders + lazyDbView)
          .replaceAll(
            builderCall,
            "from: queryBuilderOf(this.#schema.schemaType)",
          ),
        map: null,
      };
    },
  };
}

/**
 * Work around SpacetimeDB 2.19.0's `spacetimedbModuleTestPlugin` stubbing the
 * `spacetime:sys@2.2` `env_get` host syscall as unsupported in Vitest module
 * unit tests. On a real SpacetimeDB 2.19 host, `env_get(key)` returns `null`
 * when a declared variable is unset and its string value when set. Handling
 * this solely in Vitest keeps production operator resolution free of test-only
 * exception matching and lets real SDK/host errors fail closed.
 */
function spacetimedbTestEnvShimPlugin(): Plugin {
  const unsupportedEnvGet = "export const env_get = unsupported('env_get');";
  const envGetShim = [
    'const testEnvStoreKey = Symbol.for("sidereal.spacetimedbTestEnv");',
    "export const env_get = (key) => {",
    "  const overrides = globalThis[testEnvStoreKey];",
    "  if (overrides && Object.prototype.hasOwnProperty.call(overrides, key)) {",
    "    const value = overrides[key];",
    '    return typeof value === "function" ? value(key) : (value ?? null);',
    "  }",
    "  return null;",
    "};",
  ].join("\n");
  return {
    name: "spacetimedb-test-env-shim",
    enforce: "post",
    transform(code, id) {
      const cleanId = id.split("?", 1)[0];
      if (cleanId !== "\0spacetimedb-module-test-sys") {
        return null;
      }
      if (!code.includes(unsupportedEnvGet)) {
        return null;
      }
      return {
        code: code.replace(unsupportedEnvGet, envGetShim),
        map: null,
      };
    },
  };
}

/**
 * Every test file used to load the whole game again: a fifth of the time of the suite. Files that
 * replace nothing global share what is loaded; the others keep a module graph of their own.
 */
const tests = sharedAndOwn(["packages", "apps", "scripts/*.test.ts"]);

export default defineConfig({
  plugins: [
    spacetimedbModuleTestPlugin(),
    spacetimedbSharedRangePlugin(),
    spacetimedbLazyTablesPlugin(),
    spacetimedbTestEnvShimPlugin(),
  ],
  test: {
    // Native geometry/renderer suites are CPU and memory intensive.
    maxWorkers: 2,
    sequence: { sequencer: TimedSequencer },
    // Many tests load real models or run the real module. On a busy machine such a
    // test takes over the usual 5 s without being wrong.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // The module test plugin asks for this too, but a project does not get it from there.
    server: { deps: { inline: ["spacetimedb"] } },
    projects: [
      {
        extends: true,
        test: { name: "shared", include: tests.shared, isolate: false },
      },
      { extends: true, test: { name: "own", include: tests.own } },
    ],
  },
});
