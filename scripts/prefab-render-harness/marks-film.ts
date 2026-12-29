/**
 * The film of the marks (#3024, #3025): one player, one wall and one window of a station, from the game's own
 * camera and with its own shots. Everything follows from the time, so parts of it can be drawn at once.
 */
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { CombatActionState } from "../../packages/render/src/combat-fx";
import type {
  PaneNow,
  SurfaceMark,
} from "../../packages/render/src/surface-marks";

/** The face that the server knows of a wall on the line y = 88. */
const WALL = 87.875;
interface Shot {
  t: number;
  weapon: "compact-pistol" | "shotgun" | "beam-rifle" | "rail-rifle";
  /** Along the wall and over the floor. */
  at: [number, number];
  pane?: true;
}
const SHOTS: Shot[] = [
  { t: 0.8, weapon: "compact-pistol", at: [86.2, 2.05] },
  { t: 1.15, weapon: "compact-pistol", at: [86.48, 1.78] },
  { t: 1.5, weapon: "compact-pistol", at: [86.16, 1.6] },
  { t: 2.5, weapon: "shotgun", at: [86.98, 2.0] },
  { t: 3.3, weapon: "shotgun", at: [87.05, 1.66] },
  { t: 4.3, weapon: "rail-rifle", at: [87.6, 2.02] },
  { t: 5.1, weapon: "beam-rifle", at: [87.62, 1.55] },
  { t: 14.2, weapon: "compact-pistol", at: [89.9, 1.9], pane: true },
  { t: 15.1, weapon: "compact-pistol", at: [89.25, 2.1], pane: true },
  { t: 16.0, weapon: "compact-pistol", at: [89.6, 2.0], pane: true },
];
/** Seconds of the film. */
export const LONG = 25;
const WINDOW = { id: "promw--guns--window-l", middle: 89.5 };

type Key = readonly [t: number, ...values: number[]];
const between = (keys: readonly Key[], t: number) => {
  const i = keys.findIndex((k) => k[0] > t);
  if (i < 0) return keys.at(-1)!.slice(1);
  if (!i) return keys[0]!.slice(1);
  const [a, b] = [keys[i - 1]!, keys[i]!],
    u = (t - a[0]) / (b[0] - a[0]),
    k = u * u * (3 - 2 * u);
  return a.slice(1).map((v, n) => v + (b[n + 1]! - v) * k);
};
/** Where the player is. */
const WAY = [
  ...[
    [0, 86.4, 84.7],
    [2, 86.4, 84.7],
    [2.4, 86.9, 84.7],
    [3.6, 86.9, 84.7],
  ],
  ...[
    [4.1, 87.6, 84.7],
    [7, 87.6, 84.7],
    [9.6, 98.5, 83.6],
  ],
  // The picture is dark here for a moment.
  ...[
    [10.01, 98.5, 83.6],
    [12.5, 87.4, 84.6],
    [13.2, 87.4, 84.6],
  ],
  ...[
    [13.8, 89.6, 84.6],
    [18, 89.6, 84.6],
    [18.8, 88.4, 86.3],
    [20, 90.8, 86.2],
  ],
  ...[
    [21.2, 90.2, 84.4],
    [30, 90.2, 84.4],
  ],
] as unknown as Key[];
/** What the camera looks at, and half the height of its picture. */
const EYE = [
  ...[
    [0, 87.2, 86.6, 2.7],
    [5.4, 87.3, 86.6, 2.6],
    [6.1, 87.1, 87.3, 1.4],
  ],
  ...[
    [7.1, 87.1, 87.3, 1.4],
    [7.9, 88.5, 85.6, 5],
    [9.6, 97.5, 85.2, 5],
  ],
  ...[
    [10.01, 97.5, 85.2, 5],
    [12.4, 87.6, 86.4, 3.2],
    [13.2, 87.6, 86.4, 3.2],
  ],
  ...[
    [13.9, 89.4, 86.6, 2.6],
    [17.6, 89.4, 86.5, 2.5],
    [18.6, 89.5, 86.2, 2.4],
  ],
  ...[
    [20.2, 89.6, 86.1, 2.5],
    [21.6, 88.4, 86.5, 3.3],
    [30, 88.4, 86.5, 3.3],
  ],
] as unknown as Key[];
/** The staff mend everything in a moment here. */
const MENDED = { from: 22, to: 23.6 };

export interface Stage {
  now(): { x: number; y: number; zoom?: number; stand?: [number, number] };
  tick(ms: number): void;
  refresh(): void;
  pane(
    id: string,
    stage: PaneNow["stage"],
    hit: [number, number],
    more: Partial<PaneNow>,
  ): void;
  clearPanes(): void;
  give(state: Record<string, unknown>): void;
  canvas: HTMLCanvasElement;
}
const dice = (n: number) => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};
/** Pellets of a shotgun, and the one place of everything else. */
const places = ({ weapon, at, t }: Shot) =>
  weapon === "shotgun"
    ? Array.from({ length: 8 }, (_, i) => {
        const a = i * 2.4 + dice(t + i) * 0.8,
          r = 0.3 * Math.sqrt((i + 0.4) / 8);
        return [
          at[0] + r * Math.cos(a),
          at[1] + r * Math.sin(a) * 0.8,
        ] as const;
      })
    : [at];

export function film(stage: Stage) {
  let last = -1,
    base = 0,
    known = "";
  function state(t: number, stay: boolean) {
    const fired = SHOTS.filter((s) => s.t <= t),
      own = fired.at(-1),
      next = SHOTS.find((s) => s.t > t - 0.5) ?? SHOTS.at(-1)!,
      gun = next.weapon,
      [px, py] = between(WAY, t) as [number, number],
      drawn = t < 6 || (t > 13.2 && t < 17.8),
      definition = inventoryDefinition(gun),
      action: CombatActionState | undefined = own && {
        ...{ characterId: "me", definitionId: own.weapon },
        crewItemId: inventoryDefinition(own.weapon).crewItemId ?? null,
        mode: own.weapon === "shotgun" ? "pellets" : "beam",
        shotSequence: BigInt(fired.length),
        points: places(own).map(([x, z]) => [x, WALL, 1, z] as const),
        ...{ originX: px, originY: py, landX: own.at[0], landY: WALL },
        ...{ detonated: false, blastRadiusM: 0 },
        ...{ reloadSequence: 0n, stunSequence: 0n },
      };
    stage.give({
      heldItem: drawn ? (definition.crewItemId ?? null) : null,
      combat: {
        ...{ drawn, active: drawn, range: 30, itemId: gun },
        angle: Math.atan2(next.at[0] - px, WALL - py),
        shotSequence: BigInt(fired.length),
      },
      combatActions: action ? [action] : [],
    });
    const mending = t > MENDED.from,
      key = `${fired.length}:${mending ? t.toFixed(2) : ""}`;
    if (!stay || key === known) return;
    known = key;
    const left = 1 - (t - MENDED.from) / (MENDED.to - MENDED.from),
      marks: SurfaceMark[] = [];
    if (left > 0)
      for (const shot of fired)
        if (!shot.pane)
          places(shot).forEach(([x, z], i) =>
            marks.push({
              ...{ id: `${shot.t}:${i}`, on: "review", material: "enamel" },
              ...{ weaponId: shot.weapon, x, y: WALL, z, nx: 0, ny: -1, nz: 0 },
              ...{ hits: 1, atMs: base + shot.t * 1000 },
              expiresMs: mending ? Date.now() + 30_000 * left : 0,
            }),
          );
    stage.give({ surfaceMarks: marks });
    stage.clearPanes();
    const hits = fired.filter((s) => s.pane),
      hit = hits.at(-1);
    if (hit && t < MENDED.to) {
      const how = (["star", "cracked", "broken"] as const)[hits.length - 1]!,
        atMs = base + hit.t * 1000;
      stage.pane(WINDOW.id, how, [hit.at[0] - WINDOW.middle, hit.at[1]], {
        atMs,
      });
      if (how === "star")
        marks.push({
          ...{ id: "pane", on: "review", material: "glass" },
          ...{ weaponId: hit.weapon, x: hit.at[0], y: 87.97, z: hit.at[1] },
          ...{ nx: 0, ny: -1, nz: 0, hits: 1, atMs, expiresMs: 0 },
        });
    }
    stage.give({ surfaceMarks: [...marks] });
  }
  return {
    LONG,
    SHOTS,
    /** The next picture lies somewhere else in the film. */
    cut: () => (last = -1),
    /** Picture at `t`, `step` seconds after the one before. Starts a little earlier when it is the first. */
    frame(t: number, step: number, stay = true) {
      const draw = (at: number) => {
        const [px, py] = between(WAY, at) as [number, number],
          [x, y, zoom] = between(EYE, at) as [number, number, number];
        Object.assign(stage.now(), { x, y, zoom, stand: [px, py] });
        state(at, stay);
        stage.refresh();
        stage.tick(step * 1000);
      };
      if (last < 0) {
        base = Date.now() - (t - 1) * 1000;
        known = "";
        for (let at = t - 1; at < t - step / 2; at += step) draw(at);
      }
      last = t;
      draw(t);
      return stage.canvas.toDataURL("image/jpeg", 0.93);
    },
  };
}
