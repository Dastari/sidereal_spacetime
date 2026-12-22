import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import icons from "../packages/canvas-ui/src/crew-inventory-icons.json";
import {
  gearIconPlan,
  gearIconSource,
} from "./art_library/crew-inventory-icon-source";

const REBUILD = "run: node scripts/art_library/crew-inventory-icons.mjs";
const runtime = (url: string) =>
  new URL("../assets/runtime" + url.slice("/assets".length), import.meta.url);

it("draws every gear icon from the model that is worn today", async () => {
  expect(icons.cells, REBUILD).toEqual(gearIconPlan().cells);
  const source = await gearIconSource(async (url) =>
    readFile(runtime(decodeURIComponent(url))),
  );
  expect(icons.source, REBUILD).toBe(source);
});
