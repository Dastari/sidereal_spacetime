import { qualityOf } from "../quality-presets";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import {
  flightSeconds,
  SURFACE_FEEL,
  type EjectFeel,
  type HitMaterial,
  type ImpactFeel,
  type ProjectileFeel,
  type SwingFeel,
  type WeaponDamage,
  type WeaponFeel,
} from "@sidereal/content/weapon-feel";
import { weaponSound } from "@sidereal/content/weapon-sound";
import type { ManagedLocalLight } from "../local-light-budget";
import type { WallQuery } from "../hit-surface";
import type { WeaponEvent, WeaponEventListener } from "../weapon-events";
import { createFeelBatch, Part, Shape, type FeelBatch } from "./batch";
import { createCloseEffects, type CloseShot } from "./close-effects";
import { createDroneEffects, type DroneBreak } from "./drone-effects";
import { createRandom } from "./impulse";
import { flashReduced, weaponFeelSettings } from "./settings";

/** Everything below is fixed at start-up. More fire never means more memory or draw calls. */
export const FEEL_CAPS = {
  /** Flashes, beams, impacts and marks. */
  core: 320,
  /** Smoke, motes, shimmer. These give way first. */
  ambient: 256,
  solids: 128,
  rounds: 64,
  /** Pieces of swing trails in one frame. */
  ribbon: 192,
  /** Particles alive with the reduced setting. */
  reducedCore: 160,
  reducedAmbient: 40,
  reducedSolids: 16,
} as const;
/** Heat a barrel loses each second. */
const COOLING = 0.5;
/** This long after a shot its shooter has stopped firing. */
const STOPPED_S = 0.35;
/** Heat let out of a gun that has one of these vents. */
const HEAT_PUFF = { sizeM: [0.055, 0.055], speedMps: 1.7, lifeS: 0.5 } as const;
/** Moments waiting to be shown. */
const PENDING_CAP = 192;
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
  /** What the ray stopped at, when known. Plain hull otherwise. */
  surface?: HitMaterial;
  /** Outward normal of the struck surface. Guessed from the shot when absent. */
  normal?: Vector3;
}
export interface FeelShot {
  feel: WeaponFeel;
  shooterId?: string;
  /** Inventory definition, passed on to listeners. */
  weaponId?: string;
  muzzle: FeelPose & { follow?: () => FeelPose | undefined };
  /** Casing or vent exit. Falls back to a point beside the grip. */
  eject?: () => FeelPose | undefined;
  /** Heat vent of the weapon that fired. Without it nothing vents. */
  vent?: () => FeelPose | undefined;
  rays: readonly FeelRay[];
}

export const enum Fade {
  Linear,
  Quick,
  /** Full, then gone. */
  Burst,
  /** Swells, then thins. */
  Puff,
  /** Holds, then fades at the end. */
  Mark,
}
export interface Anchor {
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
export interface Particle {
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
  /** Turned down with the scene's exposure. */
  bright: boolean;
  /** Counts toward that exposure. */
  counted: boolean;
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
  weaponId?: string;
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
  /** Level distance left to the next wall, metres. */
  room: number;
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
  /** Metal or plastic of its spent case. */
  case: Color3;
  shooterId: string;
  weaponId?: string;
}
interface Shooter {
  heat: number;
  streak: number;
  last: number;
  /** Heat lost each second. */
  cooling: number;
  /** A hot weapon waiting for its shooter to stop. */
  vent?: { at: number; run: () => void };
  /** It has vented; not again until it has cooled down to this. */
  vented?: number;
}

/** How a hit burns: as its round does, or as an arc. */
export type HitLook = WeaponDamage | "shock";
/** One accepted end point, ready to be shown. */
export interface HitInput {
  /** Profile id, for listeners. */
  id: string;
  look: HitLook;
  impact: ImpactFeel;
  color: Color3;
  shooterId: string;
  weaponId?: string;
  from: Vector3;
  at: Vector3;
  ray: FeelRay;
  /** Share of the shot carried by this ray (pellets split it). */
  share: number;
  /** Sends the event for the shot. */
  speaks: boolean;
}
/** What the player lends to effects that are not rounds. Same pools, same caps. */
export interface EffectKit {
  add(
    shape: Shape,
    color: { r: number; g: number; b: number },
    init: Partial<Particle>,
    hanging?: boolean,
  ): void;
  some(n: number): number;
  spread(k?: number): number;
  random(): number;
  emit(event: WeaponEvent): void;
  hit(input: HitInput): void;
  later(seconds: number, run: () => void): void;
  /** One piece of a curve, in this frame only. */
  ribbon(...piece: Parameters<FeelBatch["ribbon"]>): void;
  /** Runs every frame until it returns false. */
  each(step: (dt: number) => boolean): void;
  anchor(pose: FeelPose, follow?: () => FeelPose | undefined): Anchor;
  pieces(
    count: number,
    x: number,
    y: number,
    z: number,
    away: Vector3,
    color: { r: number; g: number; b: number },
    deck: number,
    speed?: number,
    /** 1 is a crumb of a centimetre or two; bigger parts also lie longer. */
    size?: number,
  ): void;
  /** Fewer, steadier flashes were asked for. */
  calm(): boolean;
  /** Fewer pieces were asked for. */
  reduced(): boolean;
  /** How much larger small pieces are drawn there, by the distance of the camera: 1 to 2.2. */
  seen(at: { x: number; y: number; z: number }): number;
}

const BRASS = new Color3(0.86, 0.6, 0.24);
const STEAM = new Color3(0.72, 0.73, 0.78);
const luma = (c: Color3) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** Chip and dust colours, ready to draw. */
const SURFACE_COLOR = Object.fromEntries(
  Object.entries(SURFACE_FEEL).map(([id, f]) => [
    id,
    {
      chips: Color3.FromHexString(f.chips.color),
      dust: Color3.FromHexString(f.dust.color),
    },
  ]),
) as Record<HitMaterial, { chips: Color3; dust: Color3 }>;

export interface FeelPlayerOptions {
  /** Presentation time scale (slow motion in review). */
  timeScale?: number;
  onEvent?: WeaponEventListener;
  /** Level distance to the next wall, so that cases and broken parts stay on their side of it. */
  wall?: WallQuery;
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
    soft:
      FEEL_CAPS.core +
      FEEL_CAPS.ambient +
      FEEL_CAPS.rounds * 4 +
      FEEL_CAPS.ribbon,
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
    counted: true,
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
    room: Infinity,
    bounces: 0,
    rest: false,
    age: 0,
    life: 0,
  }));
  const rounds: Round[] = [];
  const pending: { at: number; run: () => void }[] = [];
  const steps: ((dt: number) => boolean)[] = [];
  const ribbons: Parameters<FeelBatch["ribbon"]>[] = [];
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
  const reduced = () =>
    !qualityOf(scene).particles || settings.quality === "reduced";
  function add(
    shape: Shape,
    color: { r: number; g: number; b: number },
    init: Partial<Particle>,
    hanging = false,
  ): Particle | undefined {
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
    return slot;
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

  /** Heat let out of the weapon: a few breaths, and the light inside for a moment. */
  function puff(
    { position: at, direction: out }: FeelPose,
    e: Pick<EjectFeel, "sizeM" | "speedMps" | "lifeS">,
    count: number,
    heat: number,
    color: Color3,
    breath = Color3.Lerp(color, Color3.White(), 0.45),
  ) {
    for (let i = 0; i < count; i++)
      add(
        Shape.Smoke,
        breath,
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
    add(Shape.Glow, color, {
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
  }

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
      weaponId: s.weaponId,
      kind: "eject",
      vent: e.kind === "vent",
      x: at.x,
      y: -at.z,
    });
    if (e.kind === "vent") {
      const count = 1 + some(s.feel.family === "sniper-rifle" ? 4 : 1.2 * k);
      puff(pose, e, count, heat, s.color);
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
    c.weaponId = s.weaponId;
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
    const { case: metal } = s;
    c.r = metal.r * tone;
    c.g = metal.g * tone;
    c.b = metal.b * tone;
    c.floor = deck;
    c.room = roomFor(c);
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
    const accent = f.accent ? Color3.FromHexString(f.accent) : undefined;
    // A lighter colour may not make a brighter flash.
    const level = accent ? Math.min(1, luma(white) / luma(accent)) : 1;
    /** Part of the flash itself: whole, or its outer part in the second colour. */
    const light = (shape: Shape, init: Partial<Particle>) => {
      if (!accent) return void add(shape, white, init);
      const middle = add(shape + Part.Middle, white, init);
      const outer = add(shape + Part.Outer, accent, {
        ...init,
        power: (init.power ?? 1) * level,
        // The middle already counts for the whole shape.
        counted: false,
      });
      if (middle && outer) outer.seed = middle.seed;
    };
    const spark = (i: number, init: Partial<Particle>) =>
      accent && i % 2 === 0
        ? add(Shape.Spark, accent, { ...init, power: level })
        : add(Shape.Spark, white, init);
    const jet = (length: number, width: number, hot: number, power = 1) =>
      add(Shape.Plume, white, {
        ...shared,
        hot,
        size: width,
        length,
        life: f.lifeS,
        power,
      });
    /** Gas or charge leaving to both sides, `back` metres behind the muzzle. */
    const sideways = (metres: number, back: number, lean: number) => {
      for (const side of [-1, 1]) {
        const l = metres * dim * (0.75 + random() * 0.5);
        add(Shape.Plume, white, {
          ...shared,
          anchor: undefined,
          hot: 0.8,
          x: anchor.x - anchor.dx * back,
          y: anchor.y,
          z: anchor.z - anchor.dz * back,
          ax: (-anchor.dz * side - anchor.dx * lean) * l,
          ay: 0.12 * l,
          az: (anchor.dx * side - anchor.dz * lean) * l,
          size: l * 0.16,
          life: f.lifeS * 0.8,
        });
      }
    };
    // Brake jets lean back from the muzzle.
    if (f.sideM) sideways(f.sideM, 0.03, 0.35);
    if (f.gap) sideways(f.gap.lengthM, f.gap.backM, 0);
    if (f.shape === "glow") {
      // A silencer: the glow below is all there is.
    } else if (f.shape === "burst") {
      light(Shape.Flame, {
        ...shared,
        hot: 1,
        ahead: size * 0.25,
        size,
        roll: random() * 6.28,
        life: f.lifeS,
        grow: 1.2,
      });
      jet(f.plumeM * dim * (0.7 + random() * 0.6), f.plumeM * 0.15, 1);
      // Burning grains out of the barrel.
      for (let i = some(f.sparks * dim); i > 0; i--) {
        const v = 5 + random() * 8;
        spark(i, {
          hot: 1,
          x: anchor.x,
          y: anchor.y,
          z: anchor.z,
          vx: anchor.dx * v + spread(1.3),
          vy: anchor.dy * v + spread(1),
          vz: anchor.dz * v + spread(1.3),
          drag: 5,
          gravity: 6,
          streak: 0.016,
          size: 0.008,
          life: 0.05 + random() * 0.09,
          fade: Fade.Linear,
        });
      }
    } else if (f.shape === "lens")
      light(Shape.Flare, {
        ...shared,
        hot: 1,
        size: size * 2.2,
        life: f.lifeS,
        grow: 0.6,
      });
    else {
      // The coils dump forward: a hard discharge and embers, no ball.
      light(Shape.Flame, {
        ...shared,
        hot: 0.9,
        ahead: size * 0.2,
        size: size * 0.8,
        roll: random() * 6.28,
        life: f.lifeS,
        grow: 1.15,
      });
      jet(f.plumeM * dim * (0.85 + random() * 0.4), f.plumeM * 0.17, 0.9);
      for (let i = some(f.sparks * dim); i > 0; i--)
        spark(i, {
          hot: 0.7,
          x: anchor.x,
          y: anchor.y,
          z: anchor.z,
          vx: anchor.dx * (3 + random() * 6) + spread(1.4),
          vy: spread(1.4),
          vz: anchor.dz * (3 + random() * 6) + spread(1.4),
          drag: 5,
          gravity: 5,
          streak: 0.018,
          size: 0.01,
          life: 0.08 + random() * 0.12,
          fade: Fade.Linear,
        });
    }
    light(Shape.Glow, {
      ...shared,
      hot: ballistic ? 0.25 : 0,
      size: f.sizeM * (ballistic ? 2.1 : 2.4) * dim,
      life: f.lifeS * 1.25,
      power: f.shape === "glow" ? 0.35 : 0.55,
    });
    if (f.pool.power)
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

  const onPerson = (surface?: HitMaterial) =>
    surface === "body" || surface === "armor";
  /** Straight back along the shot, squared to the ship. Good for walls; a normal wins if given. */
  function surfaceNormal({ ray, from, at }: HitInput, out: Vector3) {
    if (ray.normal) return out.copyFrom(ray.normal).normalize();
    const dx = at.x - from.x,
      dz = at.z - from.z;
    if (onPerson(ray.surface)) {
      const l = Math.hypot(dx, dz) || 1;
      return out.set(-dx / l, 0, -dz / l);
    }
    return Math.abs(dx) > Math.abs(dz)
      ? out.set(-Math.sign(dx), 0, 0)
      : out.set(0, 0, -Math.sign(dz) || 1);
  }
  /** How far a piece can fly. It flies straight over the deck, so asking once is enough. */
  const roomFor = ({ x, z, vx, vz }: Solid) => {
    const v = Math.hypot(vx, vz);
    return v > 0.01 && options.wall
      ? options.wall([x, -z], [vx / v, -vz / v], 8)
      : Infinity;
  };
  /** Solid scrap knocked off along `away`. */
  function pieces(
    count: number,
    x: number,
    y: number,
    z: number,
    away: Vector3,
    color: { r: number; g: number; b: number },
    deck: number,
    speed = 1,
    big = 1,
  ) {
    if (!qualityOf(scene).scrap) return;
    for (let i = count; i > 0; i--) {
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
      c.vx = (away.x + spread(0.8)) * (1 + random() * 1.6) * speed;
      c.vy = 0.8 + away.y + random() * 1.8;
      c.vz = (away.z + spread(0.8)) * (1 + random() * 1.6) * speed;
      c.qx = c.qy = c.qz = 0;
      c.qw = 1;
      const turns = 24 / Math.sqrt(big);
      c.wx = spread(turns);
      c.wy = spread(turns);
      c.wz = spread(turns);
      c.radius = (0.006 + random() * 0.011) * big;
      c.length = c.radius * (1.6 + random() * 2);
      const shade = 0.75 + random() * 0.4;
      c.r = color.r * shade;
      c.g = color.g * shade;
      c.b = color.b * shade;
      c.floor = deck;
      c.room = roomFor(c);
      c.bounces = 0;
      c.rest = false;
      c.age = 0;
      c.life = (0.8 + random() * 0.5) * Math.min(3, big);
    }
  }
  const n = new Vector3(),
    out = new Vector3();
  /** Splinters, sparks and marks are larger the more of the room the picture shows: from the usual height
   * a pistol's hit is otherwise two or three points. 1 close by, 2.2 at the most. */
  function seenFrom(at: { x: number; y: number; z: number }) {
    const camera = scene.activeCamera;
    if (!camera) return 1;
    const eye = camera.globalPosition,
      away = Math.hypot(eye.x - at.x, eye.y - at.y, eye.z - at.z),
      shownM = 2 * away * Math.tan(camera.fov / 2);
    return Math.min(2.2, Math.max(1, shownM / 12));
  }
  function strike(hit: HitInput) {
    const { ray, at, share, look, impact: f, color } = hit;
    if (!ray.struck) return;
    const material = ray.surface ?? "hull";
    const on = SURFACE_FEEL[material],
      tone = SURFACE_COLOR[material];
    if (hit.speaks)
      emit({
        characterId: hit.shooterId,
        profile: hit.id,
        weaponId: hit.weaponId,
        kind: "impact",
        surface: on.sound,
        material: ray.surface,
        x: at.x,
        y: -at.z,
      });
    surfaceNormal(hit, n);
    const flat = n.y > 0.7;
    const deck = ray.deckY ?? 0;
    const size = f.sizeM * (0.55 + 0.45 * share) * on.flash,
      far = seenFrom(at);
    // Just off the surface.
    const x = at.x + n.x * 0.03,
      y = at.y + n.y * 0.03,
      z = at.z + n.z * 0.03;
    const burst = { x, y, z, bright: true, fade: Fade.Burst };
    // Low light on the deck would be cut by it in a straight line, so it is smaller and stands higher.
    const halo = size * (look === "ballistic" ? 1.7 : 2.2) * (flat ? 0.6 : 1);
    add(Shape.Glow, color, {
      ...burst,
      y: flat ? y + halo * 0.5 : y,
      hot: look === "laser" && !flat ? 0.8 : 0,
      size: halo,
      life: look === "plasma" ? 0.2 : 0.12,
      // A heavy round's light spreads wider, not whiter: the ragged burst in it must show.
      power: look === "ballistic" ? 0.8 * Math.min(1, 0.2 / size) ** 2 : 0.8,
    });
    if (look === "shock")
      for (let i = 0; i < 4; i++) {
        // It runs along the face looking for a way in.
        const a = random() * 6.28,
          l = size * (0.7 + random() * 0.9);
        const side = Math.cos(a) * l,
          up = Math.sin(a) * l;
        add(Shape.Arc, color, {
          fade: Fade.Burst,
          hot: flashReduced(settings) ? 0 : 1,
          x,
          y,
          z,
          ax: flat ? side : -n.z * side + n.x * 0.05,
          ay: flat ? 0.05 : up,
          az: flat ? up : n.x * side + n.z * 0.05,
          size: 0.075,
          life: 0.07 + random() * 0.06,
          delay: i * 0.035,
          bright: true,
        });
      }
    else if (look === "laser")
      add(Shape.Flare, color, {
        ...burst,
        hot: 1,
        size: size * 1.7,
        life: 0.09,
      });
    else
      add(Shape.Flame, color, {
        ...burst,
        hot: 1,
        size: size * (look === "plasma" ? 1 : 1.15) * Math.sqrt(far),
        roll: random() * 6.28,
        // Nothing stays on a person that shows where they were hit, so it is seen a moment longer.
        life: look === "plasma" ? 0.11 : onPerson(ray.surface) ? 0.1 : 0.05,
      });
    // Off the face, and on past it: a grazing round throws its sparks along the wall.
    out.copyFrom(at).subtractInPlace(hit.from).normalize();
    out.subtractInPlace(n.scale(2 * Vector3.Dot(out, n)));
    const straight = 0.95 - 0.5 * on.glance,
      along = 0.25 + 0.85 * on.glance;
    const sparks = some(f.sparks * share * on.sparks);
    for (let i = 0; i < sparks; i++) {
      const v = 2.6 + random() * 6;
      // Plasma throws heavier molten drops that arc and live longer.
      const drop = look === "plasma";
      const heavy = v * (drop ? 0.6 : 1);
      add(Shape.Spark, color, {
        hot: drop ? 0.7 : 1,
        x,
        y,
        z,
        vx: (n.x * straight + out.x * along + spread(0.7)) * heavy,
        vy:
          (0.1 + random() * 0.8 + n.y * 0.4 + Math.max(0, out.y) * along) *
          v *
          0.55,
        vz: (n.z * straight + out.z * along + spread(0.7)) * heavy,
        gravity: 12,
        drag: 1.8,
        floor: deck + 0.02,
        streak: drop ? 0.04 : 0.03,
        size: (drop ? 0.023 : 0.014) * far,
        life: (drop ? 0.28 : 0.15) + random() * 0.28,
        fade: Fade.Linear,
      });
    }
    const knocked = f.chips * on.chips.share + (f.chips ? on.chips.add : 0);
    // Mostly splinters and a few plates, large enough to be seen from above.
    for (const [part, pace, big] of [
      [1, 1.1, 1.7],
      [0.45, 0.8, 3.7],
    ] as const)
      pieces(
        some(knocked * share * part),
        ...([x, y, z, n, tone.chips, deck, pace, big * far] as const),
      );
    const dusty = look === "ballistic";
    // Energy burns: its own colour runs through what comes off.
    const haze = dusty ? tone.dust : Color3.Lerp(tone.dust, color, 0.35);
    for (
      let i = some((f.dust * on.dust.share + on.dust.add) * share);
      i > 0;
      i--
    )
      add(
        Shape.Smoke,
        haze,
        {
          fade: Fade.Puff,
          hot: dusty ? 0.25 : 0,
          x,
          y,
          z,
          vx: n.x * (0.5 + random() * 0.8) + spread(0.25),
          vy: 0.2 + n.y * 0.3 + random() * 0.45,
          vz: n.z * (0.5 + random() * 0.8) + spread(0.25),
          drag: 3,
          size: f.sizeM * (0.55 + 0.45 * share) * (0.3 + random() * 0.15) * far,
          grow: 2.8,
          life: on.dust.lifeS * (dusty ? 1 : 1.3) * (0.8 + random() * 0.5),
          power: dusty ? 0.42 : 0.26,
          roll: random() * 6.28,
        },
        true,
      );
    if (on.mark !== "none") {
      const mark =
        f.mark === "scorch"
          ? Shape.Scorch
          : f.mark === "splash"
            ? Shape.Splash
            : on.mark === "crack"
              ? Shape.Crack
              : Shape.Dent;
      add(mark, color, {
        fade: Fade.Mark,
        hot: 1,
        x: at.x + n.x * 0.014,
        y: at.y + n.y * 0.014,
        z: at.z + n.z * 0.014,
        ax: n.x,
        ay: n.y,
        az: n.z,
        // Molten metal runs down, whatever the shot.
        roll: mark === Shape.Splash && !flat ? spread(0.2) : random() * 6.28,
        size:
          f.markM *
          (mark === Shape.Crack ? 4.2 : 1.35) *
          on.markScale *
          (0.85 + random() * 0.35) *
          (0.6 + 0.4 * share) *
          (mark === Shape.Crack ? 1 : far),
        life: f.markS,
      });
    }
    // A moving target carries no light on a face that has already gone.
    if (on.mark !== "none" || material === "machine")
      add(Shape.Pool, color, {
        fade: Fade.Quick,
        x: at.x + n.x * 0.02,
        y: at.y + n.y * 0.02,
        z: at.z + n.z * 0.02,
        ax: n.x,
        ay: n.y,
        az: n.z,
        // Things that stand in the room are small: light past their edge would hang in the air.
        size: Math.min(
          f.pool.radiusM * on.flash,
          material === "crate" || material === "machine" ? 0.4 : Infinity,
        ),
        life: look === "ballistic" ? 0.12 : 0.24,
        power: f.pool.power * share * on.flash,
        bright: true,
        pool: 2,
      });
    // Light falls on the deck too, weaker the higher the hit.
    const height = Math.max(0, at.y - deck);
    if (height < 2 && !flat)
      add(Shape.Pool, color, {
        fade: Fade.Quick,
        x: at.x + n.x * 0.25,
        y: deck + 0.02,
        z: at.z + n.z * 0.25,
        ay: 1,
        size: f.pool.radiusM * 1.15,
        life: look === "ballistic" ? 0.12 : 0.24,
        power: f.pool.power * share * on.flash * (1 - height * 0.32),
        bright: true,
        pool: 2,
      });
  }

  const land = (b: Round) =>
    strike({
      id: b.shot.feel.id,
      look: b.shot.feel.damage,
      impact: b.shot.feel.impact,
      color: b.shot.color,
      shooterId: b.shot.shooterId,
      weaponId: b.shot.weaponId,
      from: b.from,
      at: b.to,
      ray: b.ray,
      share: b.share,
      speaks: b.speaks,
    });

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
      line(Shape.Slug, 1, p.widthM, Math.max(0.05, seg), 1);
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
        0.4 * gain,
        p.widthM * 3.4,
        p.widthM * 3.4,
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
    land(b);
  }

  function stepSolid(c: Solid, dt: number) {
    c.age += dt;
    if (c.age >= c.life) {
      c.live = false;
      return;
    }
    if (c.rest) return;
    c.vy -= 9.8 * dt;
    c.y += c.vy * dt;
    const go = Math.hypot(c.vx, c.vz) * dt,
      part = go > c.room ? c.room / go : 1;
    c.x += c.vx * dt * part;
    c.z += c.vz * dt * part;
    c.room -= go;
    if (part < 1) {
      // Off the wall with little left, and down.
      c.vx *= -0.2;
      c.vz *= -0.2;
      c.room = Infinity;
    }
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
        weaponId: c.weaponId,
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
      c.y = c.floor + c.radius * (c.chip ? 0.34 : 1);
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
      // It is drawn in the frame its wait ends, so it needs its place in that frame.
      if (q.delay > 0) return 0;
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
      who.heat = Math.max(0, who.heat - dt * who.cooling);
      if (who.vented !== undefined && who.heat <= who.vented)
        who.vented = undefined;
      if (who.vent && clock >= who.vent.at) {
        const { run } = who.vent;
        who.vent = undefined;
        run();
      }
      if (clock - who.last > 4) shooters.delete(id);
    }
    for (let i = pending.length - 1; i >= 0; i--)
      if (clock >= pending[i].at) pending.splice(i, 1)[0].run();
    for (let i = steps.length - 1; i >= 0; i--)
      if (!steps[i](dt)) steps.splice(i, 1);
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
          if (q.bright && q.counted && !q.pool) bright += p * q.size;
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
      if (q.shape >= Shape.Scorch && q.shape <= Shape.Crack)
        drawParticle(q, gain, pools);
    for (const q of ambient) drawParticle(q, gain, pools);
    for (const q of core)
      if (q.shape < Shape.Scorch || q.shape > Shape.Crack)
        drawParticle(q, gain, pools);
    for (const b of rounds) {
      drawRound(b, gain);
      b.shown = true;
    }
    for (const piece of ribbons) batch.ribbon(...piece);
    ribbons.length = 0;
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
    const { feel, muzzle, rays, weaponId } = input;
    const shooterId = input.shooterId ?? "";
    const s: LiveShot = {
      feel,
      color: Color3.FromHexString(feel.color),
      case: feel.eject.color ? Color3.FromHexString(feel.eject.color) : BRASS,
      shooterId,
      weaponId,
    };
    const who: Shooter = shooters.get(shooterId) ?? {
      heat: 0,
      streak: 0,
      last: -9,
      cooling: COOLING,
    };
    const pause = clock - who.last;
    shooters.set(shooterId, who);
    who.streak = clock - who.last < 0.2 ? who.streak + 1 : 0;
    who.last = clock;
    who.heat = Math.min(1.2, who.heat + feel.heat.perShot);
    const { vent, showAt, coolS } = feel.heat;
    // Heat that is let out follows the gun's own numbers; elsewhere it only adds shimmer.
    who.cooling = vent ? 1 / coolS : COOLING;
    const exit = input.vent;
    // Every shot puts the vent off; a gun that is slow by nature is waited for a little longer.
    who.vent =
      vent && exit && who.heat > showAt && who.vented === undefined
        ? {
            at:
              clock +
              (pause < 1.3 ? Math.max(STOPPED_S, pause * 1.6) : STOPPED_S),
            run() {
              const pose = exit();
              if (!pose) return;
              who.vented = showAt / 2;
              puff(
                pose,
                HEAT_PUFF,
                Math.min(6, Math.max(1, Math.round(vent.puffs))),
                1,
                s.color,
                feel.damage === "ballistic" ? STEAM : undefined,
              );
            },
          }
        : undefined;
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
      weaponId,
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
        land(b);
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
        later(e.delayS, run);
      } else run();
    }
    if (feel.damage !== "ballistic") {
      const keys = feel.light.shot;
      emit({
        characterId: shooterId,
        profile: feel.id,
        weaponId,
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

  const later = (seconds: number, run: () => void) => {
    pending.push({ at: clock + seconds, run });
    if (pending.length > PENDING_CAP) pending.shift();
  };
  const kit: EffectKit = {
    add,
    some,
    spread,
    random,
    emit,
    hit: strike,
    later,
    ribbon(...piece) {
      if (ribbons.length < FEEL_CAPS.ribbon) ribbons.push(piece);
    },
    each(step) {
      steps.push(step);
      if (steps.length > PENDING_CAP) steps.shift();
    },
    anchor: anchorAt,
    pieces,
    calm: () => flashReduced(settings) || settings.reducedMotion,
    reduced,
    seen: seenFrom,
  };
  const effects = createCloseEffects(kit),
    droneLoses = createDroneEffects(kit);
  const gone = () => disposed || parent.isDisposed() || scene.isDisposed;

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.onBeforeRenderObservable.remove(observer);
    scene.onDisposeObservable.remove(sceneGone);
    parent.onDisposeObservable.remove(parentGone);
    rounds.length = pending.length = steps.length = 0;
    shooters.clear();
    listeners.clear();
    batch.dispose();
  }
  const sceneGone = scene.onDisposeObservable.add(dispose);
  const parentGone = parent.onDisposeObservable.add(dispose);

  return {
    shot,
    /** Stun gun, baton and grenade. */
    shock: (shot: CloseShot) => void (gone() || effects.shock(shot)),
    swing: (shot: CloseShot, look?: SwingFeel) =>
      void (gone() || effects.swing(shot, look)),
    stunned: (at: () => Vector3 | undefined) =>
      void (gone() || effects.stunned(at)),
    /** Effects of good items on a body or a drone, for as long as `at` gives a place. */
    burning: (id: string, at: () => Vector3 | undefined) =>
      void (gone() || effects.burning(id, at)),
    shielded: (id: string, at: () => Vector3 | undefined) =>
      void (gone() || effects.shielded(id, at)),
    groundFault: (id: string, at: Vector3, radiusM: number) =>
      void (gone() || effects.groundFault(id, at, radiusM)),
    knocked: (id: string, at: () => Vector3 | undefined) =>
      void (gone() || effects.knocked(id, at)),
    fuse: (shooterId: string, at: () => Vector3 | undefined, deck: number) =>
      void (gone() || effects.fuse(shooterId, at, deck)),
    blast: (shooterId: string, at: Vector3, deck: number, radiusM: number) =>
      void (gone() || effects.blast(shooterId, at, deck, radiusM)),
    /** Parts come off an arena drone, as `createDroneHits` tells it. */
    droneLoss: (event: DroneBreak) => void (gone() || droneLoses(event)),
    /** For effects that belong to no weapon: they share the pools and the caps. */
    kit,
    /**
     * A gun handled without firing: an empty trigger, drawn, or put away. `pose` is where it is.
     */
    handle(
      kind: "dry" | "equip" | "holster",
      feel: WeaponFeel,
      shooterId: string,
      pose: FeelPose,
      weaponId?: string,
    ) {
      if (gone()) return;
      const { position: at, direction: d } = pose;
      emit({
        characterId: shooterId,
        profile: feel.id,
        weaponId,
        kind,
        x: at.x,
        y: -at.z,
      });
      const color = Color3.FromHexString(feel.color);
      const energy = feel.damage !== "ballistic";
      if (kind === "dry" && energy)
        // The coils reach and drop out: one short spit of light, no shot.
        add(Shape.Glow, color, {
          hot: 0.4,
          x: at.x,
          y: at.y,
          z: at.z,
          size: 0.07,
          life: 0.07,
          power: 0.5,
        });
      if (kind === "holster") {
        // A barrel still hot from firing trails its last smoke on the way.
        const heat = shooters.get(shooterId)?.heat ?? 0;
        for (let i = heat > 0.25 ? some(3) : 0; i > 0; i--)
          add(
            Shape.Smoke,
            { r: 0.5, g: 0.5, b: 0.56 },
            {
              fade: Fade.Puff,
              x: at.x + d.x * 0.1 * i,
              y: at.y,
              z: at.z + d.z * 0.1 * i,
              vx: spread(0.12),
              vy: 0.25 + random() * 0.25,
              vz: spread(0.12),
              drag: 2,
              size: 0.045 + random() * 0.03,
              grow: 2.8,
              life: 0.7 + random() * 0.4,
              delay: i * 0.06,
              power: 0.28 * Math.min(1, heat),
              roll: random() * 6.28,
            },
            true,
          );
      }
    },
    /** Run after some of the player's own time, unless it has gone by then. */
    later,
    /** Accepted reload: sends its moments at the clip's own times. `at` is read when each happens. */
    reload(
      feel: WeaponFeel,
      shooterId: string,
      at: () => Vector3 | undefined,
      weaponId?: string,
    ) {
      if (disposed) return;
      const { outS, inS, readyS } = feel.reload;
      const own = weaponSound(weaponId)?.reload;
      const steps = [
        ["out", own?.out ?? outS],
        ["in", own?.in ?? inS],
        ["ready", own?.ready ?? readyS],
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
                weaponId,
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
