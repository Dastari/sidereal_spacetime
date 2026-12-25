import { expect, it } from "vitest";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

// A single import can pull whole catalogues into the page that everybody waits
// for first (#1557). What the page loads later, with import(), does not count.
it("keeps the program of the sign-in page small", async () => {
  const { metafile } = await build({
    entryPoints: [fileURLToPath(new URL("./main.tsx", import.meta.url))],
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
    format: "esm",
    outdir: "first-page",
    logLevel: "silent",
    plugins: [
      {
        name: "later",
        setup(page) {
          page.onResolve({ filter: /.*/ }, ({ kind, path }) =>
            kind === "dynamic-import" ? { path, external: true } : undefined,
          );
        },
      },
    ],
  });
  const [{ bytes, inputs }] = Object.values(metafile.outputs) as [
    (typeof metafile.outputs)[string],
  ];
  const largest = Object.entries(inputs)
    .sort(([, a], [, b]) => b.bytesInOutput - a.bytesInOutput)
    .slice(0, 12)
    .map(
      ([file, part]) => `${Math.round(part.bytesInOutput / 1000)} KB ${file}`,
    );
  expect(
    bytes,
    `Import what the first page does not need with import(), or take a small file without imports. Largest parts:\n${largest.join("\n")}`,
  ).toBeLessThan(450_000);
});
