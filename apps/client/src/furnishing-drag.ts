import {
  isWayfarerAccessProfile,
  wayfarerAccessObjects,
} from "@sidereal/content/wayfarer-access-profile";
import { isWayfarerHullAccessProfile } from "@sidereal/content/hull-access-profile";
import type { FurnishingOverride } from "@sidereal/content/wayfarer-furnishings";
import type { WayfarerGameplayObject } from "@sidereal/content/wayfarer-authored-gameplay";
import {
  furnishingWallSurfaces,
  wallFurnishingPlacement,
} from "@sidereal/sim/furnishing-wall-placement";
import {
  type ShipPrefabDocumentV1,
  type PrefabComponentCatalog,
  deckApproachZones,
  deriveInterior,
  planRectsOverlap,
  prefabOrigin,
} from "@sidereal/content/ship-prefab";
import { hasClearCargoApproachToFootprint } from "@sidereal/sim/cargo-containers";
import { isWayfarerGameplay } from "@sidereal/content/wayfarer-authored-gameplay";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { validateFurnishingPlacement } from "@sidereal/sim/ship-furnishings";
import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import { footprintFloorCoverage } from "@sidereal/sim/ship-furnishings";
import type { DeckCollisionFrame } from "@sidereal/sim/construction-collision";
import { effectiveWayfarerObjects } from "@sidereal/content/wayfarer-furnishings";
import { positiveOverlap } from "@sidereal/sim/layout-geometry";
export interface FurnishingRay {
  origin: [number, number, number];
  direction: [number, number, number];
}
export function furnishingPlanePoint(
  ray: FurnishingRay | undefined,
  height: number,
): [number, number] | undefined {
  if (!ray || Math.abs(ray.direction[2]) < 1e-8) return;
  const t = (height - ray.origin[2]) / ray.direction[2];
  if (t < 0 || !Number.isFinite(t)) return;
  return [
    ray.origin[0] + ray.direction[0] * t,
    ray.origin[1] + ray.direction[1] * t,
  ];
}
export function wallDragPose(
  doc: ShipPrefabDocumentV1,
  id: string,
  ray: FurnishingRay | undefined,
  snap: boolean,
) {
  if (!ray) return;
  let best: { t: number; pose: FurnishingOverride } | undefined;
  for (const wall of furnishingWallSurfaces(doc)) {
    const d =
      ray.direction[0] * wall.normal[0] + ray.direction[1] * wall.normal[1];
    // Only the face towards the camera. Orbit exposes the opposite face.
    if (d >= -1e-8) continue;
    const t =
      ((wall.a[0] - ray.origin[0]) * wall.normal[0] +
        (wall.a[1] - ray.origin[1]) * wall.normal[1]) /
      d;
    if (t < 0 || (best && t >= best.t)) continue;
    const x = ray.origin[0] + t * ray.direction[0],
      y = ray.origin[1] + t * ray.direction[1],
      z = ray.origin[2] + t * ray.direction[2];
    const dx = wall.b[0] - wall.a[0],
      dy = wall.b[1] - wall.a[1];
    const along =
      ((x - wall.a[0]) * dx + (y - wall.a[1]) * dy) / (dx * dx + dy * dy);
    if (along < 0 || along > 1 || z < wall.minZ || z > wall.maxZ) continue;
    const pose = wallFurnishingPlacement(doc, id, [x, y], snap, 0.75);
    if (pose) best = { t, pose };
  }
  return best?.pose;
}
/** Lightweight visual qualification; crew/access/revision checks remain server authority. */
export function floorPreviewIssue(
  source: WayfarerGameplayObject,
  pose: FurnishingOverride,
  frame: DeckCollisionFrame,
  doc?: ShipPrefabDocumentV1,
) {
  const objects = effectiveWayfarerObjects({ [source.object]: pose });
  const effective =
    doc && (isWayfarerAccessProfile(doc) || isWayfarerHullAccessProfile(doc))
      ? wayfarerAccessObjects(objects)
      : objects;
  const moved = effective.find((o) => o.object === source.object)!;
  const polygon = moved.footprint.map(([x, y]) => [-y, x] as [number, number]);
  const coverage = footprintFloorCoverage(polygon, frame.floors);
  if (coverage.area - coverage.supported > 1e-9)
    return "Keep the whole object on the deck.";
  for (const obstacle of frame.obstacles) {
    if (obstacle.id === `prefab-socket:${source.object}`) continue;
    if (positiveOverlap(polygon, obstacle.vertices))
      return "This position overlaps another object.";
  }
  for (const segment of frame.segments) {
    if (segment.id.includes(`prefab-socket:${source.object}`)) continue;
    const dx = segment.b[0] - segment.a[0],
      dy = segment.b[1] - segment.a[1],
      length = Math.hypot(dx, dy);
    if (!length) continue;
    const width = Math.max(segment.halfWidthM, 1e-7),
      nx = (-dy / length) * width,
      ny = (dx / length) * width;
    if (
      positiveOverlap(polygon, [
        [segment.a[0] + nx, segment.a[1] + ny],
        [segment.a[0] - nx, segment.a[1] - ny],
        [segment.b[0] - nx, segment.b[1] - ny],
        [segment.b[0] + nx, segment.b[1] + ny],
      ])
    )
      return "Keep the object clear of walls and doorways.";
  }
}

// The renderer resolves the occluded pick once on pointerdown. Hold that hit
// until the primary gesture becomes either an inspection or a direct drag.
export function observeCrateDrag(
  canvas: HTMLCanvasElement,
  allowed: () => boolean,
  start: (id: string, press: PointerEvent, current: PointerEvent) => void,
  inspect: (id: string) => void,
) {
  let press: PointerEvent | undefined;
  let candidate: string | undefined;
  const moved = (a: PointerEvent, b: PointerEvent) =>
    Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) >= 4;
  function clear() {
    press = undefined;
    candidate = undefined;
  }
  function down(e: PointerEvent) {
    if (!e.isPrimary) return;
    clear();
    if (e.button === 0 && allowed()) press = e;
  }
  function move(e: PointerEvent) {
    const p = press,
      id = candidate;
    if (!p || !id || e.pointerId !== p.pointerId) return;
    if (!(e.buttons & 1) || !allowed()) {
      clear();
      return;
    }
    if (!moved(e, p)) return;
    clear();
    start(id, p, e);
  }
  function up(e: PointerEvent) {
    const p = press,
      id = candidate;
    if (!p || e.pointerId !== p.pointerId) return;
    clear();
    if (id && e.button === 0 && !moved(e, p) && allowed()) inspect(id);
  }
  function cancel(e: PointerEvent) {
    if (e.pointerId === press?.pointerId) clear();
  }
  canvas.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("blur", clear);
  return {
    defer(id: string) {
      if (!press) return false;
      candidate = id;
      return true;
    },
    dispose() {
      clear();
      canvas.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("blur", clear);
    },
  };
}
export function crateTurn(code: string) {
  return code === "KeyQ" ? -1 : code === "KeyE" ? 1 : 0;
}

const approachCache = new WeakMap<
  ShipPrefabDocumentV1,
  WeakMap<PrefabComponentCatalog, ReturnType<typeof deckApproachZones>>
>();
export function crateApproaches(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  let byCatalog = approachCache.get(doc);
  const cached = byCatalog?.get(catalog);
  if (cached) return cached;
  const interior = isWayfarerGameplay(doc)
    ? undefined
    : deriveInterior(doc, 0, catalog);
  const cells = new Set(interior?.floors.map((f) => f.cell.join(",")));
  const result = interior
    ? deckApproachZones(interior.doors, interior.station?.at ?? null, (x, y) =>
        cells.has(Math.floor(x) + "," + Math.floor(y)),
      )
    : [];
  if (!byCatalog) {
    byCatalog = new WeakMap();
    approachCache.set(doc, byCatalog);
  }
  byCatalog.set(catalog, result);
  return result;
}

/** The preview can check static deck geometry and the local actor. Other
 * crew and live door state are rechecked on the server when released. */
export function crateDropPreview(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  overrides: FurnishingOverrides,
  frame: DeckCollisionFrame,
  id: string,
  zones = crateApproaches(doc, catalog),
) {
  const source = prefabShipObjects(doc, catalog).find(
    (o) => o.sourceId === id && o.designId === "cargo.standard.medium",
  )!;
  const [ox, oy] = prefabOrigin(doc);
  const supports = prefabShipObjects(doc, catalog, overrides).filter(
    (o) => o.designId === "cargo.standard.medium",
  );
  return (
    pose: FurnishingOverride,
    actor?: { localX: number; localY: number },
  ) => {
    const x = source.min[0] + pose.dx,
      y = source.min[1] + pose.dy,
      right = source.max[0] + pose.dx,
      top = source.max[1] + pose.dy;
    const target: [number, number] = [oy - (y + top) / 2, (x + right) / 2 - ox];
    if (
      !pose.lift &&
      zones.some((z) => planRectsOverlap([x, y, right, top], z.rect))
    )
      return "Keep door approaches clear";
    const here: [number, number] | undefined = actor
      ? [actor.localX, actor.localY]
      : undefined;
    if (here) {
      if (Math.hypot(here[0] - target[0], here[1] - target[1]) > 3.75)
        return "Keep the destination within clear reach";
      const ignore = ["prefab-socket:" + id];
      if (pose.lift)
        for (const o of supports) {
          if (
            Math.hypot(
              o.min[0] + o.max[0] - x - right,
              o.min[1] + o.max[1] - y - top,
            ) < 0.002
          )
            ignore.push("prefab-" + o.id);
        }
      if (!hasClearCargoApproachToFootprint(frame, here, target, ignore))
        return "Keep the destination within clear reach";
    }
    try {
      validateFurnishingPlacement(
        id,
        { ...overrides, [id]: pose },
        frame,
        here ? [here] : [],
        doc,
        catalog,
      );
      return "";
    } catch (e) {
      return String(e);
    }
  };
}

// Pointer devices can outpace the renderer by an order of magnitude.
// Defer spatial checks, but always resolve the last sample before drop/turn.
export function dragSamples(apply: (x: number, y: number) => void) {
  let frame: number | undefined,
    x = 0,
    y = 0;
  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
  const flush = () => {
    if (frame === undefined) return;
    cancel();
    apply(x, y);
  };
  return {
    move(nextX: number, nextY: number) {
      x = nextX;
      y = nextY;
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        apply(x, y);
      });
    },
    cancel,
    flush,
  };
}
