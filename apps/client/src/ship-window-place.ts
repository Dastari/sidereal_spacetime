/** Where a part of a ship is, in the words of somebody who looks for it. Worked out from the plan, so it
 * holds for every ship. */
import {
  placeMount,
  prefabBounds,
  prefabOrigin,
  volumeGeometry,
  type PrefabMount,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { roomNameAt } from "@sidereal/sim/grid-storage";
import type { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";

type Box = readonly [number, number, number, number];
/** Rooms are written on plans in capitals and as short names. */
const ROOMS: Readonly<Record<string, string>> = {
  cargo: "cargo hold",
  hold: "cargo hold",
  captain: "captain's cabin",
  "port way": "port corridor",
  "starboard way": "starboard corridor",
};
/** "the bridge", but "damage control" and "cabin 2". */
const the = (room: string) =>
  /\d$|(control|storage|engineering|stores|quarters)$/.test(room)
    ? room
    : `the ${room}`;
const middle = ([a, b, c, d]: Box) => [(a + c) / 2, (b + d) / 2] as const;

export function partSpots(
  doc: ShipPrefabDocumentV1,
  catalog: ReturnType<typeof prefabComponentCatalogFor>,
  /** What stands on a mount now, by mount. */
  fitted: ReadonlyMap<string, string>,
) {
  const volumes = doc.volumes.map(volumeGeometry),
    [x0, , x1] = prefabBounds(volumes),
    [ox, oy] = prefabOrigin(doc),
    length = x1 - x0;
  const roomAt = (at: readonly [number, number], deck?: number) => {
    for (const { index } of doc.decks)
      if (deck === undefined || deck === index) {
        const name = roomNameAt(doc, index, at)?.trim().toLowerCase();
        if (name) return ROOMS[name] ?? name;
      }
    return undefined;
  };
  function words(mount: PrefabMount, box: Box) {
    const at = middle(box),
      [u, v] = at,
      off = v - oy,
      side =
        off > 0.6
          ? "port side"
          : off < -0.6
            ? "starboard side"
            : "in the middle",
      along = (u - x0) / length,
      end =
        along > 0.85
          ? "at the bow"
          : along > 0.6
            ? "near the bow"
            : along < 0.15
              ? "at the stern"
              : along < 0.4
                ? "near the stern"
                : "halfway along",
      room = roomAt(at);
    if (mount.attach === "interior")
      return room ? `Inside, ${room}, ${side}` : `Inside, ${side}, ${end}`;
    if (mount.attach === "top")
      return `On the roof, ${side}, ${room ? `above ${the(room)}` : end}`;
    if (mount.attach === "edge") {
      const around = [
          ...new Set(
            (
              [
                [0.75, 0],
                [-0.75, 0],
                [0, 0.75],
                [0, -0.75],
              ] as const
            ).flatMap(([x, y]) => roomAt([u + x, v + y]) ?? []),
          ),
        ],
        [a, b] = around;
      if (a && b) return `Between ${the(a)} and ${the(b)}`;
      return `Outer wall, ${side}, ${a ? `at ${the(a)}` : end}`;
    }
    return along < 0.2 && mount.normal === "aft"
      ? `Outside at the stern, ${side}`
      : `Outside, ${side}, ${end}`;
  }
  const spots = doc.mounts.flatMap((mount) => {
    const component = fitted.get(mount.id);
    if (!component) return [];
    const spec = catalog.get(component) ?? catalog.get(mount.component),
      box = placeMount({ ...mount, component }, spec, volumes, doc).rect as Box;
    return [
      {
        id: mount.id,
        component,
        inside: mount.attach === "interior" || mount.attach === "edge",
        place: words(mount, box),
        fore: middle(box)[0],
        // Metres from the middle of the ship: x to starboard, y to the bow.
        box: {
          x: oy - box[3],
          y: box[0] - ox,
          w: box[3] - box[1],
          h: box[2] - box[0],
        },
      },
    ];
  });
  // Equal parts at the same place are counted from the bow, and those beside each other from port.
  const same = new Map<string, typeof spots>();
  for (const spot of spots) {
    const key = `${spot.component} ${spot.place}`;
    same.set(key, [...(same.get(key) ?? []), spot]);
  }
  for (const all of same.values()) {
    const rows: (typeof spots)[] = [];
    for (const spot of all.sort((a, b) => b.fore - a.fore)) {
      const row = rows.at(-1);
      if (row && row[0]!.fore - spot.fore < 0.5) row.push(spot);
      else rows.push([spot]);
    }
    rows.forEach((row, i) =>
      row
        .sort((a, b) => a.box.x - b.box.x)
        .forEach((spot, n) => {
          if (rows.length > 1) spot.place += `, number ${i + 1} from the bow`;
          if (row.length === 2)
            spot.place += n ? ", the starboard one" : ", the port one";
          else if (row.length > 2) spot.place += `, number ${n + 1} from port`;
        }),
    );
  }
  return new Map(spots.map((s) => [s.id, s]));
}
