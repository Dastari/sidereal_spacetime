/**
 * Every model a player could walk around, pick up, move or turn, with what each
 * one must keep to: closed from all sides, standing on its own middle, ports
 * where the content says. Models that always sit against something else say
 * which of their sides that covers.
 */
import {
  CREW_STUDY,
  crewStudyUrl,
  flightlineUrl,
} from "@sidereal/content/crew-study";
import {
  FACTORY_PROFILES,
  machineLayout,
  type MachineSize,
} from "@sidereal/content/factory";
import components from "../../packages/content/src/ship-components.v1.json";
import { machineKitPiece } from "../../packages/render/src/machine-kit/pieces";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { MACHINE, stationFolders } from "./folders";
import { FLEET_FILE, fleetId, fleetModels } from "./fleet";
import {
  readStationKitFile,
  type StationKitPiece,
} from "../../packages/render/src/station-kit/kit-file";
import {
  FACES,
  OPEN_SHARE,
  readGlb,
  seenFromEverySide,
  SIDES,
  type Seen,
  type Side,
} from "./solid";

type Facility = keyof typeof FACTORY_PROFILES;
type Point = readonly [number, number, number];
export interface Model {
  id: string;
  kind:
    | "furniture"
    | "machine"
    | "goods"
    | "ship part"
    | "item"
    | "pack"
    | "worn"
    | "drone"
    | "structure";
  file: string;
  triangles: () => number[];
  /** How many are drawn, where `triangles` holds two-sided ones once for each side. */
  drawn?: () => number;
  /** The version for the next room, when it is a mesh of its own. */
  far?: () => number[];
  /** On the floor the pivot is the middle of the footprint; on a wall it is the middle of the place it takes there, at any height. */
  stands: boolean | "wall";
  /** Width and depth the piece declares, around its pivot. */
  footprint?: readonly [number, number];
  /** Sides that something else always covers, and what. */
  covered?: { sides: readonly Side[]; by: string };
  /** Where the model has its ports, and where the content says they are. */
  ports?: () => [name: string, model: Point | undefined, content: Point][];
}
export interface Finding {
  id: string;
  kind: Model["kind"];
  triangles: number;
  size: Point;
  /** Uncovered sides without a surface, the worst first, with their share. */
  open: [Side, number][];
  /** Only the version for the next room is open. */
  farOnly?: true;
  covered?: string;
  /** Metres from the middle of its footprint, and above or below the floor. */
  pivot?: string;
  ports?: string;
}
/** An open corner look without an open face is a gap that can only be seen at a slant. */
const SLANT_SHARE = 0.08;
/** Metres a pivot may be off before anybody sees it. */
const OFF = 0.03;

const NEXT = "the next piece of the row";
const COVERED: readonly [RegExp, readonly Side[], string][] = [
  [/^(hero|till|bar)\.mid/, ["left", "right"], NEXT],
  [/^(hero|till|bar)\.end\.l/, ["right"], NEXT],
  [/^(hero|till|bar)\.end\.r/, ["left"], NEXT],
  [/^(hero|till|bar)\.turn/, ["back", "right"], NEXT],
  [/^pipe\./, ["left", "right", "front", "back", "top"], "the next pipe"],
  [/^fill\./, ["back", "underside", "left", "right"], "the shelf it stands in"],
  [/^rug\./, ["underside"], "the floor it lies on"],
  [
    /^belt\./,
    ["left", "right", "front", "back", "top", "underside"],
    "the next belt and the floor",
  ],
];
/** Pieces that never leave the building: which sides always sit against it. */
const FIXED: readonly [RegExp, readonly Side[], string][] = [
  [
    /^floor\.(glass|hatch)/,
    ["front", "back", "left", "right", "underside"],
    "the floor it is sunk into",
  ],
  [/^(floor|roof|aerial|plinth)\./, ["underside"], "the deck below"],
  [/^stair\.step/, ["back", "underside"], "the next step"],
  [
    /^(joint|service|lift\.pane|airlock\.side|desk\.front|dock\.(cargo\.beam|clamp|mouth|porch|tube))/,
    ["left", "right", "back", "underside"],
    "the next piece of the row and the building",
  ],
  [/^breaker\./, ["back"], "the wall it hangs on"],
  [
    /^(facade|hull)\.(corner|mouth|lip|glass|grid|bay|room|people|lounge|cabin|fans|sill)/,
    ["back", "underside", "left", "right", "top"],
    "the building and the next wall piece",
  ],
  [/^(facade|hull)\./, ["back", "underside", "top"], "the building"],
  [
    /^(face|bay|edge|desk)\./,
    ["back", "underside"],
    "the wall behind, which has a face of its own",
  ],
  [
    /^stair\.side/,
    ["front", "back", "underside"],
    "the steps and the wall of the stair",
  ],
  [
    /^(leaf|rail|post|lift|cab|hoist|stair|button|gate|dock|joint|truss|platform|airlock)\b/,
    ["underside"],
    "the floor",
  ],
];
/** A look from a corner sees three sides. */
const sidesOf = (look: Side) =>
  FACES.filter((face) => {
    const a = SIDES[face],
      b = SIDES[look];
    return a.some((c, i) => c && Math.sign(c) === Math.sign(b[i]!));
  });

const pointer = (bytes: Uint8Array) =>
  Buffer.from(bytes.subarray(0, 20)).toString() === "version https://git-";
/** Models whose file is there. A checkout without the large files has less to check. */
export function modelsToCheck(
  root: string,
  worn = true,
): { models: Model[]; missing: string[] } {
  const station = stationFolders(root),
    runtime = join(root, "assets/runtime"),
    models: Model[] = [],
    missing = new Set<string>(),
    files = new Map<string, Uint8Array | undefined>();
  const read = (path: string) => {
    if (!files.has(path)) {
      const whole = join(runtime, path),
        bytes = existsSync(whole) ? readFileSync(whole) : undefined;
      files.set(path, bytes && !pointer(bytes) ? bytes : undefined);
      if (!files.get(path)) missing.add(path);
    }
    return files.get(path);
  };
  const inFolder = (path: string) =>
    existsSync(join(runtime, path))
      ? (readdirSync(join(runtime, path), { recursive: true }) as string[])
          .filter((name) => name.endsWith(".glb"))
          .sort()
          .map((name) => `${path}/${name}`)
      : [];
  const add = (
    model: Omit<Model, "triangles"> & { triangles?: Model["triangles"] },
  ) => {
    // Pieces of a pack bring their triangles; the others have a file of their own.
    const bytes = model.triangles ? undefined : read(model.file);
    if (!model.triangles && !bytes) return;
    const covered = COVERED.find(
      ([pattern]) =>
        model.kind !== "ship part" &&
        model.kind !== "structure" &&
        pattern.test(model.id),
    );
    models.push({
      ...model,
      triangles: model.triangles ?? (() => readGlb(bytes!).triangles),
      covered:
        model.covered ?? (covered && { sides: covered[1], by: covered[2] }),
    });
  };
  const name = (path: string) => path.split("/").pop()!.replace(".glb", "");

  // What each piece of furniture says about itself: its size and its solid shape.
  const declared = new Map(
    (
      JSON.parse(
        readFileSync(
          `${root}/scripts/art_library/station_furnish/pieces.json`,
          "utf8",
        ),
      ) as { pieces: { id: string; size: Point; collision: unknown[] }[] }
    ).pieces.map((piece) => [piece.id, piece]),
  );
  for (const file of inFolder(station.machines)) {
    const bytes = read(file);
    if (!bytes) continue;
    for (const piece of readStationKitFile(Uint8Array.from(bytes).buffer)) {
      const { size, ports } = machineKitPiece(piece.id)!;
      add({
        id: MACHINE + piece.id,
        kind: "furniture",
        file,
        triangles: () => stationTriangles(piece),
        far: () => stationTriangles(piece, 1),
        footprint: [size[0], size[1]],
        stands: true,
        ports: () =>
          // The largest reactor is a station part, so it is no ship component.
          (
            components.components.find(({ id }) => id === piece.id)?.ports ?? []
          ).map(({ id, position }, i) => [
            id,
            ports[i] && [...ports[i].at, 0],
            position as unknown as Point,
          ]),
      });
    }
  }
  for (const file of inFolder(station.furnish)) {
    const bytes = read(file);
    if (!bytes) continue;
    for (const piece of readStationKitFile(Uint8Array.from(bytes).buffer)) {
      const own = declared.get(piece.id);
      // Nobody can bump into it and it starts above the floor: it hangs on a wall.
      const hangs =
        own?.collision.length === 0 &&
        seenFromEverySide(stationTriangles(piece)).min[2] > OFF;
      add({
        id: piece.id,
        kind: "furniture",
        file,
        triangles: () => stationTriangles(piece),
        far: () => stationTriangles(piece, 1),
        footprint: own && [own.size[0], own.size[1]],
        stands:
          // Pipes overhead turn round their machine or rack, the leaf of a gate round its hinge,
          // a picture lies on the glass of its wall screen, worn plates lie in the floor, and walkways and cranes carry their parts high up.
          !/^(picture\.|worn\.floor\.|den\.cage\.gate\.|plant\.hang|tree\.|belt\.queue|pipe\.|rack\.pipe\.|riser\.|fence\.leaf\.|fill\.|good\.|top\.|gantry\.(bracket|cabin|edge|grate|plate|post|sill)\b|crane\.(arm\.(lower|upper|hand)|grab|jib\.trolley|runway)\b)/.test(
            piece.id,
          ) && (hangs ? "wall" : true),
        // Places for goods must be on or in the piece itself.
        ports: () => {
          const box = seenFromEverySide(stationTriangles(piece));
          return (KEYSTONE_FURNISH.goods[piece.id] ?? []).map(
            ([x, y, z], i) => {
              const at: Point = [x, y, z];
              const near = at.map((v, k) =>
                Math.min(box.max[k]!, Math.max(box.min[k]!, v)),
              ) as unknown as Point;
              return [`goods ${i + 1}`, near, at];
            },
          );
        },
      });
    }
  }
  for (const file of inFolder("crew/displays"))
    add({ id: name(file), kind: "furniture", file, stands: true });
  for (const file of inFolder("station/drones-r001")) {
    const bytes = read(file);
    // The far version is in the same file.
    add({
      id: name(file),
      kind: "drone",
      file,
      stands: false,
      triangles: () => readGlb(bytes!, (n) => !/\d$/.test(n)).triangles,
      far: () => readGlb(bytes!, (n) => /\.(body|light)1$/.test(n)).triangles,
    });
  }
  for (const file of [
    ...inFolder("ship-objects/freight-r003"),
    "ship-objects/airlock-r001/eva-propellant.glb",
  ])
    add({ id: name(file), kind: "goods", file, stands: true });
  for (const file of inFolder("factory/industry")) {
    const [facility, look] = file.split("/").slice(-2) as [Facility, string],
      size = /-(\w+)\.glb$/.exec(look)![1] as MachineSize;
    add({
      id: `${facility}/${name(file)}`,
      kind: "machine",
      file,
      stands: true,
      ports: () => {
        const { points } = readGlb(read(file)!);
        return FACTORY_PROFILES[facility]
          ? machineLayout(facility, size)
              .ports.filter(({ kind }) => kind !== "manual")
              .map((p) => [p.name, points.get(p.name), p.position] as const)
              .map(([n, a, b]) => [n, a, b])
          : [];
      },
    });
  }
  for (const [path, prefix, kind] of [
    ["factory/conveyor/r002/pieces.glb", "belt", "machine"],
    ["factory/conveyor/r003/stock-1.glb", "stock", "goods"],
    ["factory/conveyor/r003/stock-2.glb", "stock", "goods"],
    ["factory/conveyor/r003/stock-3.glb", "stock", "goods"],
  ] as const) {
    const bytes = read(path);
    if (!bytes) continue;
    const doc = JSON.parse(
      Buffer.from(bytes)
        .subarray(20, 20 + Buffer.from(bytes).readUInt32LE(12))
        .toString("utf8"),
    );
    const looks = new Set(
      (doc.nodes as { name: string; mesh?: number }[])
        .filter((n) => n.mesh !== undefined)
        .map((n) => n.name.split(":")[0]!),
    );
    for (const look of looks)
      add({
        id: `${prefix}.${look}`,
        kind,
        file: path,
        stands: false,
        triangles: () =>
          readGlb(bytes, (n) => n.split(":")[0] === look).triangles,
      });
  }
  for (const file of inFolder(station.structure)) {
    const bytes = read(file);
    if (!bytes) continue;
    for (const piece of readStationKitFile(Uint8Array.from(bytes).buffer)) {
      // Letters, stripes and grate bars are flat marks on another piece.
      if (/^(decal\.|floor\.(mark|grate\.run))/.test(piece.id)) continue;
      const fixed = FIXED.find(([pattern]) => pattern.test(piece.id));
      add({
        id: piece.id,
        kind: "structure",
        file,
        stands: false,
        triangles: () => stationTriangles(piece),
        covered: fixed && { sides: fixed[1], by: fixed[2] },
      });
    }
  }
  for (const folder of [
    "ship-study/template-authored-r001",
    "ship-access/r002",
    "wayfarer-access/r003",
  ])
    for (const file of inFolder(folder))
      if (!file.endsWith("native.flight.glb"))
        add({
          id: folder.startsWith("ship-study")
            ? name(file)
            : `${folder.split("/")[0]}:${name(file)}`,
          kind: "structure",
          file,
          stands: false,
        });
  const parts = new Map(components.components.map((c) => [c.id, c]));
  // Ships show the newer set; the first models are only stand-ins while it loads.
  const fleet = fleetModels(root);
  if (!fleet) missing.add(FLEET_FILE);
  for (const file of inFolder("ship-components/r004")) {
    const part = parts.get(name(file)),
      frame = part?.mount.frame,
      bytes = read(file);
    if (!bytes) continue;
    const better = fleetId(name(file)) && fleet?.get(fleetId(name(file))!);
    add({
      id: name(file),
      kind: "ship part",
      file,
      stands: frame === "interior",
      // Parts for inside a ship look to +Y; everything here looks to -Y.
      triangles: () => {
        const { triangles } = readGlb(better || bytes);
        return frame === "interior"
          ? triangles.map((v, i) => (i % 3 === 2 ? v : -v))
          : triangles;
      },
      covered:
        frame === "face"
          ? { sides: ["back"], by: "the hull it is mounted on" }
          : frame === "top"
            ? { sides: ["underside"], by: "the roof it is mounted on" }
            : undefined,
      ports: () => {
        const { points } = readGlb(read(file)!);
        const own = new Map(
          [...points].map(([n, at]) => [
            n.replace(/^port\./, "").replace(/\.\d+$/, ""),
            at,
          ]),
        );
        return (part?.ports ?? []).map((p) => [
          p.id,
          own.get(p.id),
          p.position as unknown as Point,
        ]);
      },
    });
  }
  // The furniture of ship rooms looks to +Y as well.
  for (const [id, bytes] of fleet ?? [])
    if (id.startsWith("prop.cabin."))
      add({
        id,
        kind: "furniture",
        file: `fleet:${id}`,
        stands: true,
        triangles: () =>
          readGlb(bytes).triangles.map((v, i) => (i % 3 === 2 ? v : -v)),
      });
  for (const file of inFolder("ship-objects/r001"))
    add({ id: name(file), kind: "furniture", file, stands: true });
  for (const file of inFolder("ship-study/wayfarer-authored-r001/glb/props")) {
    const onWall = /wall|poster|screen_|strip|side_panel|lamp/.test(name(file));
    const bytes = read(file);
    if (!bytes) continue;
    // These keep the materials of their own file, which show both sides.
    add({
      id: name(file),
      kind: "furniture",
      file,
      stands: !onWall,
      triangles: () =>
        readGlb(fleet?.get(name(file)) ?? bytes, undefined, true).triangles,
      drawn: () =>
        readGlb(fleet?.get(name(file)) ?? bytes).triangles.length / 9,
      covered: onWall
        ? { sides: ["back"], by: "the wall it hangs on" }
        : undefined,
    });
  }
  const crew = (file: string) =>
    (flightlineUrl(file) ?? crewStudyUrl(file))
      .replace("/assets/", "")
      .split("/")
      .map(decodeURIComponent)
      .join("/");
  for (const [id, item] of Object.entries(CREW_STUDY.items))
    add({ id, kind: "item", file: crew(item.files.lod0!.file), stands: false });
  for (const [id, part] of Object.entries(CREW_STUDY.parts)) {
    if (!worn && part.slot !== "back") continue;
    // Packs hang on a rack and lie on the floor. The rest is only ever closed by the body in it.
    const file = (part.files["male#full"] ??
      part.files["all#full"] ??
      Object.values(part.files)[0])!.file;
    add({
      id,
      kind: part.slot === "back" ? "pack" : "worn",
      file: crew(file),
      stands: false,
      covered:
        part.slot === "back"
          ? undefined
          : { sides: FACES, by: "the body that wears it" },
    });
  }
  return { models, missing: [...missing].sort() };
}

/** The near version of a station piece, its moving parts at rest, without its glass. */
export function stationTriangles(piece: StationKitPiece, level = 0) {
  const out: number[] = [],
    lod = piece.lods[level] ?? {};
  const add = (
    parts: { positions: number[]; indices: number[] }[] | undefined,
    [x, y, z]: Point = [0, 0, 0],
  ) => {
    for (const { positions, indices } of parts ?? [])
      for (const i of indices)
        out.push(
          positions[i * 3]! + x,
          positions[i * 3 + 1]! + y,
          positions[i * 3 + 2]! + z,
        );
  };
  add(lod.solid);
  add(lod.signal);
  if (!lod.solid) add(lod.glow);
  if (!level)
    for (const part of Object.values(piece.moving))
      add(part?.parts, part?.pivot);
  return out;
}

const HALF_TILE = 0.5;
/** Bevels and handles may stand out this far. */
const SLACK = 0.06;
function openSides(seen: Seen, model: Model) {
  const covered = model.covered?.sides ?? [];
  const open: [Side, number][] = seen.sides
    .filter((side) => !covered.includes(side))
    .map((side) => [side, seen.open[side]]);
  if (!open.length)
    for (const look of Object.keys(SIDES).slice(6) as Side[])
      if (
        seen.open[look] > SLANT_SHARE &&
        !sidesOf(look).some(
          (side) => covered.includes(side) || seen.open[side] > OPEN_SHARE,
        )
      )
        open.push([look, seen.open[look]]);
  return open.sort((a, b) => b[1] - a[1]);
}
export function check(model: Model): Finding | undefined {
  const triangles = model.triangles();
  if (!triangles.length) return undefined;
  const seen = seenFromEverySide(triangles),
    far = model.far?.() ?? [];
  let open = openSides(seen, model),
    farOnly = false;
  if (!open.length && far.length) {
    open = openSides(seenFromEverySide(far), model);
    farOnly = open.length > 0;
  }
  return {
    id: model.id,
    kind: model.kind,
    triangles: seen.triangles,
    size: seen.max.map(
      (v, i) => Math.round((v - seen.min[i]!) * 100) / 100,
    ) as unknown as Point,
    open,
    ...(farOnly && { farOnly }),
    ...(model.covered && {
      covered: `${model.covered.sides.length === 6 ? "all sides" : model.covered.sides.join(", ")}: ${model.covered.by}`,
    }),
    ...(model.stands && { pivot: pivotFault(seen, model) }),
    ...(model.ports && { ports: portFault(model.ports()) }),
  };
}
/**
 * The model must fit a footprint of whole or half tiles around its pivot, or the
 * one it declares, and stand on the floor. On a wall its back is where its
 * declared depth ends, because that is where the rooms put the wall.
 */
export function pivotFault(
  { min, max }: Pick<Seen, "min" | "max">,
  { stands, footprint }: Pick<Model, "stands" | "footprint">,
) {
  const faults: string[] = [];
  for (const [k, axis] of [
    [0, "sideways"],
    [1, "to the front or back"],
  ] as const) {
    if (stands === "wall" && k === 1) continue;
    const foot = Math.max(
        1,
        Math.ceil((max[k]! - min[k]! - SLACK) / HALF_TILE),
      ),
      over =
        Math.max(max[k]!, -min[k]!) -
        Math.max(foot * HALF_TILE, footprint?.[k] ?? 0) / 2 -
        SLACK / 2;
    if (over > OFF)
      faults.push(
        `pivot ${Math.abs((max[k]! + min[k]!) / 2).toFixed(2)} m off ${axis}`,
      );
  }
  if (stands === "wall") {
    const gap = (footprint?.[1] ?? 0) / 2 - max[1];
    if (Math.abs(gap) > OFF)
      faults.push(
        `back ${Math.abs(gap).toFixed(2)} m ${gap > 0 ? "in front of" : "inside"} the wall`,
      );
    return faults.join(", ") || undefined;
  }
  if (min[2] > OFF) faults.push(`floats ${min[2].toFixed(2)} m`);
  if (min[2] < -OFF) faults.push(`${(-min[2]).toFixed(2)} m under the floor`);
  return faults.join(", ") || undefined;
}
function portFault(ports: ReturnType<NonNullable<Model["ports"]>>) {
  const faults = ports.flatMap(([name, model, content]) => {
    if (!model) return [`no ${name}`];
    const off = Math.hypot(...content.map((v, i) => v - model[i]!));
    return off > 0.05 ? [`${name} ${off.toFixed(2)} m off`] : [];
  });
  return faults.join(", ") || undefined;
}
