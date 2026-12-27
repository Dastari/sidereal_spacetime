/**
 * How a drone of the arena moves between two server rows (#490). Pure numbers:
 * the view turns a pose into matrices. Rows come ten times a second; a pose
 * runs from the last shown place to the newest row in the time rows really
 * take, so a slow server gives slow drones and not jumping ones.
 */
import { DRONES, type DroneType } from "@sidereal/sim/drones";

/** What the view reads of a `visible_drones` row. Station frame, metres. */
export interface DroneRow {
  id: string;
  droneType: string;
  level?: number;
  x: number;
  y: number;
  /** Clockwise from north, like every aim angle of the game. */
  yaw: number;
  aim: number;
  ducked: boolean;
  /** wake | calm | aim | lock | fire | dead */
  intent: string;
  health: number;
  maxHealth: number;
  guard: number;
  shotSequence: number;
  hitSequence: number;
  /** Ray ends of the latest shots: `[[x, y, struck], ...]`. */
  raysJson: string;
  /** Faction whose colours it wears, and its signal lamps. */
  paint?: string;
  signal?: string;
}
export type DroneLight = "calm" | "aim" | "fire" | "off";
export interface DronePose {
  id: string;
  type: DroneType;
  paint: string;
  signal: string;
  x: number;
  y: number;
  /** Height of its middle over the floor. */
  z: number;
  yaw: number;
  /** Nose down and right side down, radians. */
  pitch: number;
  roll: number;
  /** Aim against the body, radians, clockwise. */
  swing: number;
  /** Turn of the lift fans, radians. */
  fan: number;
  /** Shield plates: false once they are shot away. */
  guarded: boolean;
  /** 0 shut shield plates, 1 folded open to shoot. */
  open: number;
  /** 0 legs folded back, 1 braced for the long shot. */
  brace: number;
  /** 0 to 1, a kick just after a shot. */
  recoil: number;
  /** 0 to 1, just after a hit. */
  flash: number;
  light: DroneLight;
  /** Brightness of that light. It tells the same as the colour: steady when
   * calm, a slow blink when aiming, one strong flash just before the shot.
   * Never a fast flicker: that can hurt people. */
  glow: number;
  hurt: boolean;
  wreck: boolean;
  /** The sniper's warning line shows. */
  line: boolean;
}

/** Below this share of its health a drone has lost its shell plate. */
export const HURT_SHARE = 0.45;
/** Below three a second, the limit for flashes that are safe for everybody. */
export const BLINKS_PER_S = 2.5;
const DUCK = 0.45;
const REST_M: Record<DroneType, number> = {
  scout: 0.16,
  trooper: 0.3,
  shield: 0.42,
  sniper: 0.24,
  brute: 0.34,
};
const TURN = 2 * Math.PI;
export const shortTurn = (a: number) => {
  const r = (((a + Math.PI) % TURN) + TURN) % TURN;
  return r - Math.PI;
};
const near = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

export function lightOf(row: Pick<DroneRow, "intent">): DroneLight {
  switch (row.intent) {
    case "aim":
      return "aim";
    case "lock":
    case "fire":
      return "fire";
    case "dead":
      return "off";
    default:
      return "calm";
  }
}

interface Track {
  row: DroneRow;
  from: { x: number; y: number; yaw: number; aim: number };
  /** Local time of the newest row and the time rows take. */
  at: number;
  every: number;
  pose: DronePose;
  vx: number;
  vy: number;
  aim: number;
  fallAt: number;
  phase: number;
  /** When the aim began, for a blink that starts bright. */
  aimAt: number;
  warn: number;
}

export function createDroneMotion() {
  const tracks = new Map<string, Track>();
  const start = (row: DroneRow, now: number): Track => {
    const type = row.droneType as DroneType;
    let phase = 0;
    for (const c of row.id) phase = (phase * 31 + c.charCodeAt(0)) % 628;
    const dead = row.intent === "dead";
    return {
      row,
      from: { x: row.x, y: row.y, yaw: row.yaw, aim: row.aim },
      at: now,
      every: 100,
      vx: 0,
      vy: 0,
      aim: row.aim,
      fallAt: dead ? now - 2_000 : 0,
      phase: phase / 100,
      aimAt: now,
      warn: 0,
      pose: {
        id: row.id,
        type,
        paint: row.paint ?? "",
        signal: row.signal ?? "",
        x: row.x,
        y: row.y,
        // A drone that wakes rises from the pad.
        z:
          row.intent === "wake" || dead
            ? REST_M[type]
            : DRONES[type].hoverM * (row.ducked ? DUCK : 1),
        yaw: row.yaw,
        pitch: 0,
        roll: 0,
        swing: 0,
        fan: phase,
        guarded: true,
        open: 0,
        brace: 0,
        recoil: 0,
        flash: 0,
        light: lightOf(row),
        glow: 0.85,
        hurt: false,
        wreck: false,
        line: false,
      },
    };
  };
  return {
    /** `now` in milliseconds of any steady clock. */
    step(rows: readonly DroneRow[], now: number, dt: number): DronePose[] {
      const here = new Set<string>();
      const poses: DronePose[] = [];
      for (const row of rows) {
        if (!Object.hasOwn(DRONES, row.droneType)) continue;
        here.add(row.id);
        let t = tracks.get(row.id);
        if (!t) tracks.set(row.id, (t = start(row, now)));
        const p = t.pose,
          def = DRONES[p.type];
        if (row !== t.row) {
          if (row.shotSequence !== t.row.shotSequence) p.recoil = 1;
          if (row.hitSequence !== t.row.hitSequence) p.flash = 1;
          // The way to it starts at the last frame, or each row costs a frame.
          const since = now - dt * 1000,
            gap = Math.max(60, Math.min(400, since - t.at));
          t.every += (gap - t.every) * 0.3;
          t.from = { x: p.x, y: p.y, yaw: p.yaw, aim: t.aim };
          t.at = since;
          t.row = row;
          p.signal = row.signal ?? "";
        }
        const dead = row.intent === "dead";
        if (dead && !t.fallAt) t.fallAt = now;
        // A little late on purpose: arriving early would mean waiting.
        const u = Math.min(1, (now - t.at) / (t.every * 1.25)),
          oldX = p.x,
          oldY = p.y;
        p.x = t.from.x + (row.x - t.from.x) * u;
        p.y = t.from.y + (row.y - t.from.y) * u;
        p.yaw = t.from.yaw + shortTurn(row.yaw - t.from.yaw) * u;
        t.aim = t.from.aim + shortTurn(row.aim - t.from.aim) * u;
        const active = ["aim", "lock", "fire"].includes(row.intent);
        const swing = active
          ? Math.max(-1.2, Math.min(1.2, shortTurn(t.aim - p.yaw)))
          : 0;
        p.swing += (swing - p.swing) * near(12, dt);
        if (dt > 0) {
          const k = near(8, dt);
          t.vx += ((p.x - oldX) / dt - t.vx) * k;
          t.vy += ((p.y - oldY) / dt - t.vy) * k;
        }
        p.hurt = row.health <= row.maxHealth * HURT_SHARE;
        p.wreck = dead;
        if (dead) {
          // Falls, lands on its side and lies still.
          const s = (now - t.fallAt) / 1000,
            rest = REST_M[p.type];
          p.z = Math.max(rest, p.z - 9.8 * Math.min(s, 0.5) * dt);
          const k = near(5, dt);
          p.pitch += (0.24 - p.pitch) * k;
          p.roll += (0.4 - p.roll) * k;
          p.fan += 30 * Math.max(0, 1 - s) * dt;
        } else {
          const cos = Math.cos(p.yaw),
            sin = Math.sin(p.yaw),
            ahead = t.vx * sin + t.vy * cos,
            aside = t.vx * cos - t.vy * sin,
            limit = 0.32;
          const lean = (v: number) =>
            Math.max(-limit, Math.min(limit, (v / def.speed) * limit));
          const k = near(9, dt);
          p.pitch += (lean(ahead) - p.pitch) * k;
          p.roll += (lean(aside) + (p.hurt ? 0.14 : 0) - p.roll) * k;
          const s = now / 1000 + t.phase,
            bob =
              0.03 * Math.sin(s * 2.1) +
              (p.hurt ? 0.03 * Math.sin(s * 13) * Math.sin(s * 5) : 0);
          const up = def.hoverM * (row.ducked ? DUCK : 1) + bob;
          p.z += (up - p.z) * near(row.intent === "wake" ? 4 : 9, dt);
          p.fan += (22 + 10 * Math.hypot(t.vx, t.vy)) * dt;
        }
        p.fan %= TURN * 1000;
        // Plates stay shut until the shot itself: that is the moment to hit it.
        p.open += ((row.intent === "fire" ? 1 : 0) - p.open) * near(14, dt);
        p.guarded = row.guard > 0;
        p.brace += ((active ? 1 : 0) - p.brace) * near(10, dt);
        p.recoil *= Math.exp(-14 * dt);
        p.flash *= Math.exp(-11 * dt);
        const light = lightOf(row);
        if (light !== p.light) {
          if (light === "aim") t.aimAt = now;
          if (light === "fire") t.warn = 1;
          p.light = light;
        }
        t.warn *= Math.exp(-5 * dt);
        p.glow =
          light === "off"
            ? 1
            : light === "fire"
              ? 1.1 + 1.6 * t.warn
              : light === "aim"
                ? (((now - t.aimAt) / 1000) * BLINKS_PER_S) % 1 < 0.6
                  ? 1.2
                  : 0.4
                : 0.85;
        p.line =
          p.type === "sniper" &&
          (row.intent === "aim" || row.intent === "lock");
        poses.push(p);
      }
      for (const id of tracks.keys()) if (!here.has(id)) tracks.delete(id);
      return poses;
    },
    /** The aim shown now, clockwise from north. */
    aim: (id: string) => tracks.get(id)?.aim,
  };
}
