/** Rocks of an asteroid field are solid to people in suits, as they are to ships (#1473), with
 * their cuts. Rocks never move, so beside one a person is at rest. */
import { EVA, type EvaFreeState, type EvaStation } from "@sidereal/sim/eva";
import { pushOutOfCells } from "@sidereal/sim/rock-carving";
import {
  fieldRocksAlong,
  solidCells,
  type FieldReadDb,
} from "./asteroid-fields";
import { isGiantId } from "./giant-asteroids";
import { solidBody } from "./rock-pieces";

type Rocks = ReturnType<typeof fieldRocksAlong>;

/** The rocks that this person can touch or hold on to in this step. */
export const rocksAround = (
  db: FieldReadDb,
  systemId: string,
  at: { x: number; y: number },
): Rocks =>
  fieldRocksAlong(db, systemId, at, at, EVA.bubbleM).filter(
    (rock) =>
      // Inside a giant asteroid the wall counts, not the circle round all of it.
      !isGiantId(rock.id) ||
      !!solidBody(rock.id, solidCells(db, rock), at, at, EVA.bubbleM),
  );

/** What a person can hold still against: the station, or a rock that is nearer. */
export function nearestHold(
  station: EvaStation | undefined,
  rocks: Rocks,
  at: { x: number; y: number },
): EvaStation | undefined {
  let near = station;
  for (const { id, x, y, radius } of rocks) {
    const gapM = Math.max(0, Math.hypot(at.x - x, at.y - y) - radius);
    if (gapM < (near?.gapM ?? Infinity)) near = { id, gapM };
  }
  return near;
}

/** Pushes a person out of the rocks, and answers how fast they hit one. */
export function rockContact(
  db: FieldReadDb,
  rocks: Rocks,
  body: EvaFreeState,
): { body: EvaFreeState; impactSpeed: number } | undefined {
  // Deeper than anybody gets in one step: the rock came to them, and that does no harm.
  const flown =
    2 * EVA.bodyRadiusM + Math.hypot(body.vx, body.vy) * EVA.tickSeconds;
  let now = body,
    impactSpeed = 0;
  for (const rock of rocks) {
    if (
      Math.hypot(now.x - rock.x, now.y - rock.y) >=
      rock.radius + EVA.bodyRadiusM
    )
      continue;
    const { frame, grid, left } = solidCells(db, rock),
      out = pushOutOfCells(
        left,
        grid.n,
        frame.radius,
        { x: now.x - frame.x, y: now.y - frame.y },
        EVA.bodyRadiusM,
      ),
      to = out && { x: frame.x + out.x, y: frame.y + out.y };
    if (!to) continue;
    const dx = to.x - now.x,
      dy = to.y - now.y,
      moved = Math.hypot(dx, dy);
    if (!moved) continue;
    const into = Math.min(0, (now.vx * dx + now.vy * dy) / moved);
    if (moved <= flown) impactSpeed = Math.max(impactSpeed, -into);
    now = {
      ...now,
      ...to,
      vx: now.vx - (into * dx) / moved,
      vy: now.vy - (into * dy) / moved,
    };
  }
  return now === body ? undefined : { body: now, impactSpeed };
}
