import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { rockLookOf } from "./look/material";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { asteroidMaterial } from "../environment/asteroid-field";
import { createFeelBatch, type FeelBatch } from "../weapon-feel/batch";
import { createMiningBeams, laserSize } from "./beam";
import { createFinds, type Find } from "./finds";
import { oreLook } from "./looks";
import { createWorkedRocks, type MinedRock, type RockBody } from "./rocks";

/** A mining laser that is on, as the server says. */
export interface MiningBeamSceneState {
  id: string;
  shipId: string;
  mountId: string;
  rockId: string;
  /** World metres of the middle of the rock, and of the laser as long as its ship is not drawn. */
  rock: { x: number; y: number };
  from: { x: number; y: number };
}
export interface MiningSceneState {
  beams: readonly MiningBeamSceneState[];
  rocks: readonly MinedRock[];
}
/** A laser that follows its rock. The ship puts in where its lens is (scene X/Y/Z from the origin). */
export interface AimedTool {
  /** A replaced or missing projector must never fire from a different tool. */
  projector?: boolean;
  shipId: string;
  mountId: string;
  target: { x: number; y: number };
  muzzle?: Vector3;
  /** The middle of its foot, where it stands on the hull. */
  foot?: Vector3;
  component?: string;
  /** It has no target now and looks straight ahead. */
  rests?: boolean;
  /** How much of the way to its target it turns in this picture, 0 to 1. */
  ease?: number;
}
/** Seconds until the ore glints in full. */
const GLINT_S = 0.6;
const NONE: MiningSceneState = { beams: [], rocks: [] };

/** Everything that mining shows in space: the beam, the rock that it cuts and breaks, the ore that
 * floats out, and the crates that some rocks hide. Nothing is made before it is needed. */
export function createMining(
  scene: Scene,
  changed: () => void,
  fades?: Parameters<typeof createWorkedRocks>[2],
) {
  let material: StandardMaterial | undefined,
    batch: FeelBatch | undefined,
    root: TransformNode | undefined,
    state = NONE,
    time = 0,
    wasBusy = false;
  const rock = () => (material ??= asteroidMaterial(scene)),
    fx = () =>
      (batch ??= createFeelBatch(
        scene,
        (root ??= new TransformNode("mining-effects", scene)),
        { soft: 420, solid: 96 },
      )),
    rocks = createWorkedRocks(scene, changed, fades),
    beams = createMiningBeams(),
    finds = createFinds(scene, rock, changed),
    tools: AimedTool[] = [],
    muzzles = new Map<string, { x: number; y: number }>(),
    contacts = new Map<
      string,
      { at: number; x: number; y: number; z: number }
    >(),
    from = new Vector3(),
    to = new Vector3(),
    away = new Vector3();
  let bodiesNow = new Map<string, RockBody>(),
    /** The rock whose ore glints, and how much. */
    glints: RockBody | undefined,
    glint = 0;
  return {
    /** First in a picture: the bodies that the environment still draws itself. */
    bodies<T extends RockBody>(
      all: readonly T[],
      next: MiningSceneState | undefined,
      origin: { x: number; y: number },
      dt: number,
      plain: boolean,
    ): readonly T[] {
      state = next ?? NONE;
      time += dt;
      bodiesNow = new Map(
        state.beams.flatMap(({ rockId }) => {
          const body = all.find(({ id }) => id === rockId);
          return body ? [[rockId, body as RockBody] as const] : [];
        }),
      );
      // The ore of the rock that a laser is on glints; with more of them, that of the nearest.
      const lit = [...bodiesNow.values()].sort(
          (a, b) =>
            Math.hypot(a.x - origin.x, a.y - origin.y) -
            Math.hypot(b.x - origin.x, b.y - origin.y),
        )[0],
        same = !!lit && lit.id === glints?.id;
      if (glint > 0 || lit) {
        glint = Math.max(0, Math.min(1, glint + (same ? dt : -dt) / GLINT_S));
        if (same || !glint) glints = lit;
        rockLookOf(scene).setAim(
          (glints?.x ?? 0) - origin.x,
          origin.y - (glints?.y ?? 0),
          1.15 * (glints?.radius ?? 0),
          plain ? 0.4 * glint : glint,
        );
      }
      muzzles.clear();
      tools.length = 0;
      for (const beam of state.beams) {
        if (!muzzles.has(beam.rockId)) muzzles.set(beam.rockId, beam.from);
        tools.push({
          shipId: beam.shipId,
          mountId: beam.mountId,
          target: beam.rock,
        });
      }
      return rocks.update(
        all,
        state.rocks,
        muzzles,
        origin,
        time,
        plain,
        (kind, { body, mineral, last }) => {
          if (plain) return;
          const look = oreLook(mineral),
            hit = contacts.get(
              state.beams.find(({ rockId }) => rockId === body.id)?.id ?? "",
            );
          to.set(
            hit?.x ?? body.x + (last?.x ?? 0),
            hit?.y ?? body.height,
            hit?.z ?? -body.y - (last?.y ?? 0),
          );
          away.set(to.x - body.x, 0, to.z + body.y).normalize();
          if (kind === "cut") {
            // A warhead takes many cells at once, a laser or a round one or two.
            const much = Math.min(3, Math.sqrt((last?.cells ?? 1) / 2));
            beams.burst(
              to,
              away,
              look,
              Math.round(12 * Math.max(1, much)),
              11,
              0.3 * Math.max(1, much * 0.8),
            );
            beams.smoke(
              to,
              away,
              look,
              Math.round(4 * Math.max(1, much)),
              5,
              2.2 * Math.max(1, much * 0.8),
            );
            return;
          }
          for (let i = 0; i < 5; i++) {
            const a = i * 1.257;
            away.set(Math.cos(a), 0, Math.sin(a));
            to.set(
              body.x + away.x * body.radius * 0.4,
              body.height + 0.5,
              -body.y + away.z * body.radius * 0.4,
            );
            beams.burst(to, away, look, 10, 8 + body.radius, 0.36);
            beams.smoke(
              to,
              away,
              look,
              4,
              2.5 + body.radius * 0.35,
              0.9 + body.radius * 0.24,
              2.4,
            );
          }
        },
      );
    },
    shadows: finds.shadows,
    /** For the ships of this picture, which turn their lasers to them. */
    tools: tools as readonly AimedTool[],
    /** Last in a picture. `plain` is the version for little power and for reduced motion. */
    update(
      found: Iterable<Find>,
      origin: { x: number; y: number },
      dt: number,
      pixelsPerM: number,
      plain: boolean,
    ) {
      rocks.zoom(pixelsPerM);
      const on = new Set<string>(),
        scale = Math.min(2.1, Math.max(1, 13 / (pixelsPerM || 13)));
      state.beams.forEach((beam, i) => {
        const tool = tools[i],
          body = bodiesNow.get(beam.rockId);
        if (tool?.muzzle)
          from.set(
            tool.muzzle.x + origin.x,
            tool.muzzle.y,
            tool.muzzle.z - origin.y,
          );
        else from.set(beam.from.x, 2, -beam.from.y);
        let hit = contacts.get(beam.id);
        if (!hit || time - hit.at > 0.08) {
          let x: number, y: number;
          const edge = rocks.contact(
            beam.rockId,
            { x: from.x, y: -from.z },
            beam.rock,
          );
          if (edge) ({ x, y } = edge);
          else {
            const dx = from.x - beam.rock.x,
              dy = -from.z - beam.rock.y,
              k = (0.7 * (body?.radius ?? 3)) / (Math.hypot(dx, dy) || 1);
            x = beam.rock.x + dx * k;
            y = beam.rock.y + dy * k;
          }
          contacts.set(
            beam.id,
            (hit = {
              at: time,
              x,
              y: (body?.height ?? 0) + Math.min(1, 0.12 * (body?.radius ?? 3)),
              z: -y,
            }),
          );
        }
        to.set(hit.x, hit.y, hit.z);
        on.add(beam.id);
        beams.hold(
          beam.id,
          from,
          to,
          laserSize(tool?.component ?? ""),
          oreLook(rocks.oreAt(beam.rockId, beam.rock)),
          dt,
        );
      });
      for (const [id, { at }] of contacts)
        if (time - at > 6) contacts.delete(id);
      beams.keep(on, dt);
      finds.update([...found], origin, time, plain, fx, (x, y, oreRock) =>
        rocks.freshCut(x, y, time, oreRock),
      );
      if (beams.busy) beams.draw(fx(), origin, time, dt, scale, plain);
      const drawn = batch?.flush(time),
        busy = !!drawn && drawn.soft + drawn.solid > 0;
      // A recorded picture may not hold on to what moves.
      if (busy !== wasBusy || (busy && beams.busy) || rocks.busy || glint > 0)
        changed();
      wasBusy = busy;
    },
    dispose() {
      rocks.dispose();
      finds.dispose();
      batch?.dispose();
      root?.dispose();
      material?.dispose();
    },
  };
}
export type { Find, MinedRock };
