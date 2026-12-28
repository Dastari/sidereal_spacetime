/**
 * What goes on after a hit, in the flight view (#422): air that rushes out of a new hole, a part that
 * bursts and burns on, sparks out of what is broken, and the end of a ship. The server only says which
 * places are open and which parts are gone; when that is seen to happen, it happens here.
 *
 * Every one of them is a small record with a place on its ship. All are drawn with the hits, in the one draw
 * of the ship weapons.
 */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { Shape, type CombatBatch } from "./ship-activation-batch";
import {
  createFlashLimit,
  createShipImpacts,
  type ImpactKind,
} from "./ship-impacts";
import { shipFrame } from "./ship-frame";
import type { Struck } from "./struck-surface";
import type { Share } from "./fight-budget";

/** A place on a ship, in its own frame, and the way out of the hull there. */
export interface Spot {
  root: TransformNode;
  x: number;
  y: number;
  z: number;
  outX: number;
  outZ: number;
}
/** What the part was, as far as it burns in its own way. */
export type PartKind = "gun" | "engine" | "shield" | "other";

interface Trouble extends Spot {
  kind: "air" | "fire" | "sparks" | "core" | "scar";
  size: number;
  start: number;
  /** Milliseconds; for sparks that go on until the repair, Infinity. */
  lasts: number;
  seed: number;
  /** Whose it is, to take it off again. */
  of: object;
  /** Share of its pieces, told when it is first drawn. */
  many?: number;
}
/** The light of one engine, told anew in every frame it burns. */
interface Lamp {
  root: TransformNode;
  x: number;
  y: number;
  z: number;
  size: number;
  colour: number;
  power: number;
}
const MOST_LAMPS = 160;
interface Later {
  at: number;
  run(now: number): void;
}

const MOST = 140,
  CORE_MS = 2600,
  AIR_MS = 5200,
  FIRE_MS = 15_000,
  GAS = 0xcfe4f7,
  SMOKE = 0x35323a,
  FLAME = 0xff7a1c;
/** Delay (s), reach and strength of the two waves of a lost ship. Weak machines have the first. */
const WAVES = [
  [0, 3.4, 1.1],
  [0.16, 2.3, 0.7],
] as const;
const PART_BURST: Record<PartKind, ImpactKind> = {
  gun: "shell",
  engine: "blast",
  shield: "rail",
  other: "shell",
};
const dice = (n: number) => {
  const s = Math.sin(n * 91.7 + 47.3) * 43758.5453;
  return s - Math.floor(s);
};

function create() {
  const limit = createFlashLimit(),
    impacts = createShipImpacts(limit),
    troubles: Trouble[] = [],
    later: Later[] = [],
    /** When the last shot that flies at a ship is there. */
    landing = new WeakMap<TransformNode, number>();
  const lamps: Lamp[] = [];
  let lit = 0;
  let serial = 0,
    frame = { x: 0, y: 0 };
  const place = { x: 0, y: 0, z: 0, outX: 0, outZ: 0 };
  function find(spot: Spot) {
    const { x, y, z, cos: c, sin: s } = shipFrame(spot.root);
    place.x = x + c * spot.x + s * spot.z;
    place.y = y + spot.y;
    place.z = z - s * spot.x + c * spot.z;
    place.outX = c * spot.outX + s * spot.outZ;
    place.outZ = -s * spot.outX + c * spot.outZ;
    return place;
  }
  function trouble(
    kind: Trouble["kind"],
    spot: Spot,
    size: number,
    start: number,
    lasts: number,
    of: object,
  ) {
    if (troubles.length >= MOST) troubles.shift();
    troubles.push({
      ...spot,
      ...{ kind, size, start, lasts, of, seed: dice(++serial) },
    });
  }
  function burst(
    kind: ImpactKind,
    spot: Spot,
    size: number,
    struck: Struck,
    now: number,
  ) {
    const { x, y, z, outX, outZ } = find(spot);
    impacts.add(
      {
        ...{ kind, size, struck, y },
        ...{ x: x + frame.x, z: z - frame.y, dx: -outX, dz: -outZ },
      },
      now,
      frame,
    );
  }
  const soon = (at: number, run: Later["run"]) => void later.push({ at, run });

  return {
    impacts,
    /** The weapons are drawn too, so a wound can wait for its shot. */
    fighting: false,
    landing,
    /** The view of the own ship is inside the node that is fired at. */
    landsAt(root: TransformNode) {
      let at = 0;
      for (
        let node: Node | null = root;
        node instanceof TransformNode;
        node = node.parent
      )
        at = Math.max(at, landing.get(node) ?? 0);
      return at;
    },
    get busy() {
      return impacts.size + troubles.length + later.length > 0;
    },
    lamp(
      ...[root, x, y, z, size, { r, g, b }, power]: [
        root: TransformNode,
        x: number,
        y: number,
        z: number,
        size: number,
        colour: { r: number; g: number; b: number },
        power: number,
      ]
    ) {
      if (lit >= MOST_LAMPS || power < 0.01) return;
      const lamp = (lamps[lit++] ??= {} as Lamp),
        byte = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v)));
      Object.assign(lamp, { root, x, y, z, size, power });
      lamp.colour = (byte(r) << 16) | (byte(g) << 8) | byte(b);
    },
    /** Takes off what belongs to somebody: repaired, or out of sight. */
    end(of: object) {
      for (let i = troubles.length - 1; i >= 0; i--)
        if (troubles[i]!.of === of) troubles.splice(i, 1);
    },
    breach(spot: Spot, struck: Struck, now: number, of: object) {
      burst("gun", spot, 1.5, struck, now);
      trouble("air", spot, 1, now, AIR_MS, of);
      trouble("sparks", spot, 0.7, now, 9000, of);
    },
    partLost(
      ...[kind, spot, sizeM, struck, now, of]: [
        kind: PartKind,
        spot: Spot,
        sizeM: number,
        struck: Struck,
        now: number,
        of: object,
      ]
    ) {
      const size = Math.max(0.8, Math.min(3, sizeM / 2.2)),
        blast = PART_BURST[kind];
      burst(blast, spot, blast === "blast" ? size * 4 : size, struck, now);
      // Its rounds go off one by one.
      if (kind === "gun")
        for (let i = 1; i <= 4; i++)
          soon(now + 220 * i + 170 * dice(serial + i), (at) =>
            burst(
              "gun",
              {
                ...spot,
                x: spot.x + (dice(i * 3 + serial) - 0.5) * sizeM,
                z: spot.z + (dice(i * 7 + serial) - 0.5) * sizeM,
              },
              ...([size * (0.9 + 0.5 * dice(i)), struck, at] as const),
            ),
          );
      trouble("fire", spot, size, now + 80, FIRE_MS, of);
    },
    /** What broke off burns on while it drifts, and its smoke stays behind. */
    smoulder(
      ...[piece, size, now, lasts, speed]: [
        piece: TransformNode,
        size: number,
        now: number,
        lasts: number,
        speed: { x: number; z: number },
      ]
    ) {
      const l = Math.hypot(speed.x, speed.z) || 1;
      trouble(
        "fire",
        {
          ...{ root: piece, x: 0, y: 0, z: 0 },
          ...{ outX: -speed.x / l, outZ: -speed.z / l },
        },
        ...([size, now, lasts, piece] as const),
      );
    },
    /** A broken part throws sparks until somebody mends it. */
    sparks(spot: Spot, sizeM: number, now: number, of: object) {
      trouble("sparks", spot, Math.min(2, sizeM / 2), now, Infinity, of);
    },
    /**
     * The end of a ship: it burns through in one place after the other, then its core goes. The wreck
     * stays and burns out.
     */
    shipLost(
      ...[root, spots, radiusM, struck, now, of]: [
        root: TransformNode,
        /** Places on its hull, the first is its middle. */
        spots: readonly Spot[],
        radiusM: number,
        struck: Struck,
        now: number,
        of: object,
      ]
    ) {
      const core = 260 * spots.length + 500,
        [middle, ...rest] = spots;
      rest.forEach((spot, i) =>
        soon(now + 260 * i + 120 * dice(i + serial), (at) => {
          if (root.isDisposed()) return;
          burst(
            ...([
              "blast",
              spot,
              Math.max(3, radiusM * 0.3),
              struck,
              at,
            ] as const),
          );
          trouble("fire", spot, 1 + radiusM / 16, at, FIRE_MS * 1.7, of);
        }),
      );
      if (middle)
        soon(now + core, (at) => {
          if (root.isDisposed()) return;
          burst("blast", middle, Math.max(8, radiusM * 1.15), struck, at);
          // Above the whole ship, or the hull would hide it.
          const over = { ...middle, y: struck.top + 1.5 };
          trouble("core", over, radiusM, at, CORE_MS, of);
          trouble("fire", middle, 1.6 + radiusM / 10, at, FIRE_MS * 2, of);
        });
    },
    /** The burnt hull of a wreck, for as long as it is one. */
    scars(spots: readonly Spot[], radiusM: number, now: number, of: object) {
      spots.forEach((spot, i) =>
        trouble(
          "scar",
          spot,
          radiusM * (0.13 + 0.17 * dice(i * 5 + spot.x)),
          ...([now, Infinity, of] as const),
        ),
      );
    },
    draw(
      ...[batch, at, now, scale, share, reduced]: [
        batch: CombatBatch,
        at: { x: number; y: number },
        now: number,
        scale: number,
        share: Share,
        reduced: boolean,
      ]
    ) {
      frame = at;
      for (let i = later.length - 1; i >= 0; i--)
        if (now >= later[i]!.at) later.splice(i, 1)[0]!.run(now);
      const s = scale ** 0.5;
      for (let i = 0; i < lit; i++) {
        const { root, x, y, z, size, colour, power } = lamps[i]!;
        if (root.isDisposed() || !root.isEnabled()) continue;
        const at = shipFrame(root);
        batch.piece(
          Shape.Wash,
          at.x + at.cos * x + at.sin * z,
          at.y + y + size * 0.3,
          at.z - at.sin * x + at.cos * z,
          ...([size, 0, colour, power, 0] as const),
        );
      }
      lit = 0;
      for (let i = troubles.length - 1; i >= 0; i--) {
        const one = troubles[i]!,
          t = now - one.start;
        if (t >= one.lasts || one.root.isDisposed()) {
          troubles.splice(i, 1);
          continue;
        }
        if (t < 0 || !one.root.isEnabled()) continue;
        find(one);
        // The same number for as long as it lasts, or its pieces would jump.
        const many = (one.many ??=
          // Everybody looks at a ship that goes up: it counts as the middle of the picture.
          one.kind === "core" ? share(0, 0) : share(place.x, place.z));
        if (one.kind === "air") air(batch, one, t, s, many, reduced);
        else if (one.kind === "fire") fire(batch, one, t, s, many, reduced);
        else if (one.kind === "core") core(batch, one, t, now, many, reduced);
        else if (one.kind === "scar")
          batch.piece(
            Shape.Burn,
            ...([place.x, place.y + 0.08, place.z, one.size] as const),
            ...([one.seed * 6.283, FLAME] as const),
            // Its cracks still glow a little, now more and now less.
            reduced
              ? 0.3
              : 0.27 + 0.07 * Math.sin(now * 0.0011 + one.seed * 40),
            one.seed,
          );
        else if (!reduced) sparks(batch, one, t, s, many);
      }
      impacts.draw(batch, at, now, scale, share, reduced);
    },
  };

  /** The core of a ship goes: light on everything around, fire over the whole hull, a wave of gas and burning pieces. */
  function core(
    batch: CombatBatch,
    { seed, size: R }: Trouble,
    ms: number,
    now: number,
    many: number,
    reduced: boolean,
  ) {
    const { x, y, z } = place,
      t = ms / 1000,
      slow = Math.min(1.5, Math.max(0.8, (R / 18) ** 0.5)),
      bright = reduced ? 0.35 : 1;
    const light = 1 - t / (1.5 * slow);
    if (light > 0)
      batch.piece(
        Shape.Wash,
        ...([x, y + 1, z, R * 5.5, 0, 0xffa24a] as const),
        ...([0.75 * light ** 2 * bright, 0] as const),
      );
    const flash = 1 - t / (0.26 * slow);
    if (flash > 0 && !reduced) {
      const power = flash * limit(now, R);
      batch.flash(x, y + 1.2, z, R * (1.9 - 0.5 * flash), 0xffc27a, 2 * power);
      batch.flash(x, y + 1.3, z, R * 0.95, 0xffffff, 2 * power * flash);
    }
    // The gas runs ahead of the fire.
    for (const [late, far, power] of WAVES.slice(0, many < 0.5 ? 1 : 2)) {
      const u = (t - late) / (1.25 * slow);
      if (u <= 0 || u >= 1) continue;
      const wide = R * (0.4 + far * (1 - (1 - u) ** 2.2));
      batch.strip(
        ...([Shape.Shock, x, y + 0.9, z - wide, 0, 1, wide * 2, wide] as const),
        ...([0xffb766, power * (1 - u) ** 1.5 * bright] as const),
      );
    }
    const balls = Math.max(5, Math.round(11 * many));
    for (let i = 0; i < balls; i++) {
      const h = dice(seed * 19 + i),
        g = dice(seed * 43 + i * 3),
        age = (t - 0.34 * (i / balls) * slow) / ((0.95 + 0.75 * h) * slow);
      if (age <= 0 || age >= 1) continue;
      const a = i * 2.4 + seed * 6,
        off = i ? R * (0.18 + 0.5 * g) * (0.7 + 0.75 * age) : 0,
        r =
          R * (i ? 0.27 + 0.2 * h : 0.62) * (0.5 + 0.8 * (1 - (1 - age) ** 3));
      batch.piece(
        ...([Shape.Fire, x + Math.sin(a) * off, y + 0.5 + i * 0.03] as const),
        ...([z + Math.cos(a) * off, r, h * 6.283, FLAME, age, h] as const),
      );
    }
    if (reduced) return;
    // Pieces that burn as they fly, each with its own tail.
    const n = Math.round(13 * many);
    for (let i = 0; i < n; i++) {
      const h = dice(seed * 83 + i),
        g = dice(seed * 61 + i * 7),
        lasts = (1.3 + 1.2 * h) * slow,
        v = t / lasts;
      if (v >= 1) continue;
      const a = (i / n) * 6.283 + g,
        sx = Math.sin(a),
        sz = Math.cos(a),
        d = R * (0.3 + (1.3 + 1.9 * h) * t);
      batch.strip(
        ...([Shape.Trail, x + sx * (d - R * 0.6 * (1 - v)), y + 0.7] as const),
        ...([z + sz * (d - R * 0.6 * (1 - v)), sx, sz] as const),
        ...([R * 0.6 * (1 - v), R * 0.05, FLAME, 0.9 * (1 - v)] as const),
      );
      batch.piece(
        ...([Shape.Fire, x + sx * d, y + 0.75, z + sz * d] as const),
        ...([R * 0.075 * (0.7 + h), a, FLAME, 0.1 + 0.8 * v, g] as const),
      );
    }
  }
  function air(
    batch: CombatBatch,
    { seed, size, lasts }: Trouble,
    t: number,
    s: number,
    many: number,
    reduced: boolean,
  ) {
    const { x, y, z, outX, outZ } = place,
      left = 1 - t / lasts,
      // The room empties fast at first.
      press = left ** 2.2,
      long = (2.2 + 8.5 * press) * size * s;
    for (const [share, wide, power] of [
      [1, 0.3, 0.62],
      [0.62, 0.17, 0.85],
    ] as const)
      batch.strip(
        ...([Shape.Gas, x, y + 0.25, z, outX, outZ] as const),
        ...([long * share, long * wide, GAS] as const),
        power * Math.min(1, press * 2.4),
        reduced ? seed : (t / 640 + seed) % 1,
      );
    if (reduced) return;
    // What lay loose in the room flies out with it.
    const n = Math.round(9 * many);
    for (let i = 0; i < n; i++) {
      const h = dice(seed * 57 + i),
        age = (t - 1300 * h) / 1500;
      if (age <= 0 || age >= 1) continue;
      const lean = (dice(seed * 23 + i) - 0.5) * 0.7,
        c = Math.cos(lean),
        q = Math.sin(lean),
        dx = c * outX + q * outZ,
        dz = c * outZ - q * outX,
        far = (3 + 7 * h) * size * age * s;
      batch.piece(
        Shape.Chip,
        ...([x + dx * far, y + 0.3, z + dz * far] as const),
        ...([(0.08 + 0.12 * h) * s, age * 9 * (h - 0.3)] as const),
        ...([
          i % 3 ? 0xb8c0cc : 0xe09a3c,
          Math.min(1, 3 - 3 * age),
          h,
        ] as const),
      );
    }
  }
  function fire(
    batch: CombatBatch,
    { seed, size, lasts }: Trouble,
    t: number,
    s: number,
    many: number,
    reduced: boolean,
  ) {
    const { x, y, z, outX, outZ } = place,
      left = Math.max(0, 1 - t / lasts),
      strong = Math.min(1, t / 250) * left ** 0.7,
      r = 0.62 * size * s;
    batch.piece(
      ...([Shape.Wash, x, y + 0.25, z, r * 3.6, 0, FLAME] as const),
      0.26 * strong * (reduced ? 1 : 0.86 + 0.14 * Math.sin(t * 0.011 + seed)),
      0,
    );
    // Tongues of fire that rise one after the other and drift outwards.
    const n = Math.max(2, Math.round(4 * many));
    for (let i = 0; i < n; i++) {
      const turn = (t / 900 + i / n + seed) % 1,
        round = Math.floor(t / 900 + i / n + seed),
        h = dice(round * 13 + i + seed * 41),
        side = (h - 0.5) * 1.3 * r;
      const at = reduced ? 0.35 : turn;
      batch.piece(
        Shape.Fire,
        x + outX * r * 1.7 * at - outZ * side,
        y + 0.3 + 0.02 * i,
        z + outZ * r * 1.7 * at + outX * side,
        r * (0.55 + 0.5 * at) * (0.45 + 0.55 * strong),
        h * 6.283,
        FLAME,
        0.16 + 0.8 * at + 0.4 * (1 - strong) * (1 - at),
        h,
      );
    }
    if (reduced) return;
    const puffs = Math.round(5 * many);
    for (let i = 0; i < puffs; i++) {
      const cycle = t / 2600 + i / puffs + seed,
        v = cycle % 1,
        h = dice(Math.floor(cycle) * 17 + i + seed * 7);
      if (cycle < i / puffs + seed + 0.02) continue;
      const far = r * (1 + 5.5 * v),
        side = (h - 0.5) * r * (1 + 3 * v);
      batch.piece(
        Shape.Billow,
        x + outX * far - outZ * side,
        y + 0.28,
        z + outZ * far + outX * side,
        ...([r * (0.7 + 1.9 * v), h * 6.283 + v, SMOKE] as const),
        ...([0.5 * strong * Math.min(1, v * 8) * (1 - v) ** 1.3, h] as const),
      );
    }
  }
  function sparks(
    batch: CombatBatch,
    { seed, size, lasts }: Trouble,
    t: number,
    s: number,
    many: number,
  ) {
    // A short shower every two or three seconds, each time a little different.
    const every = 2100 + 1500 * seed,
      cycle = t / every + seed,
      v = ((cycle % 1) * every) / 620;
    if (v >= 1) return;
    const { x, y, z, outX, outZ } = place,
      round = Math.floor(cycle),
      fade = Number.isFinite(lasts) ? 1 - t / lasts : 1;
    // Not brighter than a lamp: it goes on for long.
    batch.flash(
      ...([x, y + 0.3, z, 0.42 * size * s, 0xffc46a] as const),
      0.9 * (1 - v) ** 2 * fade,
    );
    const n = Math.round(7 * many);
    for (let i = 0; i < n; i++) {
      const h = dice(round * 31 + i + seed * 11),
        a =
          Math.atan2(outX, outZ) + (dice(round * 7 + i * 3 + seed) - 0.5) * 2.6,
        sx = Math.sin(a),
        sz = Math.cos(a),
        far = (1 + 1.8 * h) * size * s,
        d = far * (1 - (1 - v) ** 2),
        tail = Math.min(d, 0.3 * far * (1 - v));
      batch.strip(
        Shape.Tracer,
        ...([x + sx * (d - tail), y + 0.3, z + sz * (d - tail)] as const),
        ...([sx, sz, tail, 0.06 * s, 0xffb04a, 1.7 * (1 - v) * fade] as const),
      );
    }
  }
}
export type ShipFx = ReturnType<typeof create>;
const scenes = new WeakMap<Scene, ShipFx>();
/** One for all ships of a scene. */
export function shipFx(scene: Scene): ShipFx {
  let fx = scenes.get(scene);
  if (!fx) scenes.set(scene, (fx = create()));
  return fx;
}
