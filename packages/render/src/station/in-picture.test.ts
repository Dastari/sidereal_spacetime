/**
 * The cursor finds only what is in the picture (#916). Every triangle that the
 * scene draws is put into a depth picture here, without any of the code that
 * picks, and a grid of points over it is compared with what the cursor finds.
 * `STATION_POINTS=all` goes over more places, from all sides.
 */
import { readFileSync } from "node:fs";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { stationThingId } from "@sidereal/content/station-things";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { StationWaysDouble } from "@sidereal/sim/station-ways-double";
import { afterAll, describe, expect, it } from "vitest";
import { RPG_BETA } from "../camera";
import {
  stationFurnishDress,
  stationFurnishFixtures,
} from "../station-furnish/furnish";
import { stationFurnishTestKit } from "../station-furnish/furnish-test-kit";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { stationKitLinks } from "../station-ways-kit";
import { createStationInspector } from "./inspect";
import { createStationVessel } from "./vessel";

const ALL = process.env.STATION_POINTS === "all";
const W = 480,
  H = 270,
  STEP = 6;
const kit = createStationKit(
  ["structure", "ways", "docks"].flatMap((group) => {
    const file = readFileSync(
      new URL(
        `../../../../assets/runtime/station/kit-r001/${group}.glb`,
        import.meta.url,
      ),
    );
    return readStationKitFile(
      file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    );
  }),
);
const furnish = stationFurnishTestKit(),
  game = new StationWaysDouble(),
  { ways } = game,
  { plan } = game.station,
  engine = new NullEngine({
    renderWidth: W,
    renderHeight: H,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  }),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
const camera = new ArcRotateCamera(
    "camera",
    0,
    RPG_BETA,
    8 / Math.tan(0.25),
    Vector3.Zero(),
    scene,
  ),
  ship = new TransformNode("ship", scene),
  vessel = createStationVessel(
    scene,
    ship,
    { id: "s", planId: plan.id, planRevision: plan.revision },
    {
      kit,
      localMs: () => Number(game.now) / 1000,
      pieces: {
        dress: stationFurnishDress(furnish),
        fixture: stationFurnishFixtures(furnish),
        link: stationKitLinks(kit),
      },
    },
  );
camera.fov = 0.5;
camera.minZ = 0.5;
camera.maxZ = 500;
const canvas = {
  dataset: {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }),
  addEventListener() {},
  removeEventListener() {},
} as unknown as HTMLCanvasElement;
let deckId = "";
const inspector = createStationInspector(scene, canvas, ship, {
  vessel: () => vessel,
  deckId: () => deckId,
  drones: { cursor: () => undefined, parts: () => undefined },
  crew: () => undefined,
  machines: () => [],
  blocked: () => false,
  offers: () => true,
  onLost() {},
  onChange() {},
});
afterAll(() => {
  inspector.dispose();
  vessel.dispose();
  engine.dispose();
});

/** Metres from the camera to the nearest triangle at each pixel. */
class DepthPicture {
  readonly depth = new Float32Array(W * H).fill(Infinity);
  add(
    positions: ArrayLike<number>,
    indices: ArrayLike<number>,
    world: Matrix,
    twoSided: boolean,
  ) {
    const m = world.multiply(scene.getTransformMatrix()).m,
      n = positions.length / 3,
      out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = positions[i * 3]!,
        y = positions[i * 3 + 1]!,
        z = positions[i * 3 + 2]!,
        w = x * m[3]! + y * m[7]! + z * m[11]! + m[15]!;
      out[i * 3] =
        (((x * m[0]! + y * m[4]! + z * m[8]! + m[12]!) / w + 1) / 2) * W;
      out[i * 3 + 1] =
        ((1 - (x * m[1]! + y * m[5]! + z * m[9]! + m[13]!) / w) / 2) * H;
      out[i * 3 + 2] = w;
    }
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i]! * 3,
        b = indices[i + 1]! * 3,
        c = indices[i + 2]! * 3,
        [ax, ay, aw] = [out[a]!, out[a + 1]!, out[a + 2]!],
        [bx, by, bw] = [out[b]!, out[b + 1]!, out[b + 2]!],
        [cx, cy, cw] = [out[c]!, out[c + 1]!, out[c + 2]!];
      if (aw < 0.5 || bw < 0.5 || cw < 0.5) continue;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (!area || (!twoSided && area > 0 === FRONT)) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)),
        x1 = Math.min(W - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)),
        y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)),
        y1 = Math.min(H - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5,
            py = y + 0.5,
            u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area,
            v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area,
            t = 1 - u - v;
          if (u < 0 || v < 0 || t < 0) continue;
          const w = 1 / (u / aw + v / bw + t / cw);
          if (w < this.depth[y * W + x]!) this.depth[y * W + x] = w;
        }
    }
  }
}
/** Which way round a triangle that faces the camera is drawn on the screen. */
const FRONT = false;

const solid = (mesh: AbstractMesh) =>
  mesh.isEnabled() &&
  mesh.isVisible &&
  mesh.getTotalVertices() > 0 &&
  (mesh.layerMask & camera.layerMask) !== 0 &&
  !mesh.material?.needAlphaBlendingForMesh(mesh);

let visits = 0;
function stand(deck: number, x: number, y: number, side: number) {
  game.add("me", deck, x, y);
  visits++;
  deckId = stationDeckId("s", deck);
  camera.alpha = side;
  const floor = (deck - ways.zeroDeck) * plan.deckPitchM;
  camera.target.copyFromFloats(x, floor + 0.9, -y);
  camera.getViewMatrix(true);
  camera.getProjectionMatrix(true);
  const displayed = { localX: x, localY: y, heading: 0 };
  for (let i = 0; i < 3; i++) {
    const state = {
      constructionDeckId: deckId,
      ...displayed,
      stationWays: { visit: `me/s/${visits}`, deck, ...game.rows() },
    };
    vessel.begin(state, displayed, 0.3);
    vessel.standing(displayed);
    vessel.update(state, displayed, camera, i ? 0.3 : Infinity);
  }
  while (!vessel.station.thingsReady(50));
  scene.render();
  const picture = new DepthPicture();
  for (const mesh of scene.meshes) {
    if (!solid(mesh)) continue;
    const world = mesh.computeWorldMatrix(true);
    const p = mesh.getVerticesData("position")!,
      indices = mesh.getIndices()!;
    picture.add(p, indices, world, mesh.material?.backFaceCulling === false);
  }
  return picture;
}
/** The same picture for one thing alone. */
const alone = new Map<string, DepthPicture>();
function shapeOf(id: string) {
  let picture = alone.get(id);
  if (picture) return picture;
  alone.set(id, (picture = new DepthPicture()));
  const seen = vessel.station.thing(id);
  if (!seen) return picture;
  const { thing, shape, elevationM } = seen,
    world = Matrix.RotationY(thing.turn);
  world.setTranslationFromFloats(
    thing.at[0],
    elevationM + thing.at[2],
    -thing.at[1],
  );
  picture.add(shape.positions, shape.indices, world, true);
  return picture;
}

/** What is drawn at a pixel stands within something that is more than the shape
 * which is outlined: the cabin and the pit of a lift, the leaves of a fern. */
function inBox(id: string, x: number, y: number, picture: DepthPicture) {
  const seen = vessel.station.thing(id);
  if (
    !seen ||
    (seen.thing.sort !== "link" &&
      seen.shape.max.some((v, k) => v - seen.shape.min[k]! > 1.3))
  )
    return false;
  const ray = scene.createPickingRay(
      x + 0.5,
      y + 0.5,
      Matrix.Identity(),
      camera,
    ),
    { min, max } = seen.shape,
    straight = Vector3.Dot(ray.direction, camera.getForwardRay().direction),
    c = Math.cos(seen.thing.turn),
    s = Math.sin(seen.thing.turn);
  // Leaves and joints are thinner than a pixel, so its neighbours count too.
  return [-2, -1, 0, 1, 2].some((down) =>
    [-2, -1, 0, 1, 2].some((right) => {
      const far = picture.depth[(y + down) * W + x + right]!;
      if (far === Infinity) return false;
      const at = camera.globalPosition.add(ray.direction.scale(far / straight)),
        [dx, dy] = [at.x - seen.thing.at[0], -at.z - seen.thing.at[1]],
        place = [
          dx * c + dy * s,
          at.y - seen.elevationM - seen.thing.at[2],
          dx * s - dy * c,
        ];
      return place.every(
        (v, k) =>
          v > min[k]! - (k === 1 && seen.thing.sort === "link" ? 5 : 0.2) &&
          v < max[k]! + 0.2,
      );
    }),
  );
}
function wrong(picture: DepthPicture) {
  alone.clear();
  const found = new Set<string>(),
    out: string[] = [];
  for (let y = STEP; y < H - 1; y += STEP)
    for (let x = STEP; x < W - 1; x += STEP) {
      const id = inspector.pick({ clientX: x + 0.5, clientY: y + 0.5 });
      if (!id) continue;
      found.add(id);
      const own = shapeOf(id).depth;
      let best = inBox(id, x, y, picture) ? 0 : Infinity;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const at = (y + dy) * W + x + dx;
          if (own[at]! < Infinity)
            best = Math.min(best, own[at]! - picture.depth[at]!);
        }
      // As deep as the wall that a door is a part of.
      if (!(best < 0.5))
        out.push(
          `${id} at ${x},${y}: ${best === Infinity ? "nothing of it is there" : `${best.toFixed(2)} m behind`}`,
        );
    }
  return { out, found };
}

const QUARTERS = ALL
  ? [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]
  : [0.5, 0.85, 1.5];
const middleOf = (id: string) => {
  const { polygon, deck } = game.station.rooms.get(id)!;
  return [
    deck,
    polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length,
    polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length,
  ] as const;
};
type Place = [name: string, deck: number, x: number, y: number];
const PLACES: Place[] = [
  // The place of the report: the hall two storeys high shows below.
  ["the way to the Spectator gallery", 3, 134, 50],
  ["the lobby of the Proving Ground", 2, 134, 57],
  ["the Atrium", 2, 134, 95],
  ...(["security", "general"] as const).map((id): Place => [
    id,
    ...middleOf(id),
  ]),
];
describe("the cursor on a station", { timeout: 60_000 }, () => {
  it.each(PLACES)("finds only what is in the picture: %s", (_, deck, x, y) => {
    for (const side of QUARTERS) {
      const { out, found } = wrong(stand(deck, x, y, side * Math.PI));
      expect(found.size).toBeGreaterThan(3);
      expect(out).toEqual([]);
    }
  });
});
