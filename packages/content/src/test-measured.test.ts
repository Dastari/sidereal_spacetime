import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { measured } from "./test-measured";

const folder = mkdtempSync(join(tmpdir(), "measured-")),
  receipts = pathToFileURL(join(folder, "receipts.json"));
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true, force: true });
});

it("measures again as soon as any input differs, and never keeps a failed result", async () => {
  let runs = 0;
  const ask = (inputs: string[], fault?: string) =>
    measured(
      "sweep",
      inputs,
      () => {
        runs++;
        if (fault) throw Error(fault);
      },
      receipts,
    );
  vi.stubEnv("MEASURED_WRITE", "1");
  await expect(ask(["a", "b"], "a fault")).rejects.toThrow("a fault");
  await ask(["a", "b"]);
  expect(runs).toBe(2);
  await ask(["a", "b"]);
  expect(runs).toBe(2);
  vi.stubEnv("MEASURED_WRITE", "");
  // One file longer and the next one shorter is a change too.
  for (const other of [["ab", ""], ["a", "c"], ["b", "a"], ["a"]]) {
    const before = runs;
    await ask(other);
    expect(runs).toBe(before + 1);
  }
  await expect(ask(["x"], "still seen")).rejects.toThrow("still seen");
});
