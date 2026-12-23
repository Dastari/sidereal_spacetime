import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { itemModel } from "@sidereal/content/item-models";
import { GEAR_ICON_SHEETS } from "../packages/canvas-ui/src/gear-icon-sheets";

const FIRST =
  /^\/assets\/(crew\/components|crew\/wardrobe\/r001\/icons|equipment\/parts-r001\/icons)\//;

/** The first picture file of every item that has one, and the picture of today that belongs in it:
 * a file, or a cell `#x,y,size` of a sheet. */
export function firstItemPictures(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of INVENTORY_DEFINITIONS) {
    if (!d.iconUrl || !FIRST.test(d.iconUrl)) continue;
    const file = d.iconUrl.slice("/assets/".length).replace(/\?.*$/, "");
    // Later clothing borrows the picture of a comparable piece; the piece itself decides.
    if (d.characterComponentId || !out[file]) {
      const sheet = GEAR_ICON_SHEETS.find((s) => Object.hasOwn(s.cells, d.id));
      const icon = itemModel(d)?.icon;
      if (sheet) {
        const { columns, size, cells, url } = sheet;
        const cell = cells[d.id]!;
        const at = [(cell % columns) * size, Math.floor(cell / columns) * size];
        out[file] = `${url}#${[...at, size].join(",")}`;
      } else if (icon) out[file] = icon;
      else throw Error(`${d.id} has no picture of today`);
    }
  }
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}
