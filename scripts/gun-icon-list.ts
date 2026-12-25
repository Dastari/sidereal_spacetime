/** Every gun picture the game asks for and what it is drawn from, for scripts/build_gun_icons.py and
 * scripts/item-icons.test.ts. */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  crewStudyItem,
  crewStudyUrl,
  gunLookIconUrl,
} from "@sidereal/content/crew-study";
import { GUN_ITEMS, gunIconUrl } from "@sidereal/content/gun-items";
import {
  GUN_MARKS,
  PLAIN_MARK,
  gunLookKey,
  gunSkins,
  hasGunLooks,
} from "@sidereal/content/gun-looks";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";

export interface GunIconJob {
  /** Both below `assets/runtime`. */
  model: string;
  cells: [number, number];
  skin: string;
  palette: Record<string, string>;
  /** Digest of the skin and its colours. */
  colours: string;
}
const file = (url: string) => url.replace(/^\/assets\//, "").split("?")[0];

export function gunIconJobs(): Record<string, GunIconJob> {
  const out: Record<string, GunIconJob> = {};
  const squares = new Map(
    INVENTORY_DEFINITIONS.map((d) => [d.id, [d.width, d.height] as const]),
  );
  const add = (url: string, id: string, look: string, skin = "") => {
    const item = crewStudyItem({ id, look })!;
    const { palette } = item;
    out[file(url)] = {
      model: file(crewStudyUrl(item.files.lod0.file)),
      cells: [...squares.get(id)!],
      skin,
      palette,
      colours: createHash("sha256")
        .update(JSON.stringify([skin, Object.entries(palette).sort()]))
        .digest("hex")
        .slice(0, 16),
    };
  };
  for (const gun of GUN_ITEMS) {
    add(gunIconUrl(gun), gun.id, "");
    if (!hasGunLooks(gun.id)) continue;
    for (const mark of GUN_MARKS)
      for (const skin of ["", ...gunSkins(gun.id)]) {
        if (mark === PLAIN_MARK && !skin) continue;
        const look = gunLookKey({ mark, skin });
        if (look) add(gunLookIconUrl({ id: gun.id, look }), gun.id, look, skin);
      }
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  console.log(JSON.stringify(gunIconJobs()));
