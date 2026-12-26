/** Where the lamps of a ship stand and where they can shine. Angles are ship-local: 0 ahead, to port positive. */
import { shipLampSpec, type ShipLampSpec } from "@sidereal/content/ship-lamps";
import { SPOT_SIDE_DEG } from "@sidereal/content/ship-lamps";
import { FACING_RADIANS } from "@sidereal/content/ship-mount-tiles";
import {
  placeMount,
  volumeGeometry,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

export interface ShipLampPlace {
  readonly mountId: string;
  readonly componentId: string;
  readonly spec: ShipLampSpec;
  /** The foot on the hull, in the frame of the plan: metres, bow at +x, port at +y. */
  readonly foot: readonly [x: number, y: number, z: number];
  /** Straight out of the side it stands on; undefined on the roof. */
  readonly out: number | undefined;
  /** The middle of the head. */
  readonly head: readonly [x: number, y: number, z: number];
}
const TEXEL_M = 1 / 16;
const places = new WeakMap<ShipPrefabDocumentV1, readonly ShipLampPlace[]>();

export function shipLampPlaces(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): readonly ShipLampPlace[] {
  const known = places.get(doc);
  if (known) return known;
  const mounts = doc.mounts.filter((m) => shipLampSpec(m.component));
  const geoms = mounts.length ? doc.volumes.map(volumeGeometry) : [];
  const found = mounts.map((mount): ShipLampPlace => {
    const placed = placeMount(mount, catalog.get(mount.component), geoms, doc),
      spec = shipLampSpec(mount.component)!,
      [x, y] = placed.anchor,
      z = placed.anchorZ * TEXEL_M,
      out =
        mount.attach === "face"
          ? FACING_RADIANS[mount.normal ?? "fore"]
          : undefined,
      { outM, upM } = spec.head;
    return {
      ...{ mountId: mount.id, componentId: mount.component, spec, out },
      foot: [x, y, z],
      head:
        out === undefined
          ? [x, y, z + upM]
          : [x + Math.cos(out) * outM, y + Math.sin(out) * outM, z],
    };
  });
  places.set(doc, found);
  return found;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Where a lamp shines when the pilot looks along `wanted`: a front light ahead, a spot light as near to it as its
 * place on the hull lets it. */
export function lampHeading(
  { spec, out }: Pick<ShipLampPlace, "spec" | "out">,
  wanted: number,
): number {
  if (spec.kind === "front") return 0;
  if (out === undefined) return wrap(wanted);
  const limit = (SPOT_SIDE_DEG * Math.PI) / 180,
    off = wrap(wanted - out);
  return wrap(out + Math.max(-limit, Math.min(limit, off)));
}
/** One step of the turning head. On a side it never goes through the hull. */
export function turnLamp(
  { spec, out }: Pick<ShipLampPlace, "spec" | "out">,
  now: number,
  wanted: number,
  stepRad: number,
): number {
  const goal = lampHeading({ spec, out }, wanted),
    from = out === undefined ? 0 : out,
    way =
      out === undefined
        ? wrap(goal - now)
        : wrap(goal - from) - wrap(now - from);
  return wrap(now + Math.max(-stepRad, Math.min(stepRad, way)));
}
