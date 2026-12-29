/**
 * The film of the marks (#3024, #3025): one player, one wall and two windows of a station, from the game's own
 * camera and with its own shots. Everything follows from the time, so parts of it can be drawn at once.
 */
import { inventoryDefinition } from "@sidereal/content/inventory";
import type { CombatActionState } from "../../packages/render/src/combat-fx";
import type {
  PaneNow,
  SurfaceMark,
} from "../../packages/render/src/surface-marks";

const WALL = 87.93;
interface Shot {
  t: number;
  weapon: "compact-pistol" | "shotgun" | "beam-rifle" | "rail-rifle";
  /** Along the wall and over the floor. */
  at: [number, number];
  pane?: "l" | "r";
}
const SHOTS: Shot[] = [
  { t: 0.8, weapon: "compact-pistol", at: [114.3, 1.95] },
  { t: 1.15, weapon: "compact-pistol", at: [114.62, 1.7] },
  { t: 1.5, weapon: "compact-pistol", at: [114.2, 1.62] },
  { t: 2.5, weapon: "shotgun", at: [115.5, 1.85] },
  { t: 3.3, weapon: "shotgun", at: [115.75, 1.72] },
  { t: 4.3, weapon: "rail-rifle", at: [116.75, 1.9] },
  { t: 5.1, weapon: "beam-rifle", at: [117.2, 1.6] },
  { t: 14.2, weapon: "compact-pistol", at: [110.75, 1.9], pane: "r" },
  { t: 15.0, weapon: "compact-pistol", at: [110.35, 2.1], pane: "r" },
  { t: 15.8, weapon: "compact-pistol", at: [110.6, 2.0], pane: "r" },
  { t: 18.4, weapon: "shotgun", at: [105.3, 2.0], pane: "l" },
  { t: 19.1, weapon: "shotgun", at: [105.2, 1.9], pane: "l" },
];
/** Seconds of the film. */
export const LONG = 26.5;
const MIDDLE = { l: 105.5, r: 110.5 } as const;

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
const WAY: Key[] = [
  ...([
    [0, 114.6, 84.6],
    [2, 114.6, 84.6],
    [2.4, 115.4, 84.6],
    [3.6, 115.4, 84.6],
  ] as Key[]),
  ...([
    [4.1, 116.6, 84.6],
    [7, 116.6, 84.6],
    [9.6, 104.5, 84.2],
  ] as Key[]),
  // The picture is dark here for a moment.
  ...([
    [10.01, 104.5, 84.2],
    [12.6, 115.2, 84.8],
    [13.1, 115.2, 84.8],
  ] as Key[]),
  ...([
    [13.7, 110.4, 84.9],
    [16.8, 110.4, 84.9],
    [17.9, 106.2, 84.9],
    [19.8, 106.2, 84.9],
  ] as Key[]),
  ...([
    [20.6, 109.4, 87.2],
    [21.6, 111.8, 87.2],
    [23, 114, 84.6],
    [30, 114, 84.6],
  ] as Key[]),
];
/** What the camera looks at, and half the height of its picture. */
const EYE: Key[] = [
  ...([
    [0, 115, 86.4, 3.4],
    [5.4, 115.6, 86.4, 3.2],
    [6.1, 115.7, 87.2, 1.7],
  ] as Key[]),
  ...([
    [7, 115.7, 87.2, 1.7],
    [7.8, 114, 85.6, 5],
    [9.6, 105.5, 85.4, 5],
  ] as Key[]),
  ...([
    [10.01, 105.5, 85.4, 5],
    [12.4, 115, 86.2, 4],
    [13.1, 115, 86.2, 4],
  ] as Key[]),
  ...([
    [13.8, 110.5, 86.5, 3],
    [16.9, 110.5, 86.7, 2.7],
    [17.9, 105.6, 86.6, 2.9],
  ] as Key[]),
  ...([
    [19.9, 105.6, 86.6, 2.9],
    [20.8, 110.2, 86.6, 2.7],
    [21.7, 111, 86.6, 2.8],
  ] as Key[]),
  ...([
    [22.8, 112.5, 86.4, 5],
    [30, 112.5, 86.4, 5],
  ] as Key[]),
];
/** The staff mend everything in a moment here. */
const MENDED = { from: 23.6, to: 25.4 };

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
const places = ({ weapon, at, pane, t }: Shot) =>
  weapon === "shotgun" && !pane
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
      drawn = t < 6 || (t > 13.2 && t < 19.9),
      definition = inventoryDefinition(gun),
      action: CombatActionState | undefined = own && {
        ...{ characterId: "me", definitionId: own.weapon },
        crewItemId: inventoryDefinition(own.weapon).crewItemId ?? null,
        mode: own.weapon === "shotgun" ? "pellets" : "beam",
        shotSequence: BigInt(fired.length),
        points: (own.weapon === "shotgun" && own.pane
          ? places({ ...own, pane: undefined })
          : places(own)
        ).map(([x, z]) => [x, WALL, 1, z] as const),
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
    if (t < MENDED.to)
      for (const side of ["l", "r"] as const) {
        const hits = fired.filter((s) => s.pane === side),
          hit = hits.at(-1);
        if (!hit) continue;
        const at: [number, number] = [hit.at[0] - MIDDLE[side], hit.at[1]];
        // A shotgun does in two shots what a pistol does in three.
        const stages =
          side === "l"
            ? (["cracked", "broken"] as const)
            : (["star", "cracked", "broken"] as const);
        stage.pane(
          `promw--armour--window-${side}`,
          stages[hits.length - 1]!,
          at,
          {
            atMs: base + hit.t * 1000,
            kind: side === "l" ? "laminated" : "tempered",
          },
        );
        if (stages[hits.length - 1] === "star")
          marks.push({
            ...{
              id: `pane${side}`,
              on: "review",
              material: "glass",
              weaponId: hit.weapon,
            },
            ...{ x: hit.at[0], y: 87.97, z: hit.at[1], nx: 0, ny: -1, nz: 0 },
            ...{ hits: 1, atMs: base + hit.t * 1000, expiresMs: 0 },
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
