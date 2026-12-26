import { expect, it } from "vitest";
import { PLACE_LOOKS } from "@sidereal/content/station-panels";
import { drawSignAtlas, type SignMark } from "./atlas";

/** A canvas that draws nothing: only the places on the sheet matter here. */
const canvas = new Proxy(
  {},
  {
    get: (_canvas, name) =>
      name === "measureText"
        ? () => ({ width: 1 })
        : String(name).startsWith("create")
          ? () => ({ addColorStop() {} })
          : () => {},
    set: () => true,
  },
) as CanvasRenderingContext2D;

it("has room for every letter and mark, also those of the states", () => {
  const atlas = drawSignAtlas(canvas);
  const marks = Object.values(PLACE_LOOKS).map(({ mark }) => mark as SignMark);
  for (const mark of [...marks, "chevron", "run", "warn", "no-entry"] as const)
    expect([mark, atlas.mark(mark)?.length]).toEqual([mark, 4]);
});
