import { existsSync, globSync, readFileSync } from "node:fs";
import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { BaseSequencer, type TestSpecification } from "vitest/node";

const root = fileURLToPath(new URL("..", import.meta.url));
const measured = new URL("test-seconds.json", import.meta.url);

/** A file that is not in `test-seconds.json` is quick: loading it takes about this long. */
const QUICK = 0.4;

/**
 * Deals the test files out to `count` parts that take about the same time: the longest file first,
 * always to the part with the least work so far. Every machine of a run comes to the same parts.
 */
export function splitByTime(
  files: readonly string[],
  seconds: Readonly<Record<string, number>>,
  count: number,
): string[][] {
  const time = (file: string) => seconds[file] ?? QUICK;
  const parts = Array.from({ length: count }, () => ({
    files: [] as string[],
    seconds: 0,
  }));
  const longestFirst = [...files].sort(
    (a, b) => time(b) - time(a) || (a < b ? -1 : 1),
  );
  for (const file of longestFirst) {
    const part = parts.reduce((least, next) =>
      next.seconds < least.seconds ? next : least,
    );
    part.files.push(file);
    part.seconds += time(file);
  }
  return parts.map((part) => part.files);
}

/**
 * `--shard` by measured time. Vitest itself cuts a list sorted by the hash of the names, so one
 * part took nine minutes and the others five. The times in `test-seconds.json` need no care: a
 * wrong or missing one only makes the parts less even.
 */
export class TimedSequencer extends BaseSequencer {
  override async shard(
    specifications: TestSpecification[],
  ): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const seconds = existsSync(measured)
      ? (JSON.parse(readFileSync(measured, "utf8")) as Record<string, number>)
      : {};
    const name = (one: TestSpecification) =>
      relative(root, one.moduleId).split(sep).join("/");
    const part = new Set(
      splitByTime([...new Set(specifications.map(name))], seconds, count)[
        index - 1
      ],
    );
    return specifications.filter((one) => part.has(name(one)));
  }
}

/**
 * What a test does to the modules or the globals that the next file would see. A test that needs
 * modules nobody used before says `@own-modules` in a comment.
 */
const LEAVES_TRACES =
  /@own-modules|\bvi\.(mock|doMock|stubGlobal|stubEnv|useFakeTimers|setSystemTime|spyOn|resetModules)\b|\bglobalThis(\.\w+|\[[^\]]+\])\s*=[^=]|\bprocess\.env(\.\w+|\[[^\]]+\])\s*=[^=]|\bObject\.(assign|defineProperty)\(\s*(globalThis|\w+\.prototype)\b|\.prototype\.\w+\s*=[^=]/;

/** Sorts the test files into those that may share the loaded modules and those that need their own. */
export function sharedAndOwn(places: readonly string[]) {
  const files = places.flatMap((place) =>
    globSync(place.includes("*") ? place : `${place}/*/src/**/*.test.ts`, {
      cwd: root,
    }),
  );
  const shared: string[] = [];
  const own: string[] = [];
  for (const file of files.map((one) => one.split(sep).join("/")).sort())
    (LEAVES_TRACES.test(
      readFileSync(new URL(`../${file}`, import.meta.url), "utf8"),
    )
      ? own
      : shared
    ).push(file);
  return { shared, own };
}
