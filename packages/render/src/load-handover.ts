/**
 * A load goes from the deck into somebody's arms and back. The deck and the arms each draw it by
 * themselves; here they agree who does, so that there is one of it on the screen at any time and it
 * never jumps. Presentation only: where a load is, the server says.
 */
import type { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";

export interface DeckLoad {
  kind: "crate" | "item";
  /** The size of the crate, or the definition of the goods. */
  look: string;
  /** Which one it is: crates have their own colours. */
  id?: string;
  /** The middle of its underside in render space, as it stands. */
  at: Matrix;
}
/** A load that has just left the deck. */
interface Leaving extends DeckLoad {
  since: number;
  /** Somebody lifts it, and draws it from now on or soon. */
  claimed?: boolean;
  drawn?: boolean;
}
export interface LoadBearer {
  /** Where it goes now that it stands on the deck again. */
  target?: Matrix;
  /** The deck has its model. Until then the arms draw it, so that it is never gone in between. */
  ready?(): boolean;
  /** The deck may draw it. */
  release(): void;
}
interface Bearer extends LoadBearer {
  kind: string;
  look: string;
  where(): Vector3;
  released: boolean;
}

/** Between the arms and the place, metres: further away it is another one. */
const REACH_M = 3.2;
/** So long the deck waits for whoever lifts it, and then for the picture in the arms. */
const NOTICE_MS = 90,
  DRAWN_MS = 1500;
/** No load is on its way for longer than this. */
const LANDED_MS = 2500;

function createHandover(now = () => performance.now()) {
  let leaving: Leaving[] = [];
  const bearers = new Set<Bearer>();
  const fits = (
    a: { kind: string; look: string },
    b: { kind: string; look: string },
  ) => a.kind === b.kind && a.look === b.look;
  return {
    /** The deck: this one is gone. Tells for how long the deck still has to draw it. */
    leave(load: DeckLoad): () => boolean {
      const entry: Leaving = { ...load, since: now() };
      leaving = leaving.filter((l) => now() - l.since < DRAWN_MS);
      leaving.push(entry);
      return () =>
        !entry.drawn &&
        now() - entry.since < (entry.claimed ? DRAWN_MS : NOTICE_MS);
    },
    /** The arms: where the load comes from. `drawn` once the arms draw it. */
    take(kind: string, look: string, near: Vector3) {
      let best: Leaving | undefined,
        gap = REACH_M;
      for (const l of leaving) {
        if (l.claimed || !fits(l, { kind, look }) || now() - l.since > DRAWN_MS)
          continue;
        const t = l.at.m,
          d = Math.hypot(t[12]! - near.x, t[13]! - near.y, t[14]! - near.z);
        // Of two at the same place it is the one that has just left.
        if (d <= gap) [best, gap] = [l, d];
      }
      if (!best) return undefined;
      const from = best;
      from.claimed = true;
      return {
        ...{ at: from.at, id: from.id },
        drawn: () => {
          from.drawn = true;
        },
      };
    },
    /** The arms: they have it now, until `release`. */
    bear(kind: string, look: string, where: () => Vector3): LoadBearer {
      const bearer: Bearer = {
        ...{ kind, look, where, released: false },
        release() {
          bearer.released = true;
          bearers.delete(bearer);
        },
      };
      bearers.add(bearer);
      return bearer;
    },
    /** The deck: this one is new here. If it comes out of somebody's arms, tells how long that takes. */
    arrive(
      load: DeckLoad,
      ready?: () => boolean,
      /** A small thing: the hand that has it may only be told in a moment. */
      waits = false,
    ): (() => boolean) | undefined {
      const since = now(),
        [x, y, z] = [load.at.m[12]!, load.at.m[13]!, load.at.m[14]!];
      const meet = () => {
        let best: Bearer | undefined,
          gap = REACH_M;
        for (const b of bearers) {
          if (b.target || !fits(b, load)) continue;
          const p = b.where(),
            d = Math.hypot(p.x - x, p.y - y, p.z - z);
          if (d < gap) [best, gap] = [b, d];
        }
        if (!best) return undefined;
        best.target = load.at;
        best.ready = ready;
        return best;
      };
      let from = meet(),
        asks = 0;
      if (!from && !waits) return undefined;
      return () => {
        const passed = now() - since,
          // A slow machine has no picture in so short a time.
          early = passed < NOTICE_MS || asks++ < 2;
        if (!from && early) from = meet();
        return from ? !from.released && passed < LANDED_MS : early;
      };
    },
  };
}
export type LoadHandover = ReturnType<typeof createHandover>;
const byScene = new WeakMap<Scene, LoadHandover>();
export function loadHandover(scene: Scene): LoadHandover {
  let one = byScene.get(scene);
  if (!one) byScene.set(scene, (one = createHandover()));
  return one;
}
