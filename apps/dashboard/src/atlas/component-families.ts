import type { AtlasMeasure } from "@sidereal/render/atlas";
import { entries, type Entry } from "./library";

const sizes = ["SM", "MD", "LG", "XL", "XXL"];
// Cargo doors end in .2m, .4m and .6m. The component name carries the
// actual size class from the catalogue for these and the other components.
export const sizeOf = (model: Entry) => model.name.split(" ").at(-1)!;

const variants: Record<string, string> = {
  "armor-plate": "Armour plates",
  console: "Consoles",
  airlock: "Airlocks",
  hatch: "Hatches",
};

function collect() {
  const families = new Map<
    string,
    { id: string; name: string; models: Entry[] }
  >();
  for (const model of entries) {
    if (model.group !== "Ship systems" || !model.grid) continue;
    // Keep different makes (including salvaged drives) separate when they
    // have their own size ranges. Group related single-size alternatives.
    const kind = model.id.split(".")[0];
    const id = variants[kind]
      ? kind
      : model.id.slice(0, model.id.lastIndexOf("."));
    const name =
      variants[kind] ?? model.name.replace(/ (SM|MD|LG|XL|XXL)$/, "");
    if (!families.has(id)) families.set(id, { id, name, models: [] });
    families.get(id)!.models.push(model);
  }
  for (const family of families.values())
    family.models.sort(
      (a, b) => sizes.indexOf(sizeOf(a)) - sizes.indexOf(sizeOf(b)),
    );
  return [...families.values()];
}
export const families = collect();
const freightPrefix = "ship-objects/freight-r001/";
const freight = [
  { id: "freight.cases", name: "Dry freight", kind: "cargo-crate-" },
  { id: "freight.tanks", name: "Sealed tanks", kind: "cargo-tank-" },
].map(({ id, name, kind }) => ({
  id,
  name,
  models: entries
    .filter((row) => row.id.startsWith(freightPrefix + kind))
    .sort((a, b) => volume(a) - volume(b)),
}));
function volume(row: Entry) {
  const grid = row.grid!;
  return grid.width * grid.depth * grid.height!;
}
const floorProps = entries.filter(
  (row) => row.grid?.mount === "floor" && !row.id.startsWith(freightPrefix),
);
const furniture = [...new Set(floorProps.map((r) => r.category))].map(
  (name) => ({
    id: "floor." + name.toLowerCase(),
    name,
    models: floorProps.filter((row) => row.category === name),
  }),
);
export const sections = [
  ...new Set(families.map((f) => f.models[0].category)),
].map((category) => ({
  category,
  families: families.filter((f) => f.models[0].category === category),
}));
sections.push({ category: "Furniture", families: furniture });
sections.push({ category: "Cargo", families: freight });
export const comparisons = [...families, ...furniture, ...freight];

export interface Still {
  url: string;
  measure?: AtlasMeasure;
}

/** Stills have a fixed aspect ratio. CSS scales each entire uncropped frame
 * by its physical width, leaving one common pixels-per-metre conversion. */
export function comparisonWidth(stills: Record<string, Still>) {
  return Math.max(
    1,
    ...Object.values(stills).map((s) => s.measure?.frameWidth ?? 0),
  );
}
export function dimensions({ size }: AtlasMeasure) {
  return size.map((n) => Number(n.toFixed(3))).join(" × ") + " m";
}

type Grid = Pick<NonNullable<Entry["grid"]>, "mount" | "width" | "depth">;

/** SCU is the area allocated at the mounting plane in square metres. */
export function socketArea({ width, depth }: Pick<Grid, "width" | "depth">) {
  const area = width * depth;
  const rounded = Number(area.toFixed(3));
  if (area !== rounded) return "≈" + rounded + " SCU";
  return (area === 0.25 ? "¼" : area === 0.5 ? "½" : area) + " SCU";
}

export function footprintLabel(grid: Grid) {
  const kind = grid.mount === "floor" ? "floor" : "socket";
  return `${socketArea(grid)} ${kind} · ${grid.width} × ${grid.depth} m`;
}

/** Aft/face sockets are vertical. Deck and roof sockets are centred on
 * their origin, while edge modules extend aft from the hull boundary. */
export function socketOutline({
  width,
  depth,
  mount,
}: Grid): [number, number, number][] {
  const half = width / 2;
  const near = mount === "edge" ? 0 : -depth / 2;
  const far = near + depth;
  return [
    [-half, near],
    [half, near],
    [half, far],
    [-half, far],
  ].map(([x, d]) =>
    mount === "rear" || mount === "face" ? [x, d, 0] : [x, 0, d],
  );
}

export function projectedSocket(measure: AtlasMeasure, frame: number) {
  const scale = (50 * measure.frameWidth) / frame;
  return measure.outline
    ?.map(([x, y]) => 50 + x * scale + "," + (50 - y * scale))
    .join(" ");
}

/** Draw half-metre furnishing or one-metre socket divisions on the socket plane. Orthographic projection
 * preserves the spacing even when a model extends far past its base. */
export function projectedGrid(
  measure: AtlasMeasure,
  frame: number,
  grid: Grid,
) {
  if (measure.outline?.length !== 4) return;
  const [origin, right, , back] = measure.outline;
  const scale = (50 * measure.frameWidth) / frame;
  function point(u: number, v: number) {
    const value = (i: number) =>
      origin[i] + (right[i] - origin[i]) * u + (back[i] - origin[i]) * v;
    return 50 + scale * value(0) + "," + (50 - scale * value(1));
  }
  let lines = "";
  const step = grid.mount === "floor" ? 0.5 : 1;
  for (let x = step; x < grid.width; x += step)
    lines += "M" + point(x / grid.width, 0) + "L" + point(x / grid.width, 1);
  for (let y = step; y < grid.depth; y += step)
    lines += "M" + point(0, y / grid.depth) + "L" + point(1, y / grid.depth);
  return lines || undefined;
}
