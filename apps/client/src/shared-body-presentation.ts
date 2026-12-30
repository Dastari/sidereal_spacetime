import type { SharedWorldStore } from "@sidereal/net";
import {
  SHARED_SYSTEM_SEED,
  scenicBody,
} from "@sidereal/content/shared-system";
import { bodySizeRevision } from "@sidereal/content/body-size";
import { NAMED_BODIES } from "@sidereal/content/star-systems";
import { starRadiation, type StarTraits } from "@sidereal/content/stars";
const displayNames = new Map(NAMED_BODIES.map((body) => [body.id, body.name]));
const names = new Map<string, string>(
  [...SHARED_SYSTEM_SEED.bodies, ...NAMED_BODIES].map((b) => [b.id, b.key]),
);
type Presented = ReturnType<typeof presentBody>;
/** The last answer for the picture, while what it was made of stays. */
const last = new WeakMap<
  SharedWorldStore,
  { from: object[]; bodies: Presented[]; sizes: object }
>();
// Navigation consumes immutable table snapshots. Never reuse its poses for
// the renderer, which samples between server updates even for unchanged rows.
const navigation = new WeakMap<
  SharedWorldStore,
  Pick<Snapshot, "bodyDescription" | "bodyMotion" | "admission"> & {
    bodies: Presented[];
    sizes: object;
  }
>();
/** The seed supplies display keys only. Scenic skins and depth are display-only. Motion comes from the
 * authorized projection and accepted/interpolated motion, never seed positions. */
export function sharedBodyPresentation(
  store: SharedWorldStore,
  nowMs: number,
  interpolate = true,
) {
  const snapshot = store.getSnapshot(),
    admission = snapshot.admission[0];
  if (!admission) return [];
  const descriptions = snapshot.bodyDescription,
    sizes = bodySizeRevision();
  if (!interpolate) {
    const saved = navigation.get(store);
    if (
      saved &&
      saved.bodyDescription === descriptions &&
      saved.bodyMotion === snapshot.bodyMotion &&
      saved.admission === snapshot.admission &&
      saved.sizes === sizes
    )
      return saved.bodies;
  }
  let motionById: Map<string, (typeof snapshot.bodyMotion)[number]> | undefined;
  if (!interpolate && snapshot.bodyMotion.length > 0) {
    motionById = new Map();
    for (let i = 0; i < snapshot.bodyMotion.length; i++) {
      const row = snapshot.bodyMotion[i]!;
      motionById.set(row.bodyId, row);
    }
  }
  const drawn = interpolate ? last.get(store) : undefined,
    kept = drawn?.sizes === sizes ? drawn : undefined,
    from: object[] = [],
    bodies: Presented[] = [];
  let same = true;
  for (const description of descriptions) {
    const motion = interpolate
      ? store.sampleBody(description.bodyId, nowMs)
      : motionById?.get(description.bodyId);
    if (!motion || motion.systemId !== admission.systemId) continue;
    const at = from.length;
    if (kept?.from[at] === description && kept.from[at + 1] === motion)
      bodies.push(kept.bodies[bodies.length]!);
    else {
      same = false;
      bodies.push(presentBody(description, motion));
    }
    from.push(description, motion);
  }
  if (kept && same && kept.from.length === from.length) return kept.bodies;
  if (interpolate) last.set(store, { from, bodies, sizes });
  else
    navigation.set(store, {
      bodyDescription: descriptions,
      bodyMotion: snapshot.bodyMotion,
      admission: snapshot.admission,
      bodies,
      sizes,
    });
  return bodies;
}
type Snapshot = ReturnType<SharedWorldStore["getSnapshot"]>;
function presentBody(
  description: Snapshot["bodyDescription"][number],
  motion: Snapshot["bodyMotion"][number],
) {
  const name = description.name?.trim();
  return {
    id: description.bodyId,
    key:
      names.get(description.bodyId) ??
      `${description.kind}-${description.bodyId.slice(0, 8)}`,
    ...(name ? { name } : {}),
    kind: description.kind,
    ...scenicBody({ id: description.bodyId, ...description }),
    seed: description.seed,
    ...(description.starJson
      ? { star: JSON.parse(description.starJson) as StarTraits }
      : {}),
    x: motion.x,
    y: motion.y,
    vx: motion.vx,
    vy: motion.vy,
    heading: motion.heading,
    omega: motion.omega,
  };
}
/** Live server name when set (#1066), falling back to the authored table or key. */
export function bodyDisplayName(body: {
  id: string;
  key: string;
  name?: string;
}) {
  const live = body.name?.trim();
  if (live) return live;
  return (
    displayNames.get(body.id) ??
    body.key
      .split("-")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ")
  );
}
/** So far a star radiates, and how strongly. */
function radiationOf(body: {
  kind: string;
  appearance?: string;
  star?: StarTraits;
}) {
  const own =
    body.kind === "star"
      ? starRadiation(body.appearance, body.star)
      : undefined;
  return own
    ? {
        radiationM: own.reachM,
        radiationPerS: own.perS,
        intensity: own.intensity,
        rim: own.rim,
      }
    : {};
}
type DestinationBody = {
  id: string;
  key: string;
  name?: string;
  kind: string;
  appearance?: string;
  star?: StarTraits;
  x: number;
  y: number;
};
type BodyDestination = {
  appearance?: string;
  id: string;
  kind: string;
  x: number;
  y: number;
  name: string;
  radiationM?: number;
  radiationPerS?: number;
  intensity?: number;
  rim?: number;
};
const cachedDestinations = new WeakMap<
  readonly DestinationBody[],
  BodyDestination[]
>();
export function bodyDestinations(bodies: readonly DestinationBody[]) {
  const hit = cachedDestinations.get(bodies);
  if (hit) return hit;
  const result = bodies
    .filter(
      (body) =>
        body.kind === "planet" || body.kind === "star" || body.kind === "moon",
    )
    .map((body) => ({
      ...(body.appearance ? { appearance: body.appearance } : {}),
      id: body.id,
      kind: body.kind,
      x: body.x,
      y: body.y,
      name: bodyDisplayName(body),
      ...radiationOf(body),
    }));
  cachedDestinations.set(bodies, result);
  return result;
}
