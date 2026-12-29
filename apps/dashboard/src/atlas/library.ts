import type { hostedLibrary } from "./hosted";
import type { LocalTemplate } from "@sidereal/render/prefab-ship";
import { scuSize } from "../shipyard/prefab/scu-layout";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import { readOrbitalKit } from "@sidereal/render/orbital-kit";
import { manifest as pins } from "@sidereal/render/orbital-kit";
import type { AtlasPiece } from "@sidereal/render/atlas-pieces";
import catalogue from "./catalogue.json";
import requirements from "./requirements.json";
export { styles } from "./finishes";
export interface Entry {
  id: string;
  name: string;
  group: string;
  category: string;
  path: string | null;
  triangles: number;
  materials: string[];
  kitId?: string;
  file?: string;
  sha256?: string;
  status?: string;
  wiki?: string;
  /** One of several models in the file, or one that needs its colours. */
  piece?: AtlasPiece;
  grid?: {
    width: number;
    depth: number;
    height?: number;
    mount: string;
    fits?: boolean;
    reason?: string;
    measured?: number[];
  };
}
// Keep each chassis on its original catalogue row. Loading the private kit
// overrides its source only for the lifetime of this Atlas session.
const pieces = new Set(pins.pieces.map((p) => p.id));
const furnishings = new Map(
  ROOM_PROPS.map((p) => ["prop.props_" + p.source, p]),
);
const models: Entry[] = (catalogue as Entry[]).map((row) => {
  if (row.id.startsWith("reactor.")) return { ...row, kitId: row.id };
  if (row.group === "Interiors") {
    const id = row.id.split("/").at(-1)!;
    const furniture = furnishings.get(id);
    if (furniture) {
      // A draft may predate the half-metre grid. Round the reservation
      // outwards, keeping the authored dimensions and saved transforms.
      const [width, depth] = scuSize(furniture.size);
      return {
        ...row,
        name: furniture.name,
        kitId: pieces.has(id) ? id : undefined,
        grid: { width, depth, mount: "floor" },
      };
    }
  }
  const kitId = (row.category === "Propulsion" ? "drive." : "module.") + row.id;
  return row.group === "Ship systems" && pieces.has(kitId)
    ? { ...row, kitId }
    : row;
});
const matched = new Set(models.map((i) => i.kitId));
const local: Entry[] = pins.pieces
  .filter((p) => !matched.has(p.id))
  .map((p) => {
    const [type, kind = ""] = p.id.split(".");
    const category =
      {
        medical: "Medical equipment",
        station: "Station bays",
        marking: "Floor markings",
        bow: "Bow tiles",
        upper: "Superstructure",
        dorsal: "Roof fittings",
        belt: "Side plating",
        access: "Stairs",
        utility: "Pipes and wiring",
        drive: "Propulsion",
        module: "Other components",
        battery: "Heavy mounts",
        thermal: "Heat exchangers",
        reactor: "Power",
        munition: kind === "missile" ? "Missiles" : "Torpedoes",
        prop: kind.slice(6),
      }[type] || type;
    const label = (type === "prop" ? p.id.split(".").at(-1)! : p.id).replace(
      /[._]/g,
      " ",
    );
    return {
      ...p,
      kitId: p.id,
      materials: [],
      path: null,
      group: [
        "drive",
        "module",
        "battery",
        "munition",
        "thermal",
        "reactor",
      ].includes(type)
        ? "Ship systems"
        : ["prop", "marking", "medical"].includes(type)
          ? "Interiors"
          : "Structure",
      category: category[0].toUpperCase() + category.slice(1),
      name: label[0].toUpperCase() + label.slice(1),
    };
  });
const all: Entry[] = [...models, ...local, ...requirements];
const picks = [
  "ion-drive.lg",
  "crew/study-v2-r003/parts/armor/armor.helmet.t3@all",
  "ship-study/wayfarer-authored-r001/glb/props/bridge/prop.props_bridge.command_station",
  "crew/study-v2-r003/items/scanner",
  "sensor-dish.md",
  "ship-study/wayfarer-authored-r001/glb/props/quarters/prop.props_quarters.bunk_bed",
  "crew/study-v2-r003/items/rifle",
  "ship-study/wayfarer-authored-r001/glb/props/lounge/prop.props_lounge.plant_tall",
  "reactor.md",
];
const priority = (row: Entry) => {
  const index = picks.indexOf(row.id);
  return index >= 0 ? index : row.kitId ? 11 : 12;
};
export const entries = all.sort((a, b) => priority(a) - priority(b));
export type Source = {
  host?: ReturnType<typeof hostedLibrary>;
  baseline?: boolean;
  kit?: LocalTemplate;
  files: Map<string, Uint8Array>;
};
export const available = (r: Entry, s: Source) =>
  (r.kitId && s.kit?.pieces.has(r.kitId)) || s.files.has(r.id)
    ? "Loaded"
    : s.host?.pin(r, s.baseline) && (!r.path || (s.host.kit(r) && !s.baseline))
      ? "Review"
      : r.path
        ? "Published"
        : !r.kitId && r.status === "planned"
          ? "Planned"
          : "Local file";
export async function loadFiles(files: File[], source: Source) {
  const next = { ...source, files: new Map(source.files) };
  let count = 0;
  for (const f of files) {
    if (f.name.endsWith(".gz")) {
      next.kit = await readOrbitalKit([f]);
      count++;
      continue;
    }
    const e = entries.find((row) => row.file === f.name && row.sha256);
    if (!e) continue;
    const bytes = await f.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (
      [...digest].map((n) => n.toString(16).padStart(2, "0")).join("") !==
      e.sha256
    )
      throw Error("Revision mismatch for " + f.name);
    next.files.set(e.id, new Uint8Array(bytes));
    count++;
  }
  if (!count)
    throw Error("Choose orbital.kit.gz or matching r005 component files.");
  return next;
}
export async function geometry(
  row: Entry,
  s: Source,
  signal: AbortSignal,
): Promise<{ bytes: Uint8Array; maps?: Uint8Array } | undefined> {
  const piece = row.kitId ? s.kit?.pieces.get(row.kitId) : null;
  if (piece) return { bytes: piece.bytes, maps: s.kit?.maps };
  const bytes = s.files.get(row.id);
  if (bytes) return { bytes };
  if (s.host && !row.piece) return s.host.geometry(row, signal, s.baseline);
  if (!row.path) return;
  const r = await fetch(encodeURI(row.path), {
    signal,
  });
  if (!r.ok || !r.body) throw Error("Model unavailable");
  if (row.path.endsWith(".pack"))
    return {
      bytes: new Uint8Array(
        await new Response(
          r.body.pipeThrough(new DecompressionStream("gzip")),
        ).arrayBuffer(),
      ),
    };
  return { bytes: new Uint8Array(await r.arrayBuffer()) };
}
