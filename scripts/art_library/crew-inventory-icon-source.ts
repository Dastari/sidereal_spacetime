/** Which worn model each gear icon is drawn from. The sheet builder and its test share this. */
import {
  ARSENAL_CATALOGUES,
  ARSENAL_PARTS,
} from "@sidereal/content/crew-arsenal";
import {
  CREW_STUDY,
  crewStudyEquipment,
  crewStudyPartFile,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import {
  characterEquipmentFromInventory,
  INVENTORY_DEFINITIONS,
} from "@sidereal/content/inventory";
import { flightlineUrl } from "../../packages/render/src/crew/crew-flightline";

/** Each armour catalogue has a sheet of its own, so two art lanes never redraw the same file.
 * No revision: the sheet of everything else. */
const sheetOf = (part: string) =>
  ARSENAL_CATALOGUES.find((c) => Object.hasOwn(c.parts, part))?.revision;

export function gearIconPlan(revision?: string) {
  const cells: Record<string, number> = {};
  const unique = new Map<string, number>();
  const rows = INVENTORY_DEFINITIONS.flatMap((d) => {
    const slot = d.equipSlot;
    if (!slot || slot === "hand") return [];
    const id = characterEquipmentFromInventory([
      { definitionId: d.id, equipmentSlot: slot },
    ])[slot];
    if (!id) return [];
    const part = crewStudyEquipment(slot, id);
    if (!part || sheetOf(part.id) !== revision) return [];
    // The pressure kit shares base pieces with other roles but paints them separately.
    const key = d.id.startsWith("wardrobe-suit-")
      ? d.id
      : JSON.stringify([d.equipSlot, part]);
    const previous = unique.get(key);
    cells[d.id] = previous ?? unique.size;
    if (previous !== undefined) return [];
    unique.set(key, unique.size);
    return [{ id, slot, part: part.id, regions: part.regions }];
  });
  return { cells, rows };
}

/** Digest of every model the sheet is drawn from, with its factory colours. It changes with
 * the worn models, so a sheet that was not redrawn no longer matches. */
export async function gearIconSource(
  read: (url: string) => Promise<BufferSource>,
  revision?: string,
) {
  const hex = async (data: BufferSource) =>
    [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  const { rows } = gearIconPlan(revision);
  const models = await Promise.all(
    rows.map(async (row) => {
      const file = crewStudyPartFile(row.part, false)!.file;
      const { palette, families } = CREW_STUDY.parts[row.part];
      const url = flightlineUrl(file) ?? crewStudyUrl(file);
      const under = ARSENAL_PARTS[row.part]?.underPalette;
      return [
        row,
        palette,
        families,
        await hex(await read(url)),
        ...(under ? [under] : []),
      ];
    }),
  );
  return hex(new TextEncoder().encode(JSON.stringify(models)));
}
