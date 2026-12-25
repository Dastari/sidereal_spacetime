import { expect, it } from "vitest";
import {
  DRAWN_BY,
  itemPictures,
  otherPictures,
  type PictureRow,
} from "./item-icons";
import variants from "./item-icon-variants.json";

const items = itemPictures();

it("draws every picture from the model of today, and names what to run if not", () => {
  const fault = (r: PictureRow) => {
    if (!r.model) return "has no model";
    if (!r.picture) return "has no picture";
    if (r.by === "gear") return; // crew-inventory-icons.test.ts
    if (!r.modelNow) return "has no model file";
    if (r.drawnFrom !== r.modelNow) return "was drawn from another model";
    if (!r.pictureNow) return "has no picture file";
    if (r.pictureNow !== r.recorded) return "is another picture than recorded";
  };
  expect(
    [...items, ...otherPictures()].flatMap((r) => {
      const what = fault(r);
      return what ? [`${r.id} ${what}; run ${r.by && DRAWN_BY[r.by]}`] : [];
    }),
  ).toEqual([]);
});

it("shares a picture only between items that are declared to be the same thing", () => {
  const shared = new Map<string, string[]>();
  for (const { id, picture, pictureNow } of items) {
    const key = pictureNow ?? picture ?? "none";
    shared.set(key, [...(shared.get(key) ?? []), id]);
  }
  const groups = [...shared.values()].filter((ids) => ids.length > 1);
  const sorted = (lists: string[][]) => lists.map((l) => [...l].sort()).sort();
  expect(sorted(groups)).toEqual(sorted(Object.values(variants)));
});
