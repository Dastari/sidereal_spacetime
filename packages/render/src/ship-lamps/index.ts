import { qualityOf } from "../quality-presets";
/** Front lights and spot lights of ships: real light on what is near, a visible cone in fog. */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { shareWithScene } from "../scene-block";
import {
  chooseBlockers,
  chooseLamps,
  MOST_BALLS,
  MOST_BOXES,
  MOST_LAMPS,
  MOST_WALLED,
  WALL_RAYS,
} from "./choose";
import { createLampFans } from "./fans";
import { lightMaterials } from "./light";
import { LAMP_FIELDS } from "./shader";
import {
  CLEAR_SPACE,
  type Lamp,
  type LampBlocker,
  type LampFog,
  type Point3,
} from "./types";
export type { Lamp, LampBlocker, LampFog } from "./types";

const cosine = (degrees: number) => Math.cos((degrees * Math.PI) / 180);
/** Clouds repeat after this many metres, so that far places stay exact. */
const ROUND_M = 4096;
/** A lamp goes on and off within this time, like a real one. */
const SWITCH_S = 0.18;

/** Call before the scene's first material is made, and after `createSeePlayer`. */
export function createShipLamps(scene: Scene) {
  const flat = {
    lampsAt: new Array<number>(MOST_LAMPS * 4).fill(0),
    lampsWay: new Array<number>(MOST_LAMPS * 4).fill(0),
    lampsLight: new Array<number>(MOST_LAMPS * 4).fill(0),
    lampsHalo: new Array<number>(MOST_LAMPS * 4).fill(0),
    lampsWall: new Array<number>(MOST_WALLED * WALL_RAYS).fill(0),
    lampsBoxAt: new Array<number>(MOST_BOXES * 4).fill(0),
    lampsBox: new Array<number>(MOST_BOXES * 4).fill(0),
    lampsBall: new Array<number>(MOST_BALLS * 4).fill(0),
  };
  const count = [0, 0, 0, 0],
    place = [0, 0, 0];
  let fog = CLEAR_SPACE,
    walled = 0,
    step = 0,
    chosen: ReadonlySet<string> = new Set(),
    fans: ReturnType<typeof createLampFans> | undefined;
  /** Share of its strength that each lamp has now. */
  const warm = new Map<string, { lamp: Lamp; level: number }>();
  const put = (list: number[], i: number, ...four: number[]) => {
    for (let k = 0; k < 4; k++) list[i * 4 + k] = four[k]!;
  };
  const shared = shareWithScene(scene, {
    fields: LAMP_FIELDS,
    step: () => step,
    write(buffer, eye) {
      const from = (list: number[], x: number, y: number, z: number) => {
        const out = list.slice();
        for (let i = 0; i < out.length; i += 4) {
          out[i] -= x;
          out[i + 1] -= y;
          out[i + 2] -= z;
        }
        return out;
      };
      buffer.updateFloat4(
        "lampsCount",
        count[0]!,
        count[1]!,
        count[2]!,
        count[3]!,
      );
      if (!count[0]) return;
      buffer.updateFloat4("lampsFog", ...fog.colour, fog.density);
      buffer.updateFloat4(
        "lampsPlace",
        place[0]! + eye.x,
        place[1]! + eye.y,
        place[2]! + eye.z,
        walled,
      );
      buffer.updateArray("lampsAt", from(flat.lampsAt, eye.x, eye.y, eye.z));
      buffer.updateArray("lampsWay", flat.lampsWay);
      buffer.updateArray("lampsLight", flat.lampsLight);
      buffer.updateArray("lampsHalo", flat.lampsHalo);
      if (walled) buffer.updateArray("lampsWall", flat.lampsWall);
      if (count[1]) {
        buffer.updateArray(
          "lampsBoxAt",
          from(flat.lampsBoxAt, eye.x, eye.z, 0),
        );
        buffer.updateArray(
          "lampsBox",
          from(flat.lampsBox, 0, 0, eye.y).map((v, i) =>
            i % 4 === 3 ? v - eye.y : v,
          ),
        );
      }
      if (count[2])
        buffer.updateArray(
          "lampsBall",
          from(flat.lampsBall, eye.x, eye.y, eye.z),
        );
    },
  });
  if (shared) lightMaterials(scene);

  return {
    setFog(next: LampFog) {
      fog = next;
    },
    /** Whether a lamp has light and halo of its own. Only of more than there can be some have not. */
    hasHalo: (id: string) =>
      chosen.size < qualityOf(scene).lamps || chosen.has(id),
    /** Lamps that give real light now (review, tests). */
    get lit() {
      return [...chosen];
    },
    /**
     * Once a frame. `focus`: what the player looks at. `at`: where in the system the picture's origin is.
     * True when lamps came or went, so that kept pictures are drawn again.
     */
    update(
      lamps: readonly Lamp[],
      blockers: () => Iterable<LampBlocker>,
      focus: Vector3,
      at: { x: number; y: number },
      seconds: number,
      dt: number,
    ): boolean {
      if (!shared) return false;
      const now = new Map(lamps.map((lamp) => [lamp.id, lamp]));
      for (const [id, lamp] of now) {
        const had = warm.get(id);
        if (had) had.lamp = lamp;
        else warm.set(id, { lamp, level: 0 });
      }
      const change = dt / SWITCH_S;
      const shining: Lamp[] = [];
      for (const [id, entry] of warm) {
        entry.level = now.has(id)
          ? Math.min(1, entry.level + change)
          : entry.level - change;
        if (entry.level <= 0 && !now.has(id)) warm.delete(id);
        else
          shining.push({
            ...entry.lamp,
            reach:
              entry.lamp.reach *
              (1 + ((entry.lamp.darkReach ?? 1) - 1) * (fog.dark ?? 0)),
            strength: entry.lamp.strength * Math.max(0, entry.level),
          });
      }
      const looked: Point3 = [focus.x, focus.y, focus.z],
        best = chooseLamps(shining, looked, chosen, qualityOf(scene).lamps),
        ids = new Set(best.map(({ id }) => id)),
        changed =
          ids.size !== chosen.size || [...ids].some((id) => !chosen.has(id));
      chosen = ids;
      if (!best.length && !count[0]) return changed;
      best.forEach((lamp, i) => {
        put(flat.lampsAt, i, ...lamp.at, lamp.reach);
        put(flat.lampsWay, i, ...lamp.way, cosine(lamp.outer));
        const [r, g, b] = lamp.colour.map((c) => c * lamp.strength);
        put(flat.lampsLight, i, r!, g!, b!, cosine(lamp.inner));
        const { halo, reach } = lamp,
          glass = Math.min(0.8, reach * 0.011);
        if (halo) put(flat.lampsHalo, i, halo.metres, 0.035, halo.least, 1);
        else put(flat.lampsHalo, i, glass + reach * 0.006, glass * 0.75, 0, 0);
      });
      walled = best.filter((lamp) => lamp.walls).length;
      for (let i = 0; i < walled; i++)
        best[i]!.walls!().forEach(
          (metres, ray) => (flat.lampsWall[i * WALL_RAYS + ray] = metres),
        );
      const { boxes, balls } = best.length
        ? chooseBlockers(best, blockers())
        : { boxes: [], balls: [] };
      boxes.forEach((b, i) => {
        put(flat.lampsBoxAt, i, b.x, b.z, ...b.way);
        put(flat.lampsBox, i, ...b.half, b.low, b.high);
      });
      balls.forEach((b, i) => put(flat.lampsBall, i, b.x, b.y, b.z, b.radius));
      count[0] = best.length;
      count[1] = boxes.length;
      count[2] = balls.length;
      count[3] = seconds % 1000;
      place[0] = at.x % ROUND_M;
      place[2] = -at.y % ROUND_M;
      step++;
      if (best.length) fans ??= createLampFans(scene);
      if (fans && best.length)
        fans.subMeshes[0]!.indexCount =
          (fans.getTotalIndices() * best.length) / MOST_LAMPS;
      if (fans && fans.isEnabled() !== best.length > 0)
        fans.setEnabled(best.length > 0);
      return changed;
    },
    /** The cones are built before the first lamp goes on. */
    prepare() {
      if (shared) fans ??= createLampFans(scene);
    },
    dispose() {
      fans?.dispose(false, true);
      fans = undefined;
    },
  };
}
export type ShipLamps = ReturnType<typeof createShipLamps>;
