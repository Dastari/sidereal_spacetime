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
type BodyFrame = {
  from: object[];
  bodies: Presented[];
  sizes: object;
  admission: Snapshot["admission"];
};
const last = new WeakMap<SharedWorldStore, BodyFrame>();
// Navigation consumes immutable table snapshots. Never reuse its poses for
// the renderer, which samples between server updates even for unchanged rows.
const navigation = new WeakMap<
  SharedWorldStore,
  BodyFrame & Pick<Snapshot, "bodyDescription" | "bodyMotion">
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
  const saved = interpolate ? undefined : navigation.get(store);
  if (
    saved &&
    saved.bodyDescription === descriptions &&
    saved.bodyMotion === snapshot.bodyMotion &&
    saved.admission === snapshot.admission &&
    saved.sizes === sizes
  )
    return saved.bodies;
  const frame = interpolate ? last.get(store) : saved,
    kept =
      frame?.sizes === sizes && frame.admission === snapshot.admission
        ? frame
        : undefined,
    from: object[] = [],
    bodies: Presented[] = [];
  let same = true;
  // SharedWorldStore publishes both tables in bodyId order. Walk them
  // together even if a description or its motion has yet to arrive.
  const motions = snapshot.bodyMotion;
  let cursor = 0;
  for (const description of descriptions) {
    const id = description.bodyId;
    if (!interpolate) {
      while (cursor < motions.length && motions[cursor]!.bodyId < id) cursor++;
      if (motions[cursor]?.bodyId !== id) continue;
    }
    const motion = interpolate
      ? store.sampleBody(id, nowMs)
      : motions[cursor++];
    if (!motion || motion.systemId !== admission.systemId) continue;
    const at = from.length;
    const previous =
      kept?.from[at] === description ? kept.bodies[bodies.length] : undefined;
    if (previous && kept?.from[at + 1] === motion) bodies.push(previous);
    else {
      same = false;
      bodies.push(presentBody(previous ?? bodyDetails(description), motion));
    }
    from.push(description, motion);
  }
  const result =
    kept && same && kept.from.length === from.length ? kept.bodies : bodies;
  if (interpolate) {
    if (result !== kept?.bodies)
      last.set(store, { from, bodies, sizes, admission: snapshot.admission });
  } else {
    navigation.set(store, {
      bodyDescription: descriptions,
      bodyMotion: snapshot.bodyMotion,
      admission: snapshot.admission,
      from,
      bodies: result,
      sizes,
    });
  }
  return result;
}
type Snapshot = ReturnType<SharedWorldStore["getSnapshot"]>;
function bodyDetails(description: Snapshot["bodyDescription"][number]) {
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
  };
}
// Copy the static fields of an unchanged description, replacing the entire
// pose. A previous frame may still be in use by the chart or renderer.
function presentBody(
  details: ReturnType<typeof bodyDetails>,
  motion: Snapshot["bodyMotion"][number],
) {
  return {
    ...details,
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
