// @vitest-environment node
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { Solid, type Box } from "./crate-lid";
import { offerPieces, openPiece, rangesWithin, type Piece } from "./open-piece";
import { openings } from "./openings";
import { STATION_LOCKERS } from "./station/lockers";
import { CUPBOARDS } from "./ship-cupboards";

let scene: Scene;
afterEach(() => scene.getEngine().dispose());
const GREY = [0.5, 0.5, 0.5];
function drawn(...boxes: Box[]) {
  scene = new Scene(new NullEngine());
  const parent = new TransformNode("ship", scene),
    solid = new Solid(),
    mesh = new Mesh("furniture", scene);
  for (const box of boxes) solid.box(box, GREY);
  solid.data().applyToMesh(mesh, true);
  mesh.parent = parent;
  return { parent, mesh };
}
/** Triangles with a surface. */
const seen = (mesh: Mesh) => {
  const list = mesh.getIndices()!;
  let count = 0;
  for (let i = 0; i < list.length; i += 3) if (list[i] !== list[i + 1]) count++;
  return count;
};
const NEAR = { at: new Vector3(0, 0.8, 0.3), from: new Vector3(0, 0, 1) };
/** Puts it on offer, asks for it as hands do, and lets the time run. */
function handsAt(
  piece: Piece,
  { parent, mesh }: ReturnType<typeof drawn>,
  where = NEAR,
) {
  const places = [{ piece, parent, place: Matrix.Identity() }],
    all = [{ indexStart: 0, indexCount: mesh.getTotalIndices() }],
    offered = offerPieces(
      scene,
      () => places,
      (one, at, from, finish) =>
        openPiece(
          { ...one, sources: [{ mesh, ranges: all }], at, from },
          finish,
        ),
    );
  const here = openings(scene).open(where.at, where.from);
  scene.getEngine().getDeltaTime = () => 100;
  const run = (steps: number) => {
    for (let i = 0; i < steps; i++)
      scene.onBeforeRenderObservable.notifyObservers(scene);
    for (const node of scene.transformNodes) node.computeWorldMatrix(true);
  };
  run(8);
  return { here, run, offered };
}
const leaf = () => scene.getTransformNodeByName("open-piece-leaf")!;

it("opens the lid of an old crate away from the body, and leaves the closed one as it was", () => {
  const crate = drawn(
      [-0.25, 0, -0.25, 0.25, 0.46, 0.25],
      // A handle on its top and a latch on its front.
      [-0.1, 0.45, -0.02, 0.1, 0.5, 0.02],
      [-0.05, 0.3, 0.24, 0.05, 0.4, 0.26],
    ),
    before = seen(crate.mesh);
  const { here, run, offered } = handsAt(
    CUPBOARDS["cargo.standard.medium"]!,
    crate,
  );
  expect(here!.opening.part()).toBe(1);
  expect(here!.opening.way).toBe("lid");
  expect(seen(crate.mesh)).toBe(0);
  // The top with its handle stands up at the far edge.
  expect(leaf().position.z).toBeCloseTo(-0.2);
  expect(leaf().rotation.x).toBeLessThan(-1.4);
  const [lid] = leaf().getChildMeshes();
  expect(lid!.getTotalIndices() / 3).toBeGreaterThan(12);
  here!.release();
  run(8);
  expect(seen(crate.mesh)).toBe(before);
  expect(leaf()).toBeNull();
  offered.dispose();
});

it("opens only the door of a locker that the hands are at", () => {
  const row = drawn(
    [-1, 0.08, -0.3, 1, 2, 0.27],
    ...[0, 1, 2, 3].map((i): Box => {
      const x = -0.972 + i * 0.49;
      return [x, 0.13, 0.265, x + 0.454, 1.95, 0.298];
    }),
  );
  const { here } = handsAt(STATION_LOCKERS["locker.row.2"]!, row, {
    at: new Vector3(0.7, 0.9, 0.2),
    from: new Vector3(0.7, 0, 0.9),
  });
  const { min, max } = here!.opening.hollow;
  expect(min[0]).toBeGreaterThan(0.49);
  expect(max[0]).toBeLessThan(0.96);
  // Aside along the front, by its own width.
  expect(leaf().position.x).toBeCloseTo(0.498 - 0.454);
  const doors = scene.transformNodes.filter((n) => n.name === leaf().name);
  expect(doors).toHaveLength(1);
});

it("pulls out the upper drawer of a bench", () => {
  const front = (y0: number, y1: number): Box => [
    -0.48,
    y0,
    0.265,
    -0.04,
    y1,
    0.3,
  ];
  const bench = drawn(
    [-0.5, 0.07, -0.31, 0.5, 0.83, 0.27],
    front(0.11, 0.38),
    front(0.395, 0.6),
    front(0.62, 0.8),
  );
  handsAt(CUPBOARDS["cabin.workbench"]!, bench);
  expect(leaf().position.z).toBeGreaterThan(0.2);
  expect(leaf().getChildMeshes()[0]!.getTotalIndices() / 3).toBe(12);
});

it("opens a hatch in the tank that is nearest to the hands, beside the post before it", () => {
  const tank = drawn([0.36, 0, 0.4, 0.44, 1.5, 0.48]),
    solid = new Solid();
  solid.box([0.36, 0, 0.4, 0.44, 1.5, 0.48], GREY);
  for (const x of [-0.4, 0.4])
    for (let i = 0; i < 16; i++) {
      const [a, b] = [i, i + 1].map((n) => (n * Math.PI) / 8) as [
          number,
          number,
        ],
        at = (turn: number, y: number, r = 0.35) => {
          const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
          return [x + r * sin, y, r * cos, sin, 0, cos, ...GREY, 1, 0, 0];
        };
      solid.triangle(at(a, 0.1), at(b, 0.1), at(b, 1.3));
      solid.triangle(at(a, 0.1), at(b, 1.3), at(a, 1.3));
      solid.triangle(at(a, 1.3), at(b, 1.3), at(a, 1.3, 0));
    }
  solid.data().applyToMesh(tank.mesh, true);
  const { here } = handsAt(
    { ...CUPBOARDS["fuel-tank.canister"]!, w: 1.9 },
    tank,
    {
      at: new Vector3(0.5, 0.95, 0.4),
      from: new Vector3(0.4, 0, 1),
    },
  );
  const { min, max } = here!.opening.hollow;
  // Its leaf goes away from the other tank, and the hole is at the height of the hands.
  expect(leaf().getAbsolutePosition().x).toBeGreaterThan(0.75);
  expect(min[1]).toBeGreaterThan(0.6);
  expect(max[1]).toBeLessThan(1.1);
  // And that is where the hands go, not to the middle between the tanks.
  const hands = Vector3.TransformCoordinates(
    Vector3.FromArray(here!.opening.hands!),
    here!.opening.frame(),
  );
  expect(hands.x).toBeGreaterThan(0.4);
  expect(hands.x).toBeLessThan(0.75);
  expect(hands.z).toBeGreaterThan(0.2);
  expect(hands.y).toBeCloseTo((min[1] + max[1]) / 2, 1);
  expect(max[0] - min[0]).toBeLessThan(0.3);
});

it("finds a piece in a batch that knows nothing of pieces", () => {
  const { mesh } = drawn([-1, 0, -1, 1, 1, 1], [4, 0, 4, 5, 1, 5]);
  const [range, ...more] = rangesWithin(
    mesh,
    Matrix.Identity(),
    [3.9, -0.1, 3.9, 5.1, 1.1, 5.1],
  );
  expect(more).toEqual([]);
  expect(range).toEqual({ indexStart: 36, indexCount: 36 });
});
