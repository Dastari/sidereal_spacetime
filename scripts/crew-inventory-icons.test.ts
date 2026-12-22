import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { ARSENAL_CATALOGUES } from "@sidereal/content/crew-arsenal";
import { GEAR_ICON_SHEETS } from "../packages/canvas-ui/src/gear-icon-sheets";
import {
  gearIconPlan,
  gearIconSource,
} from "./art_library/crew-inventory-icon-source";

const REBUILD = "run: node scripts/art_library/crew-inventory-icons.mjs";
const runtime = (url: string) =>
  new URL("../assets/runtime" + url.slice("/assets".length), import.meta.url);

it.each([undefined, ...ARSENAL_CATALOGUES.map((c) => c.revision)])(
  "draws every gear icon from the model that is worn today (%s)",
  async (revision) => {
    const icons = GEAR_ICON_SHEETS.find((s) => s.catalogue === revision)!;
    const rebuild = REBUILD + (revision ? ` --catalogue ${revision}` : "");
    expect(icons.cells, rebuild).toEqual(gearIconPlan(revision).cells);
    const source = await gearIconSource(
      async (url) => readFile(runtime(decodeURIComponent(url))),
      revision,
    );
    expect(icons.source, rebuild).toBe(source);
  },
);
