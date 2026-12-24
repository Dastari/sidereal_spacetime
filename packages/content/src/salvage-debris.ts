/** What a pile in space came from (#981): kilograms of scrap by the kind of thing that was
 * destroyed. The server stores it with the pile, and the picture is put together from it. */
export const DEBRIS_KINDS = [
  "hull",
  "armour",
  "glass",
  "door",
  "engine",
  "machine",
  "gun",
  "pipe",
] as const;
export type DebrisKind = (typeof DEBRIS_KINDS)[number];
export type Debris = Partial<Record<DebrisKind, number>>;

/** By the kind of a part; everything else is a machine. */
const PARTS: Partial<Record<DebrisKind, string>> = {
  armour: "armor-plate",
  glass: "solar-array laser-cannon mining-laser",
  door: "airlock hatch cargo-door docking-port docking-clamp",
  engine: "ion-drive thrust-block resonance-drive rcs vtol-thruster warp-drive",
  gun: "autocannon flak-cannon side-cannon point-defense railgun plasma-turret missile-pod torpedo-launcher magazine",
  pipe: "fuel-tank oxygen-tank coolant-pump radiator heat-sink life-support air-filter",
};
const kindOf = new Map(
  Object.entries(PARTS).flatMap(([kind, parts]) =>
    parts.split(" ").map((part) => [part, kind as DebrisKind] as const),
  ),
);
/** Of a part in the catalogue, `railgun.md`. */
export const debrisKindOf = (componentId: string): DebrisKind =>
  kindOf.get(componentId.split(".")[0]!) ?? "machine";

/** "gun:26,hull:3" */
export const writeDebris = (debris: Debris) =>
  DEBRIS_KINDS.filter((kind) => debris[kind])
    .map((kind) => `${kind}:${debris[kind]}`)
    .join(",");
export function readDebris(text: string): Debris {
  const debris: Debris = {};
  for (const part of text.split(",")) {
    const [kind, kg] = part.split(":") as [DebrisKind, string];
    if (DEBRIS_KINDS.includes(kind) && Number(kg) > 0)
      debris[kind] = Number(kg);
  }
  return debris;
}
export function addDebris(a: Debris, b: Debris): Debris {
  const sum = { ...a };
  for (const kind of DEBRIS_KINDS)
    if (b[kind]) sum[kind] = (sum[kind] ?? 0) + b[kind];
  return sum;
}
