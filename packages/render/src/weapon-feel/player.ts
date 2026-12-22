import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  flightSeconds,
  type ProjectileFeel,
  type WeaponFeel,
} from "@sidereal/content/weapon-feel";
import type { ManagedLocalLight } from "../local-light-budget";
import type { WeaponEvent, WeaponEventListener } from "../weapon-events";
import { createFeelBatch, Shape } from "./batch";
import { createRandom } from "./impulse";
import { flashReduced, weaponFeelSettings } from "./settings";

/** Everything below is fixed at start-up. More fire never means more memory or draw calls. */
export const FEEL_CAPS = {
  /** Flashes, beams, impacts and marks. */
  core: 320,
  /** Smoke, motes, shimmer. These give way first. */
  ambient: 256,
  solids: 72,
  rounds: 64,
  /** Particles alive with the reduced setting. */
  reducedCore: 160,
  reducedAmbient: 40,
  reducedSolids: 16,
} as const;
/** Total burst light before the whole scene is turned down, so massed fire never whites out. */
const EXPOSURE_BUDGET = 2.6;

export interface FeelPose {
  position: Vector3;
  direction: Vector3;
}
export interface FeelRay {
  end: Vector3;
  struck: boolean;
  /** Deck height under the end, in the effect frame. */
  deckY?: number;
  /** What the ray stopped at, when known. A body takes no lasting mark. */
  surface?: "structure" | "body";
  /** Outward normal of the struck surface. Guessed from the shot when absent. */
  normal?: Vector3;
}
export interface FeelShot {
  feel: WeaponFeel;
  /** Energy colour, `#rrggbb`. */
  color?: string;
  shooterId?: string;
  muzzle: FeelPose & { follow?: () => FeelPose | undefined };
  /** Casing or vent exit. Falls back to a point beside the grip. */
  eject?: () => FeelPose | undefined;
  rays: readonly FeelRay[];
}

const enum Fade {
  Linear,
  Quick,
  /** Full, then gone. */
  Burst,
  /** Swells, then thins. */
  Puff,
  /** Holds, then fades at the end. */
  Mark,
}
interface Anchor {
  read?: () => FeelPose | undefined;
  frame: number;
  lost: boolean;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
}
interface Particle {
  live: boolean;
  shown: boolean;
  order: number;
  shape: Shape;
  fade: Fade;
  hot: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  floor: number;
  ax: number;
  ay: number;
  az: number;
  /** Streaks point along their own motion, this many seconds long. */
  streak: number;
  roll: number;
  spin: number;
  r: number;
  g: number;
  b: number;
  power: number;
  size: number;
  grow: number;
  tall: number;
  life: number;
  age: number;
  delay: number;
  seed: number;
  /** Counts toward scene exposure. */
  bright: boolean;
  /** Light lying on a surface; switched by the local light budget. */
  pool: 0 | 1 | 2;
  anchor?: Anchor;
  ahead: number;
  length: number;
  /** Anchored at the muzzle, ends at a fixed point. */
  toPoint: boolean;
}
interface Solid {
  live: boolean;
  order: number;
  chip: boolean;
  owner: string;
  profile: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  wx: number;
  wy: number;
  wz: number;
  radius: number;
  length: number;
  r: number;
  g: number;
  b: number;
  floor: number;
  bounces: number;
  rest: boolean;
  age: number;
  life: number;
}
interface Round {
  shot: LiveShot;
  p: ProjectileFeel;
  anchor?: Anchor;
  from: Vector3;
  to: Vector3;
  ray: FeelRay;
  length: number;
  flight: number;
  t: number;
  shown: boolean;
  motes: number;
  seed: number;
  /** Share of the shot carried by this ray (pellets split it). */
  share: number;
  /** The first struck ray speaks for the shot. */
  speaks: boolean;
}
interface LiveShot {
  feel: WeaponFeel;
  color: Color3;
  shooterId: string;
}
interface Shooter {
  heat: number;
  streak: number;
  last: number;
}

const BRASS = [0.86, 0.6, 0.24] as const;
const GREY = [0.46, 0.47, 0.52] as const;

export interface FeelPlayerOptions {
  /** Presentation time scale (slow motion in review). */
  timeScale?: number;
  onEvent?: WeaponEventListener;
}

/**
 * Plays accepted shots. Input is a profile and the server's own end points; output is pixels and
 * events. It has no way to change either: it keeps copies of what it is given and writes nothing
 * back.
 */
export function createFeelPlayer(
  scene: Scene,
  parent: TransformNode,
  options: FeelPlayerOptions = {},
) {
  const settings = weaponFeelSettings(scene);
  const batch = createFeelBatch(scene, parent, {
    // Rounds draw up to four shapes each beside the particles.
    soft: FEEL_CAPS.core + FEEL_CAPS.ambient + FEEL_CAPS.rounds * 4,
    solid: FEEL_CAPS.solids,
  });
  const random = createRandom(1229);
  const spread = (k = 1) => (random() * 2 - 1) * k;
  const blank = (): Particle => ({
    live: false,
    shown: false,
    order: 0,
    shape: Shape.Glow,
    fade: Fade.Linear,
    hot: 0,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    gravity: 0,
    drag: 0,
    floor: -Infinity,
    ax: 0,
    ay: 0,
    az: 0,
    streak: 0,
    roll: 0,
    spin: 0,
    r: 1,
    g: 1,
    b: 1,
    power: 1,
    size: 0.1,
    grow: 1,
    tall: 1,
    life: 0.1,
    age: 0,
    delay: 0,
    seed: 0,
    bright: false,
    pool: 0,
    anchor: undefined,
    ahead: 0,
    length: 0,
    toPoint: false,
  });
  const rest = blank();
  const core = Array.from({ length: FEEL_CAPS.core }, blank);
  const ambient = Array.from({ length: FEEL_CAPS.ambient }, blank);
  const solids: Solid[] = Array.from({ length: FEEL_CAPS.solids }, () => ({
    live: false,
    order: 0,
    chip: false,
    owner: "",
    profile: "",
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    wx: 0,
    wy: 0,
    wz: 0,
    radius: 0,
    length: 0,
    r: 1,
    g: 1,
    b: 1,
    floor: 0,
    bounces: 0,
    rest: false,
    age: 0,
    life: 0,
  }));
  const rounds: Round[] = [];
  const pending: { at: number; run: () => void }[] = [];
  const shooters = new Map<string, Shooter>();
  const listeners = new Set<WeaponEventListener>();
  if (options.onEvent) listeners.add(options.onEvent);
  let order = 0,
    clock = 0,
    frame = 0,
    exposure = 1,
    disposed = false,
    drawn = { soft: 0, solid: 0 };
  // The local light setting can switch off light lying on surfaces.
  const poolAllowed = [true, true, true];
  const poolAt = [
    { on: false, x: 0, y: 0, z: 0, radius: 0, power: 0 },
    { on: false, x: 0, y: 0, z: 0, radius: 0, power: 0 },
  ];

  const emit = (event: WeaponEvent) => {
    for (const listener of listeners)
      try {
        listener(event);
      } catch (error) {
        // A broken listener must not stop the effects or the frame.
        console.warn("Weapon event listener failed", error);
      }
  };

  /** A free slot, or the oldest one. */
  function take<T extends { live: boolean; order: number }>(
    pool: T[],
    cap: number,
  ): T {
    let oldest = pool[0];
    for (let i = 0; i < cap; i++) {
      const slot = pool[i];
      if (!slot.live) {
        oldest = slot;
        break;
      }
      if (slot.order < oldest.order) oldest = slot;
    }
    oldest.live = true;
    oldest.order = ++order;
    return oldest;
  }
  const reduced = () => settings.quality === "reduced";
  function add(
    shape: Shape,
    color: { r: number; g: number; b: number },
    init: Partial<Particle>,
    hanging = false,
  ) {
    if (hanging && settings.reducedMotion) return;
    const slot = hanging
      ? take(ambient, reduced() ? FEEL_CAPS.reducedAmbient : FEEL_CAPS.ambient)
      : take(core, reduced() ? FEEL_CAPS.reducedCore : FEEL_CAPS.core);
    const keep = slot.order;
    Object.assign(slot, rest, init);
    slot.live = true;
    slot.order = keep;
    slot.shape = shape;
    slot.r = color.r;
    slot.g = color.g;
    slot.b = color.b;
    slot.seed = random();
  }
  /** Piece counts drop with the reduced setting but never to nothing. */
  const some = (n: number) => {
    const whole = Math.floor(n) + (random() < n % 1 ? 1 : 0);
    return reduced() ? Math.min(2, Math.ceil(whole * 0.35)) : whole;
  };

  function read(anchor: Anchor) {
    if (anchor.frame === frame || !anchor.read) return;
    anchor.frame = frame;
    const pose = anchor.read();
    if (!pose) {
      anchor.lost = true;
      return;
    }
    anchor.x = pose.position.x;
    anchor.y = pose.position.y;
    anchor.z = pose.position.z;
    anchor.dx = pose.direction.x;
    anchor.dy = pose.direction.y;
    anchor.dz = pose.direction.z;
  }
  const anchorAt = (pose: FeelPose, follow?: () => FeelPose | undefined) => ({
    read: follow,
    frame: -1,
    lost: false,
    x: pose.position.x,
    y: pose.position.y,
    z: pose.position.z,
    dx: pose.direction.x,
    dy: pose.direction.y,
    dz: pose.direction.z,
  });

  function eject(
    s: LiveShot,
    pose: FeelPose,
    deck: number,
    barrel: Vector3,
    k: number,
    heat: number,
  ) {
    const e = s.feel.eject;
    const { position: at, direction: out } = pose;
    emit({
      characterId: s.shooterId,
      profile: s.feel.id,
      kind: "eject",
      vent: e.kind === "vent",
      x: at.x,
      y: -at.z,
    });
    if (e.kind === "vent") {
      const count = 1 + some(s.feel.family === "sniper-rifle" ? 4 : 1.2 * k);
      const pale = Color3.Lerp(s.color, Color3.White(), 0.45);
      for (let i = 0; i < count; i++)
        add(
          Shape.Smoke,
          pale,
          {
            fade: Fade.Puff,
            hot: 0,
            x: at.x,
            y: at.y,
            z: at.z,
            vx: out.x * e.speedMps + spread(0.16),
            vy: out.y * e.speedMps + 0.25 + random() * 0.3,
            vz: out.z * e.speedMps + spread(0.16),
            drag: 3.4,
            size: e.sizeM[0] * (1 + random() * 0.5),
            grow: 3.2,
            life: e.lifeS * (0.8 + random() * 0.5),
            delay: i * 0.03,
            power: 0.36,
            roll: random() * 6.28,
          },
          true,
        );
      // The open vent shows the light inside for a moment.
      add(Shape.Glow, s.color, {
        fade: Fade.Linear,
        hot: 0.35,
        x: at.x,
        y: at.y,
        z: at.z,
        size: 0.09 + 0.09 * Math.min(1, heat),
        tall: 1,
        life: e.lifeS * 0.7,
        power: 0.55,
      });
      return;
    }
    if (e.kind === "none") return;
    const c = take(
      solids,
      reduced() ? FEEL_CAPS.reducedSolids : FEEL_CAPS.solids,
    );
    const speed = e.speedMps * (0.85 + random() * 0.3);
    c.chip = false;
    c.owner = s.shooterId;
    c.profile = s.feel.id;
    c.x = at.x;
    c.y = at.y;
    c.z = at.z;
    c.vx = out.x * speed - barrel.x * 0.35 + spread(0.18);
    c.vy = Math.max(0.6, out.y * speed) + 0.7 + random() * 0.5;
    c.vz = out.z * speed - barrel.z * 0.35 + spread(0.18);
    // Leaves lying along the barrel, then tumbles.
    const yaw = Math.atan2(-barrel.x, -barrel.z) / 2;
    c.qx = 0;
    c.qy = Math.sin(yaw);
    c.qz = 0;
    c.qw = Math.cos(yaw);
    c.wx = spread(9);
    c.wy = 14 + random() * 10;
    c.wz = spread(9);
    c.radius = e.sizeM[0] / 2;
    c.length = e.sizeM[1];
    const tone = 0.9 + random() * 0.2;
    c.r = BRASS[0] * tone;
    c.g = BRASS[1] * tone;
    c.b = BRASS[2] * tone;
    c.floor = deck;
    c.bounces = 0;
    c.rest = false;
    c.age = 0;
    c.life = e.lifeS;
  }

  function launch(s: LiveShot, anchor: Anchor, deck: number, dim: number) {
    const { flash: f, damage } = s.feel;
    const ballistic = damage === "ballistic";
    const shared = { anchor, bright: true, fade: Fade.Burst };
    const white = s.color;
    // Each burst differs. In a stream only some shots flare fully, so single shots stay visible.
    const size = f.sizeM * dim * (0.82 + random() * 0.4);
    if (f.shape === "star") {
      add(Shape.Star, white, {
        ...shared,
        hot: 1,
        ahead: size * 0.35,
        size,
        roll: random() * 6.28,
        life: f.lifeS,
        grow: 1.15,
      });
      add(Shape.Plume, white, {
        ...shared,
        hot: 1,
        size: f.plumeM * 0.27 * (0.85 + random() * 0.3),
        length: f.plumeM * dim * (0.7 + random() * 0.6),
        life: f.lifeS,
      });
      if (f.sideM)
        for (const side of [-1, 1]) {
          const l = f.sideM * dim * (0.75 + random() * 0.5);
          add(Shape.Plume, white, {
            ...shared,
            anchor: undefined,
            hot: 0.8,
            x: anchor.x - anchor.dx * 0.03,
            y: anchor.y,
            z: anchor.z - anchor.dz * 0.03,
            // Jets lean back from the muzzle.
            ax: (-anchor.dz * side - anchor.dx * 0.35) * l,
            ay: 0.12 * l,
            az: (anchor.dx * side - anchor.dz * 0.35) * l,
            size: l * 0.3,
            life: f.lifeS * 0.85,
          });
        }
    } else if (f.shape === "lens") {
      add(Shape.Flare, white, {
        ...shared,
        hot: 1,
        size: size * 2.9,
        life: f.lifeS,
        grow: 0.7,
        roll: spread(0.06),
      });
      if (s.feel.family === "sniper-rifle")
        for (let i = 0; i < 3; i++)
          add(Shape.FlatRing, white, {
            fade: Fade.Linear,
            ax: anchor.dx,
            ay: anchor.dy,
            az: anchor.dz,
            x: anchor.x + anchor.dx * (0.12 + i * 0.22),
            y: anchor.y + anchor.dy * (0.12 + i * 0.22),
            z: anchor.z + anchor.dz * (0.12 + i * 0.22),
            size: 0.05 + 0.02 * i,
            grow: 3.4 - i * 0.6,
            life: 0.2 + i * 0.05,
            delay: i * 0.018,
            power: 0.7,
          });
    } else {
      add(Shape.Plasma, white, {
        ...shared,
        hot: 0.8,
        ahead: size * 0.3,
        size: size * 0.62,
        grow: 1.6,
        life: f.lifeS,
      });
      add(Shape.FlatRing, white, {
        fade: Fade.Linear,
        anchor,
        ahead: 0.06,
        ax: anchor.dx,
        ay: anchor.dy,
        az: anchor.dz,
        size: size * 0.5,
        grow: 2.1,
        life: f.lifeS * 1.1,
        power: 0.5 * dim,
      });
      add(Shape.Plume, white, {
        ...shared,
        hot: 0.6,
        size: f.plumeM * 0.34,
        length: f.plumeM * dim,
        life: f.lifeS,
        power: 0.8,
      });
      for (let i = some(3 * dim); i > 0; i--)
        add(
          Shape.Mote,
          white,
          {
            hot: 0.35,
            x: anchor.x,
            y: anchor.y,
            z: anchor.z,
            vx: anchor.dx * (1 + random() * 2.4) + spread(0.9),
            vy: 0.3 + spread(0.8),
            vz: anchor.dz * (1 + random() * 2.4) + spread(0.9),
            drag: 5,
            gravity: -0.4,
            size: 0.032 + random() * 0.026,
            grow: 0.3,
            life: 0.25 + random() * 0.25,
            roll: random() * 3,
            spin: spread(6),
          },
          true,
        );
    }
    add(Shape.Glow, white, {
      ...shared,
      hot: ballistic ? 0.25 : 0,
      size: f.sizeM * (ballistic ? 2.1 : 2.4) * dim,
      life: f.lifeS * 1.25,
      power: 0.55,
    });
    add(Shape.Pool, white, {
      x: anchor.x + anchor.dx * f.sizeM,
      y: deck + 0.02,
      z: anchor.z + anchor.dz * f.sizeM,
      ay: 1,
      size: f.pool.radiusM,
      life: f.lifeS * 1.6,
      fade: Fade.Quick,
      power: f.pool.power * dim,
      bright: true,
      pool: 1,
    });
    const { smoke } = s.feel;
    for (let i = some(smoke.wisps); i > 0; i--)
      add(
        Shape.Smoke,
        { r: 0.5, g: 0.5, b: 0.56 },
        {
          fade: Fade.Puff,
          hot: 0.5,
          x: anchor.x + anchor.dx * 0.06 * i,
          y: anchor.y,
          z: anchor.z + anchor.dz * 0.06 * i,
          vx: anchor.dx * (0.6 + random() * 0.9) + spread(0.15),
          vy: 0.22 + random() * 0.28,
          vz: anchor.dz * (0.6 + random() * 0.9) + spread(0.15),
          drag: 2.8,
          size: smoke.sizeM * (0.34 + random() * 0.2),
          grow: 2.9,
          life: smoke.lifeS * (0.75 + random() * 0.5),
          power: 0.3,
          roll: random() * 6.28,
          spin: spread(0.8),
        },
        true,
      );
  }

  /** Straight back along the shot, squared to the ship. Good for walls; a normal wins if given. */
  function surfaceNormal(round: Round, out: Vector3) {
    if (round.ray.normal) return out.copyFrom(round.ray.normal).normalize();
    const dx = round.to.x - round.from.x,
      dz = round.to.z - round.from.z;
    if (round.ray.surface === "body") {
      const l = Math.hypot(dx, dz) || 1;
      return out.set(-dx / l, 0, -dz / l);
    }
    return Math.abs(dx) > Math.abs(dz)
      ? out.set(-Math.sign(dx), 0, 0)
      : out.set(0, 0, -Math.sign(dz) || 1);
  }
  const n = new Vector3(),
    out = new Vector3();
  function strike(round: Round) {
    const { shot: s, ray, to: at, share } = round;
    if (!ray.struck) return;
    const f = s.feel.impact,
      { damage } = s.feel;
    const body = ray.surface === "body";
    if (round.speaks)
      emit({
        characterId: s.shooterId,
        profile: s.feel.id,
        kind: "impact",
        surface: body ? "body" : "metal",
        x: at.x,
        y: -at.z,
      });
    surfaceNormal(round, n);
    const deck = ray.deckY ?? 0;
    const size = f.sizeM * (0.55 + 0.45 * share);
    // Just off the surface.
    const x = at.x + n.x * 0.03,
      y = at.y + n.y * 0.03,
      z = at.z + n.z * 0.03;
    const burst = { x, y, z, bright: true, fade: Fade.Burst };
    add(Shape.Glow, s.color, {
      ...burst,
      hot: damage === "plasma" ? 0 : 0.8,
      size: size * 2,
      life: damage === "plasma" ? 0.2 : 0.12,
      power: 0.8,
    });
    if (damage === "ballistic")
      add(Shape.Star, s.color, {
        ...burst,
        hot: 1,
        size: size * 0.95,
        roll: random() * 6.28,
        life: 0.07,
      });
    else if (damage === "laser")
      add(Shape.Flare, s.color, {
        ...burst,
        hot: 1,
        size: size * 2.1,
        life: 0.1,
        roll: spread(0.1),
      });
    else {
      add(Shape.Plasma, s.color, {
        ...burst,
        hot: 0.6,
        size: size * 0.8,
        grow: 1.8,
        life: 0.16,
      });
      add(Shape.FlatRing, s.color, {
        x,
        y,
        z,
        ax: n.x,
        ay: n.y,
        az: n.z,
        size: size * 0.55,
        grow: 2.2,
        life: 0.13,
        power: 0.5 * share,
      });
    }
    // Reflect off the surface, spread wide.
    out.copyFrom(at).subtractInPlace(round.from).normalize();
    const d = 2 * Vector3.Dot(out, n);
    out.subtractInPlace(n.scale(d));
    const sparks = some(f.sparks * share * (body ? 0.6 : 1));
    for (let i = 0; i < sparks; i++) {
      const v = 2.4 + random() * 4.6;
      const mote = damage === "plasma";
      add(mote ? Shape.Mote : Shape.Spark, s.color, {
        hot: mote ? 0.35 : 1,
        x,
        y,
        z,
        vx: (n.x * 0.7 + out.x * 0.5 + spread(0.85)) * v * (mote ? 0.5 : 1),
        vy: (0.25 + random() * 0.8) * v * 0.62,
        vz: (n.z * 0.7 + out.z * 0.5 + spread(0.85)) * v * (mote ? 0.5 : 1),
        gravity: mote ? 5 : 11,
        drag: mote ? 2.2 : 1.6,
        floor: deck + 0.02,
        streak: mote ? 0 : 0.03,
        size: mote ? 0.03 + random() * 0.03 : 0.014,
        grow: mote ? 0.35 : 1,
        life: mote ? 0.4 + random() * 0.4 : 0.16 + random() * 0.24,
        roll: random() * 3,
        spin: mote ? spread(8) : 0,
        fade: Fade.Linear,
      });
    }
    if (!body)
      for (let i = some(f.chips * share); i > 0; i--) {
        const c = take(
          solids,
          reduced() ? FEEL_CAPS.reducedSolids : FEEL_CAPS.solids,
        );
        c.chip = true;
        c.owner = "";
        c.profile = "";
        c.x = x;
        c.y = y;
        c.z = z;
        c.vx = (n.x + spread(0.8)) * (1 + random() * 1.6);
        c.vy = 0.8 + random() * 1.8;
        c.vz = (n.z + spread(0.8)) * (1 + random() * 1.6);
        c.qx = c.qy = c.qz = 0;
        c.qw = 1;
        c.wx = spread(24);
        c.wy = spread(24);
        c.wz = spread(24);
        c.radius = 0.009 + random() * 0.011;
        c.length = c.radius * 2;
        const tone = 0.75 + random() * 0.4;
        c.r = GREY[0] * tone;
        c.g = GREY[1] * tone;
        c.b = GREY[2] * tone;
        c.floor = deck;
        c.bounces = 0;
        c.rest = false;
        c.age = 0;
        c.life = 0.8 + random() * 0.5;
      }
    const dusty = damage === "ballistic";
    for (let i = some(f.dust * share); i > 0; i--)
      add(
        Shape.Smoke,
        dusty
          ? { r: 0.55, g: 0.54, b: 0.57 }
          : Color3.Lerp(s.color, new Color3(0.42, 0.42, 0.5), 0.6),
        {
          fade: Fade.Puff,
          hot: dusty ? 0.25 : 0,
          x,
          y,
          z,
          vx: n.x * (0.5 + random() * 0.8) + spread(0.25),
          vy: 0.2 + random() * 0.45,
          vz: n.z * (0.5 + random() * 0.8) + spread(0.25),
          drag: 3,
          size: size * (0.3 + random() * 0.15),
          grow: 2.8,
          life: (dusty ? 0.55 : 0.8) * (0.8 + random() * 0.5),
          power: dusty ? 0.42 : 0.26,
          roll: random() * 6.28,
        },
        true,
      );
    if (!body) {
      const mark =
        f.mark === "dent"
          ? Shape.Dent
          : f.mark === "scorch"
            ? Shape.Scorch
            : Shape.Splash;
      add(mark, s.color, {
        fade: Fade.Mark,
        hot: 1,
        x: at.x + n.x * 0.014,
        y: at.y + n.y * 0.014,
        z: at.z + n.z * 0.014,
        ax: n.x,
        ay: n.y,
        az: n.z,
        roll: random() * 6.28,
        size: f.markM * (0.85 + random() * 0.35) * (0.6 + 0.4 * share),
        life: f.markS,
      });
      add(Shape.Pool, s.color, {
        fade: Fade.Quick,
        x: at.x + n.x * 0.02,
        y: at.y + n.y * 0.02,
        z: at.z + n.z * 0.02,
        ax: n.x,
        ay: n.y,
        az: n.z,
        size: f.pool.radiusM,
        life: damage === "ballistic" ? 0.12 : 0.24,
        power: f.pool.power * share,
        bright: true,
        pool: 2,
      });
    }
    // Light falls on the deck too, weaker the higher the hit.
    const height = Math.max(0, at.y - deck);
    if (height < 2)
      add(Shape.Pool, s.color, {
        fade: Fade.Quick,
        x: at.x + n.x * 0.25,
        y: deck + 0.02,
        z: at.z + n.z * 0.25,
        ay: 1,
        size: f.pool.radiusM * 1.15,
        life: damage === "ballistic" ? 0.12 : 0.24,
        power: f.pool.power * share * (1 - height * 0.32),
        bright: true,
        pool: 2,
      });
  }

  function drawRound(b: Round, gain: number) {
    const { p, shot: s } = b;
    const inv = b.length > 0 ? 1 / b.length : 0;
    const dx = (b.to.x - b.from.x) * inv,
      dy = (b.to.y - b.from.y) * inv,
      dz = (b.to.z - b.from.z) * inv;
    // The first drawn frame already stands clear of the barrel.
    const lead = Math.min(p.lengthM, b.length * 0.35);
    const u = b.flight > 0 ? Math.min(1, b.t / b.flight) : 1;
    const head = lead + (b.length - lead) * u;
    const tail = Math.max(0, head - p.lengthM);
    const { r, g, b: blue } = s.color;
    const x = b.from.x + dx * head,
      y = b.from.y + dy * head,
      z = b.from.z + dz * head;
    const seg = head - tail;
    const line = (
      shape: Shape,
      hot: number,
      width: number,
      length: number,
      power: number,
    ) =>
      batch.soft(
        shape,
        hot,
        x - dx * length,
        y - dy * length,
        z - dz * length,
        dx * length,
        dy * length,
        dz * length,
        0,
        r,
        g,
        blue,
        power,
        width,
        width,
        0,
        b.seed,
      );
    if (p.kind === "tracer") line(Shape.Tracer, 1, p.widthM, seg, 1);
    else if (p.kind === "bolt")
      line(Shape.Bolt, 1, p.widthM * 1.6, Math.max(0.05, seg), 1);
    else if (p.kind === "plasma") {
      line(Shape.Tracer, 0.25, p.widthM * 1.3, Math.max(0.05, seg) * 1.9, 0.8);
      const size =
        p.widthM *
        2.4 *
        (1 + p.wobble * 0.5 * Math.sin(clock * 47 + b.seed * 9));
      batch.soft(
        Shape.Plasma,
        1,
        x,
        y,
        z,
        0,
        0,
        0,
        b.seed * 6.28 + clock * 5,
        r,
        g,
        blue,
        1,
        size,
        size * (1 + p.wobble * 0.35 * Math.cos(clock * 39)),
        0,
        b.seed,
      );
      batch.soft(
        Shape.Glow,
        0,
        x,
        y,
        z,
        0,
        0,
        0,
        0,
        r,
        g,
        blue,
        0.5 * gain,
        p.widthM * 4.4,
        p.widthM * 4.4,
        0,
        b.seed,
      );
    }
    const pools = flashReduced(settings) ? 0.35 : 1;
    if (p.pool.power && b.share > 0.6 && poolAllowed[1])
      batch.soft(
        Shape.Pool,
        0,
        x,
        (b.ray.deckY ?? 0) + 0.021,
        z,
        0,
        1,
        0,
        0,
        r,
        g,
        blue,
        p.pool.power * gain * pools,
        p.pool.radiusM,
        p.pool.radiusM,
        0,
        b.seed,
      );
    // Motes shed behind the core.
    if (p.motesPerM && b.shown) {
      const due = Math.floor(head * p.motesPerM * (reduced() ? 0.3 : 1));
      for (; b.motes < due; b.motes++) {
        const at = b.motes / p.motesPerM;
        add(
          Shape.Mote,
          s.color,
          {
            hot: 0.3,
            x: b.from.x + dx * at + spread(p.widthM * 0.5),
            y: b.from.y + dy * at + spread(p.widthM * 0.5),
            z: b.from.z + dz * at + spread(p.widthM * 0.5),
            vx: dx * 1.4 + spread(0.35),
            vy: 0.1 + spread(0.35),
            vz: dz * 1.4 + spread(0.35),
            drag: 3,
            gravity: 0.5,
            size: 0.026 + random() * 0.028,
            grow: 0.25,
            life: p.lingerS * (0.6 + random() * 0.8),
            roll: random() * 3,
            spin: spread(7),
          },
          true,
        );
      }
    }
  }
  function arrive(b: Round) {
    const { p, shot: s } = b;
    // What hangs in the air behind a heavy round.
    if (p.kind !== "beam" && p.lingerS >= 0.4 && b.share > 0.6)
      add(
        Shape.Beam,
        s.color,
        {
          fade: Fade.Linear,
          hot: 0,
          x: b.from.x,
          y: b.from.y,
          z: b.from.z,
          ax: b.to.x - b.from.x,
          ay: b.to.y - b.from.y,
          az: b.to.z - b.from.z,
          size: p.widthM * 0.7,
          life: p.lingerS,
          power: 0.42,
        },
        true,
      );
    strike(b);
  }

  function stepSolid(c: Solid, dt: number) {
    c.age += dt;
    if (c.age >= c.life) {
      c.live = false;
      return;
    }
    if (c.rest) return;
    c.vy -= 9.8 * dt;
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.z += c.vz * dt;
    // Spin as a small rotation applied in world axes.
    const hx = c.wx * dt * 0.5,
      hy = c.wy * dt * 0.5,
      hz = c.wz * dt * 0.5;
    const { qx, qy, qz, qw } = c;
    let nx = qx + hx * qw + hy * qz - hz * qy,
      ny = qy + hy * qw + hz * qx - hx * qz,
      nz = qz + hz * qw + hx * qy - hy * qx,
      nw = qw - hx * qx - hy * qy - hz * qz;
    const l = Math.hypot(nx, ny, nz, nw) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    nw /= l;
    c.qx = nx;
    c.qy = ny;
    c.qz = nz;
    c.qw = nw;
    // Lowest point: how far the long axis dips, plus the radius.
    const dip = Math.abs(2 * (ny * nz - nw * nx)) * c.length * 0.5;
    const low = c.floor + dip + c.radius;
    if (c.y > low || c.vy > 0) return;
    c.y = low;
    if (!c.chip && !c.bounces)
      emit({
        characterId: c.owner,
        profile: c.profile,
        kind: "casing",
        x: c.x,
        y: -c.z,
      });
    c.bounces++;
    if (c.bounces >= 4 || c.vy > -0.45) {
      // Lie flat: keep the heading, drop the tilt.
      const heading =
        Math.atan2(2 * (nx * nz + nw * ny), 1 - 2 * (nx * nx + ny * ny)) / 2;
      c.qx = c.qz = 0;
      c.qy = Math.sin(heading);
      c.qw = Math.cos(heading);
      c.y = c.floor + c.radius;
      c.rest = true;
      return;
    }
    c.vy *= -0.42;
    c.vx *= 0.6;
    c.vz *= 0.6;
    c.wx = spread(13);
    c.wy *= 0.6;
    c.wz = spread(13);
  }

  function strength(q: Particle, t: number) {
    switch (q.fade) {
      case Fade.Linear:
        return 1 - t;
      case Fade.Quick:
        return (1 - t) ** 2;
      case Fade.Burst:
        return t < 0.4 ? 1 : ((1 - t) / 0.6) ** 2;
      case Fade.Puff:
        return Math.min(1, t / 0.12) * (1 - t) ** 1.4;
      case Fade.Mark:
        return t < 0.6 ? 1 : (1 - t) / 0.4;
    }
  }
  function stepParticle(q: Particle, dt: number) {
    if (q.delay > 0) {
      q.delay -= dt;
      return 0;
    }
    // A flash shorter than one slow frame is still seen once, at full strength.
    if (q.shown) q.age += dt;
    if (q.age >= q.life) {
      q.live = false;
      q.anchor = undefined;
      return 0;
    }
    if (q.anchor) {
      read(q.anchor);
      if (q.anchor.lost) {
        q.live = false;
        q.anchor = undefined;
        return 0;
      }
      const a = q.anchor;
      q.x = a.x + a.dx * q.ahead;
      q.y = a.y + a.dy * q.ahead;
      q.z = a.z + a.dz * q.ahead;
      if (q.length) {
        q.ax = a.dx * q.length;
        q.ay = a.dy * q.length;
        q.az = a.dz * q.length;
      }
    } else if (q.shown) {
      if (q.drag) {
        const keep = Math.exp(-q.drag * dt);
        q.vx *= keep;
        q.vy *= keep;
        q.vz *= keep;
      }
      q.vy -= q.gravity * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.z += q.vz * dt;
      if (q.y < q.floor) {
        q.y = q.floor;
        q.vy = Math.abs(q.vy) * 0.35;
        q.vx *= 0.6;
        q.vz *= 0.6;
      }
      q.roll += q.spin * dt;
    }
    q.shown = true;
    return q.power * strength(q, q.age / q.life);
  }
  function drawParticle(q: Particle, gain: number, pools: number) {
    if (!q.live || q.delay > 0) return;
    const t = q.age / q.life;
    let power = q.power * strength(q, t);
    if (q.bright) power *= gain;
    if (q.pool) {
      power *= pools;
      const at = poolAt[q.pool - 1];
      if (power > at.power) {
        at.on = true;
        at.x = q.x;
        at.y = q.y;
        at.z = q.z;
        at.radius = q.size;
        at.power = power;
      }
      if (!poolAllowed[q.pool]) return;
    }
    // Growth eases out: fast at first, then slow.
    const size = q.size * (1 + (q.grow - 1) * (1 - (1 - t) ** 2));
    let ax = q.ax,
      ay = q.ay,
      az = q.az,
      x = q.x,
      y = q.y,
      z = q.z;
    if (q.streak) {
      ax = q.vx * q.streak;
      ay = q.vy * q.streak;
      az = q.vz * q.streak;
      x -= ax;
      y -= ay;
      z -= az;
    }
    if (q.toPoint && q.anchor) {
      ax = q.ax - x;
      ay = q.ay - y;
      az = q.az - z;
    }
    batch.soft(
      q.shape,
      q.hot,
      x,
      y,
      z,
      ax,
      ay,
      az,
      q.roll,
      q.r,
      q.g,
      q.b,
      power,
      size,
      size * q.tall,
      t,
      q.seed,
    );
  }

  const stepRound = (b: Round, dt: number) => {
    if (b.anchor) {
      read(b.anchor);
      if (!b.anchor.lost) {
        b.from.set(b.anchor.x, b.anchor.y, b.anchor.z);
        b.length = Vector3.Distance(b.from, b.to);
      }
      // A round leaves the barrel on its first frame and then flies free.
      b.anchor = undefined;
    }
    if (b.shown) b.t += dt;
    return b.shown && b.t >= b.flight;
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    frame++;
    const dt =
      Math.min(scene.getEngine().getDeltaTime() / 1000, 0.1) *
      (options.timeScale ?? 1);
    clock += dt;
    for (const [id, who] of shooters) {
      who.heat = Math.max(0, who.heat - dt * 0.5);
      if (clock - who.last > 4) shooters.delete(id);
    }
    for (let i = pending.length - 1; i >= 0; i--)
      if (clock >= pending[i].at) pending.splice(i, 1)[0].run();
    // Rounds first: an arrival may add this frame's impact.
    for (let i = rounds.length - 1; i >= 0; i--)
      if (stepRound(rounds[i], dt)) {
        const [done] = rounds.splice(i, 1);
        arrive(done);
      }
    let bright = 0;
    for (const pool of [core, ambient])
      for (const q of pool)
        if (q.live) {
          const p = stepParticle(q, dt);
          if (q.bright && !q.pool) bright += p * q.size;
        }
    for (const c of solids) if (c.live) stepSolid(c, dt);
    exposure = Math.min(1, EXPOSURE_BUDGET / Math.max(bright, 0.001));
    const dimFlash = flashReduced(settings);
    const gain = Math.max(0.35, exposure) * (dimFlash ? 0.4 : 1);
    const pools = dimFlash ? 0.35 : 1;
    for (const at of poolAt) {
      at.on = false;
      at.power = 0;
    }
    // Marks under smoke under light.
    for (const q of core)
      if (q.shape >= Shape.Scorch && q.shape <= Shape.Splash)
        drawParticle(q, gain, pools);
    for (const q of ambient) drawParticle(q, gain, pools);
    for (const q of core)
      if (q.shape < Shape.Scorch || q.shape > Shape.Splash)
        drawParticle(q, gain, pools);
    for (const b of rounds) {
      drawRound(b, gain);
      b.shown = true;
    }
    for (const c of solids) {
      if (!c.live) continue;
      const fade = Math.min(1, (c.life - c.age) / 0.3);
      batch.solid(
        c.x,
        c.y - c.radius * (1 - fade),
        c.z,
        c.radius * fade,
        c.length * fade,
        c.qx,
        c.qy,
        c.qz,
        c.qw,
        c.r,
        c.g,
        c.b,
        c.chip,
      );
    }
    drawn = batch.flush(clock);
  });

  // The budget also switches a light off when it stops being offered. That is not a decision about
  // the next flash, so only answers to an offered light count.
  const offered = [false, false];
  const lights = [0, 1].map((i): ManagedLocalLight["apply"] => (d) => {
    if (offered[i]) poolAllowed[i + 1] = d.enabled;
  });

  function shot(input: FeelShot) {
    if (disposed || parent.isDisposed() || scene.isDisposed) return;
    const { feel, muzzle, rays } = input;
    const shooterId = input.shooterId ?? "";
    const s: LiveShot = {
      feel,
      color: Color3.FromHexString(input.color ?? feel.color),
      shooterId,
    };
    const who = shooters.get(shooterId) ?? { heat: 0, streak: 0, last: -9 };
    shooters.set(shooterId, who);
    who.streak = clock - who.last < 0.2 ? who.streak + 1 : 0;
    who.last = clock;
    who.heat = Math.min(1.2, who.heat + feel.heat.perShot);
    // Sustained fire settles to smaller flashes with a full one every third shot.
    const streaming = Math.min(1, who.streak / 5);
    const dim = who.streak % 3 === 0 ? 1 : 1 - 0.38 * streaming;
    const anchor = anchorAt(muzzle, muzzle.follow);
    const deck = rays[0]?.deckY ?? 0;
    const barrel = muzzle.direction.clone();
    let far: FeelRay | undefined,
      longest = -1,
      nearest = Infinity,
      speaker = -1;
    rays.forEach((ray, i) => {
      const l = Vector3.DistanceSquared(muzzle.position, ray.end);
      if (l > longest) {
        longest = l;
        far = ray;
      }
      if (ray.struck && l < nearest) {
        nearest = l;
        speaker = i;
      }
    });
    emit({
      characterId: shooterId,
      profile: feel.id,
      kind: "shot",
      x: muzzle.position.x,
      y: -muzzle.position.z,
      endX: far?.end.x,
      endY: far && -far.end.z,
    });
    launch(s, anchor, deck, dim);
    const share = 1 / Math.sqrt(Math.max(1, rays.length));
    rays.forEach((ray, i) => {
      const p = feel.projectile;
      const to = ray.end.clone();
      const from = muzzle.position.clone();
      const length = Vector3.Distance(from, to);
      const b: Round = {
        shot: s,
        p,
        anchor,
        from,
        to,
        // Copies: the caller's action rows stay untouched.
        ray: { ...ray, end: to, normal: ray.normal?.clone() },
        length,
        flight: p.kind === "beam" ? 0 : flightSeconds(p, length),
        t: 0,
        shown: false,
        motes: 0,
        seed: random(),
        share,
        speaks: i === speaker,
      };
      if (p.kind === "beam" || length < 0.05) {
        if (length >= 0.05) {
          add(Shape.Beam, s.color, {
            fade: Fade.Linear,
            hot: 1,
            anchor,
            toPoint: true,
            ax: to.x,
            ay: to.y,
            az: to.z,
            size: p.widthM * 1.9,
            life: p.lingerS,
          });
          if (p.motesPerM)
            for (
              let m = 0.6;
              m < length;
              m += 1 / (reduced() ? 1 : p.motesPerM)
            )
              add(
                Shape.Mote,
                s.color,
                {
                  hot: 0.5,
                  x: from.x + ((to.x - from.x) * m) / length,
                  y: from.y + ((to.y - from.y) * m) / length,
                  z: from.z + ((to.z - from.z) * m) / length,
                  vx: spread(0.2),
                  vy: 0.12 + random() * 0.3,
                  vz: spread(0.2),
                  size: 0.014 + random() * 0.012,
                  grow: 0.2,
                  life: 0.35 + random() * 0.5,
                  delay: 0.06,
                  roll: random() * 3,
                },
                true,
              );
          // Its light lies along the deck under the line.
          for (let k = 1; k <= 3; k++)
            add(Shape.Pool, s.color, {
              x: from.x + ((to.x - from.x) * k) / 4,
              y: deck + 0.02,
              z: from.z + ((to.z - from.z) * k) / 4,
              ay: 1,
              size: p.pool.radiusM * 1.3,
              life: p.lingerS,
              fade: Fade.Quick,
              power: p.pool.power * 0.7,
              pool: 1,
            });
        }
        strike(b);
        return;
      }
      rounds.push(b);
      // Oldest arrives early rather than being lost: its hit is already real.
      while (rounds.length > FEEL_CAPS.rounds) arrive(rounds.shift()!);
    });
    const { eject: e } = feel;
    if (e.kind !== "none") {
      const heat = who.heat;
      const run = () => {
        // The weapon may have been put away since.
        const pose = input.eject
          ? input.eject()
          : {
              position: muzzle.position.subtract(barrel.scale(0.35)),
              direction: new Vector3(-barrel.z, 0.5, barrel.x),
            };
        if (pose) eject(s, pose, deck, barrel, dim, heat);
      };
      if (e.delayS > 0) {
        pending.push({ at: clock + e.delayS, run });
        if (pending.length > FEEL_CAPS.rounds) pending.shift();
      } else run();
    }
    if (feel.damage !== "ballistic") {
      const keys = feel.light.shot;
      emit({
        characterId: shooterId,
        profile: feel.id,
        kind: "charge",
        phase: "refill",
        durationMs: Math.round((keys[keys.length - 1]?.[0] ?? 0) * 1000),
        x: muzzle.position.x,
        y: -muzzle.position.z,
      });
    }
    // Hot barrel: shimmer climbs off it.
    if (who.heat > feel.heat.showAt)
      for (let i = some(1); i > 0; i--)
        add(
          Shape.Wisp,
          feel.damage === "ballistic" ? new Color3(1, 0.85, 0.7) : s.color,
          {
            fade: Fade.Puff,
            x: anchor.x - anchor.dx * random() * 0.22,
            y: anchor.y + 0.02,
            z: anchor.z - anchor.dz * random() * 0.22,
            ay: 0.3 + random() * 0.2,
            vy: 0.35,
            size: 0.045,
            life: 0.6 + random() * 0.4,
            power: 0.2 * Math.min(1, who.heat),
          },
          true,
        );
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.onBeforeRenderObservable.remove(observer);
    scene.onDisposeObservable.remove(sceneGone);
    parent.onDisposeObservable.remove(parentGone);
    rounds.length = pending.length = 0;
    shooters.clear();
    listeners.clear();
    batch.dispose();
  }
  const sceneGone = scene.onDisposeObservable.add(dispose);
  const parentGone = parent.onDisposeObservable.add(dispose);

  return {
    shot,
    /** Accepted reload: sends its moments at the clip's own times. `at` is read when each happens. */
    reload(feel: WeaponFeel, shooterId: string, at: () => Vector3 | undefined) {
      if (disposed) return;
      const steps = [
        ["out", feel.reload.outS],
        ["in", feel.reload.inS],
        ["ready", feel.reload.readyS],
      ] as const;
      for (const [step, seconds] of steps)
        pending.push({
          at: clock + seconds,
          run: () => {
            const p = at();
            if (p)
              emit({
                characterId: shooterId,
                profile: feel.id,
                kind: "reload",
                step,
                x: p.x,
                y: -p.z,
              });
          },
        });
    },
    /** Send a moment this player does not see itself (reload, equip). */
    emit,
    /** Listen for weapon moments. Returns the way to stop. */
    onEvent(listener: WeaponEventListener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Light lying on surfaces, for the shared local-light budget. No scene light is created. */
    getLocalLightSources(allowed = true): ManagedLocalLight[] {
      if (disposed) return [];
      const world = parent.computeWorldMatrix();
      return poolAt.flatMap((at, i) =>
        (offered[i] = at.on)
          ? [
              {
                id: `weapon-feel:${parent.uniqueId}:${i ? "impact" : "muzzle"}`,
                position: Vector3.TransformCoordinates(
                  new Vector3(at.x, at.y, at.z),
                  world,
                ),
                range: Math.max(0.1, at.radius),
                eligible: allowed && parent.isEnabled(),
                requiresShadow: false,
                shadowEligible: false,
                apply: lights[i],
              },
            ]
          : [],
      );
    },
    meshes: batch.meshes,
    /** For review and tests. */
    stats() {
      const alive = (pool: { live: boolean }[]) =>
        pool.reduce((sum, q) => sum + (q.live ? 1 : 0), 0);
      return {
        core: alive(core),
        ambient: alive(ambient),
        solids: alive(solids),
        rounds: rounds.length,
        exposure,
        drawn,
      };
    },
    dispose,
  };
}
export type FeelPlayer = ReturnType<typeof createFeelPlayer>;
