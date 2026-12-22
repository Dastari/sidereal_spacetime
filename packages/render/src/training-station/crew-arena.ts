import { CHARACTER_PERSONAL_APPEARANCE_KEYS } from "@sidereal/content/appearance";
import { resolveCrewAppearance } from "../crew/appearance";
import type { CharacterPreviewAppearance } from "../character-preview";
import { DT, walk } from "@sidereal/sim";

// In deck metres. The rendering boundary converts north (+Y) to Babylon -Z.
export const EDGE = 14;
export const LANES = {
  Corridor: 0,
  Ramps: -6,
  Slalom: 6,
  Range: 0,
  Lockers: -3,
  /** A hall of its own, far enough away never to be in one picture. */
  Factory: 60,
};
export type Lane = keyof typeof LANES;
export const ramp = {
  x: LANES.Ramps,
  width: 3,
  run: 4,
  landing: 1,
  rise: 1.25,
};
const block = (
  x: number,
  y: number,
  width: number,
  depth: number,
  height: number,
) => ({ x, y, width, depth, height });
export const barriers = [
  // A 1.4 m passage with opposing exits, plus a corner beyond the far end.
  block(-0.9, 1, 0.4, 6, 1.55),
  block(0.9, 0, 0.4, 4, 1.55),
  block(-1.9, 4, 2.4, 0.4, 1.55),
  block(1.9, 2, 2.4, 0.4, 1.55),
  block(1.9, 5, 2.4, 0.4, 1.55),
  ...[-1, 1].map((sign) =>
    block(
      ramp.x + sign * (ramp.width / 2 + 0.1),
      0,
      0.2,
      2 * (ramp.landing + ramp.run),
      ramp.rise + 0.15,
    ),
  ),
  ...[-3, 0, 3, 6].map((y, index) =>
    block(
      LANES.Slalom + (index % 2 ? -0.85 : 0.85),
      y,
      2.1,
      1,
      index % 2 ? 1.25 : 0.85,
    ),
  ),
];
export const dummySize = { width: 0.8, depth: 0.7, height: 1.88 };
export const dummies = [-3, 0, 3].map((x) => ({ x, y: 12.5, ...dummySize }));
export const displays = [
  {
    ...block(-5, -8, 1.25, 1, 2.25),
    model: "suit-locker",
    label: "Glass locker",
  },
  { ...block(-3, -8, 1.2, 0.9, 2.2), model: "suit-rack", label: "Open rack" },
  {
    ...block(-1, -8, 0.9, 0.8, 1.8),
    model: "mannequin-plinth",
    label: "Mannequin",
  },
] as const;
export const stores = [
  ...displays,
  ...[-1, 1].flatMap((sign, index) => [
    {
      ...block(4.75 * sign, 10.5, 1.6, 0.75, 1.75),
      model: "gear-rack" as const,
      label: index ? "Energy rack" : "Kinetic rack",
      index,
    },
    {
      ...block(4.75 * sign, 8.25, 1.1, 0.8, 0.7),
      model: "supply-crate" as const,
      label: index ? "Cell crate" : "Ammo crate",
      index,
    },
  ]),
];
export function nearestStore(x: number, y: number) {
  let best = -1,
    distance = 1.86;
  stores.forEach((s, i) => {
    const d = Math.hypot(x - s.x, y - s.y);
    if (
      d < distance &&
      (s.model === "supply-crate" || y <= s.y + s.depth / 2)
    ) {
      distance = d;
      best = i;
    }
  });
  return best;
}
export const cover = [...barriers, ...stores];
const blocks = [...cover, ...dummies];
/** Where the plan of the test factory starts, and the free deck around it. */
export const hall = { x: LANES.Factory, y: -16, margin: 3 };
export const spawn = (lane: Lane) => ({
  x: LANES[lane] - (lane === "Factory" ? 1.5 : 0),
  y:
    lane === "Factory"
      ? // The west end of the aisle between the ore stores.
        hall.y + 11.5
      : lane === "Range"
        ? 9
        : lane === "Lockers"
          ? -9.5
          : lane === "Corridor"
            ? -4
            : -6,
});
export function elevation(x: number, y: number) {
  if (Math.abs(x - ramp.x) > ramp.width / 2) return 0;
  return (
    ramp.rise *
    Math.max(0, Math.min(1, (ramp.landing + ramp.run - Math.abs(y)) / ramp.run))
  );
}
const limit = (n: number) => Math.max(0.3 - EDGE, Math.min(EDGE - 0.3, n));
const constrain = (x: number, y: number) => ({ x: limit(x), y: limit(y) });

export function stepArena(
  start: { x: number; y: number },
  dx: number,
  dy: number,
  sprint: boolean,
  crouch: boolean,
  dt: number,
  obstacles: Parameters<typeof walk>[4] = blocks,
  bounds: NonNullable<Parameters<typeof walk>[6]> = constrain,
) {
  const norm = Math.max(1, Math.hypot(dx, dy));
  let pos = start;
  // Reuse the game’s swept axis steps. A fractional final step keeps high-refresh
  // movement smooth and never crosses a blocker after a dropped frame.
  for (let t = Math.min(dt, 0.1); t > 1e-8; t -= DT) {
    const scale = (Math.min(1, t / DT) * (crouch ? 0.5 : 1)) / norm;
    pos = walk(
      pos.x,
      pos.y,
      dx * scale,
      dy * scale,
      obstacles,
      sprint && !crouch,
      bounds,
    );
  }
  const x = pos.x - start.x,
    y = pos.y - start.y;
  const speed = dt > 0 ? Math.hypot(x, y) / dt : 0;
  return {
    ...pos,
    height: elevation(pos.x, pos.y),
    speed,
    travelYaw: speed > 1e-6 ? -Math.atan2(x, y) : undefined,
  };
}

// The orthographic camera target coincides with the actor's upper body.
// Horizontal movement stays 1:1, depth is foreshortened by the camera pitch.
export function cursorOffset(x: number, y: number, pitch: number) {
  const z = y / Math.sin(pitch);
  return { x, z, yaw: Math.hypot(x, z) < 0.1 ? undefined : -Math.atan2(x, -z) };
}

// Only the cursor target moves. Combat has one hold pose, including while
// turning, crossing a ramp or changing the selected item.
export function arenaAim(
  combat: boolean,
  { x, y, height }: { x: number; y: number; height: number },
  offset?: ReturnType<typeof cursorOffset>,
) {
  return {
    combat,
    holdPose: combat ? ("scoped" as const) : undefined,
    aimPoint:
      combat && offset
        ? { x: x + offset.x, y: height + 1.08, z: -y + offset.z }
        : undefined,
  };
}

// Keep the person's resolved features, including defaults from the original preset.
export function fitPracticeOutfit(
  person: CharacterPreviewAppearance,
  gear: CharacterPreviewAppearance,
) {
  const identity = resolveCrewAppearance(person);
  return {
    ...gear,
    ...Object.fromEntries(
      CHARACTER_PERSONAL_APPEARANCE_KEYS.map((key) => [key, identity[key]]),
    ),
    equipmentItem: person.equipmentItem,
  };
}
