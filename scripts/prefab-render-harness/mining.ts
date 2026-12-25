/**
 * Review of mining in space with the real game renderer: every vein, the floating ore, the crate, and
 * a ship that cuts a rock until it breaks. No server; the rows are written here.
 *   ?prefab=ind.m.mule-plan&w=1280&h=720
 *   __mining.bodies = [...]; __mining.camera = {at: [x, y, height], radius, beta, alpha}
 *   __mining.course(t) sets one moment of the ship that mines; `__mining.plain` is the plain version.
 */
import { createWorld, type SceneState } from "@sidereal/render";
import type { Scene } from "@babylonjs/core/scene";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { shipToWorld } from "@sidereal/sim/eva";
import { miningLasers, miningPiecePosition } from "@sidereal/sim/mining";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";

const q = new URLSearchParams(location.search),
  canvas = document.getElementById("view") as HTMLCanvasElement,
  page = window as unknown as Record<string, unknown>;
canvas.width = Number(q.get("w")) || innerWidth;
canvas.height = Number(q.get("h")) || innerHeight;
canvas.style.width = `${canvas.width}px`;
canvas.style.height = `${canvas.height}px`;

type Body = NonNullable<SceneState["bodies"]>[number];
type Pile = NonNullable<SceneState["salvagePiles"]>[number];
export const reviewRock = (
  id: string,
  x: number,
  y: number,
  radius: number,
  appearance: string,
  seed = 1,
): Body => ({
  id,
  x,
  y,
  radius,
  appearance,
  seed,
  kind: "asteroid",
  vx: 0,
  vy: 0,
  heading: 0,
  omega: 0,
  height: 0,
});

async function main() {
  const doc = prefabById(q.get("prefab") ?? "ind.m.mule-plan")!,
    ship = prefabConstructionDocument(doc, defaultPrefabComponentCatalog()),
    lasers = miningLasers(doc);
  let scene: Scene;
  const mining = {
    bodies: [] as Body[],
    piles: [] as Pile[],
    beams: [] as NonNullable<SceneState["mining"]>["beams"],
    rocks: [] as NonNullable<SceneState["mining"]>["rocks"],
    ship: { x: 0, y: 0, heading: 0 },
    plain: false,
    camera: { at: [0, 0, 0], radius: 60, beta: 0.5, alpha: -Math.PI / 2 },
    lasers,
    show() {
      const { x, y, heading } = mining.ship;
      Object.assign(state, {
        x,
        y,
        heading,
        reducedMotion: mining.plain,
        salvagePiles: mining.piles,
        mountShipId: "own",
        mining: { beams: mining.beams, rocks: mining.rocks },
      });
      world.update({ ...state });
    },
    /** `look`: the ore. The rock goes from whole to nothing in `end` seconds. */
    course(t: number, look = "crystal", end = 8.4, seed = 1, cuts = 8) {
      const rock = reviewRock("rock", 6, 34, 7.5, look, seed),
        begin = 1.2,
        done = Math.max(
          0,
          Math.min(cuts, Math.floor(((t - begin) / (end - begin)) * cuts)),
        ),
        on = t >= begin && done < cuts;
      mining.ship = {
        x: -9 + 3.2 * Math.min(1, t / 9),
        y: 2 + 2.4 * Math.sin(Math.min(1, t / 7) * 1.57),
        heading: -0.12 + 0.05 * Math.sin(t * 0.5),
      };
      mining.bodies = [
        ...(done < cuts ? [rock] : []),
        reviewRock("a", -27, 33, 4.2, "iron", 5),
        reviewRock("b", 32, 21, 5, "copper", 3),
        reviewRock("c", 29, 48, 3.4, "titanium", 9),
        reviewRock("d", -17, 53, 5.5, "none", 6),
      ];
      mining.rocks =
        done < cuts
          ? [{ id: "rock", left: (cuts - done) * 5, total: cuts * 5 }]
          : [];
      mining.beams = on
        ? lasers.map(({ mountId, at }) => {
            const [x, y] = shipToWorld(mining.ship, at);
            return {
              id: mountId,
              shipId: "own",
              mountId,
              rockId: "rock",
              rock: { x: rock.x, y: rock.y },
              from: { x, y },
            };
          })
        : [];
      mining.piles = Array.from({ length: done }, (_, i) => ({
        id: `piece-${i}`,
        ...miningPiecePosition(rock, mining.ship, i),
        theme: look,
        debris: "hull:2",
        find: "ore" as const,
      }));
      mining.show();
    },
  };
  const world = await createWorld(canvas, () => {}, {
    sharedWorld: { bodies: () => mining.bodies },
    construction: {
      instanceId: ship.layout.id,
      documentJson: JSON.stringify(ship),
      deckId: "deck-0",
    },
    onScene: (s) => {
      page.__scene = scene = s;
    },
    onLoadError: (m) => (page.__error = m),
    blocksCameraInput: () => true,
    onFrameCamera: (camera) => {
      const { at, radius, beta, alpha } = mining.camera,
        { x, y } = mining.ship;
      camera.target.set(at[0]! - x, at[2]!, y - at[1]!);
      Object.assign(camera, { radius, beta, alpha });
    },
  });
  const state: SceneState = {
    heading: 0,
    x: 0,
    y: 0,
    localX: 0,
    localY: 0,
    interior: false,
    seated: true,
    grid: false,
    inspect: false,
  };
  page.__mining = mining;
  mining.show();
  await scene!.whenReadyAsync();
  page.__ready = true;
}
main().catch((error) => (page.__error = String(error?.stack ?? error)));
