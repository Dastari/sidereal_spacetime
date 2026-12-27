import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { Ray } from "@babylonjs/core/Culling/ray";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { lineCrateId } from "@sidereal/content/station-things";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import { createFloor } from "@sidereal/sim/factory-floor";
import { saveLine } from "@sidereal/sim/factory-line";
import * as manufacturing from "@sidereal/content/manufacturing";
import { createFactoryScene } from "./scene";

vi.mock("@sidereal/content/manufacturing", async (load) => {
  const real = await load<typeof manufacturing>();
  return { ...real, sharedCatalog: vi.fn(real.sharedCatalog) };
});

const library = new URL("../../../../assets/art-library/", import.meta.url);

test("a crate on a belt is found and outlined with the look of its goods, whatever its grade (#2381)", async () => {
  const scene = new Scene(new NullEngine());
  scene.useRightHandedSystem = true;
  const layout = {
    ...{ bounds: { x0: 0, y0: 0, x1: 3, y1: 1 } },
    ...{ walls: [], walkways: [], machines: [], tanks: [], stores: [] },
    pieces: [0, 1, 2].map((x) => ({
      ...{ id: "p" + x, kind: "straight", x, y: 0, level: 0, turns: 0 },
    })),
  } as unknown as FactoryLayout;
  const factory = createFactoryScene(
    scene,
    new TransformNode("ship", scene),
    () => 0,
    undefined,
    (path) =>
      "data:model/gltf-binary;base64," +
      readFileSync(new URL(path, library)).toString("base64"),
  );
  // The id of a line that was built holds a colon, and nothing forbids a #.
  const id = "ship-1/built:room#2";
  const crate = async (product: string) => {
    const floor = createFloor(new Map(), layout, {}, {});
    // The far end of the belt: it waits there and stays under the ray.
    const slot = floor.state.belts.loads.length - 1;
    floor.state.belts.loads[slot] = { id: 1, product };
    floor.state.belts.from[slot] = slot;
    const row = {
      ...{ id, instanceId: "ship-1", deckId: "deck-0", designId: "built" },
      ...{ name: "", x: 0, y: 0, mayOrder: false, cratesJson: "{}" },
      layoutJson: JSON.stringify(layout),
      ...{ stateJson: saveLine(floor), stockJson: "{}", savedMicros: 0n },
    };
    return vi.waitFor(
      () => {
        factory.update([row], 0.01, 0);
        const hit = factory.pickBeltOrCrate(
          new Ray(new Vector3(2.7, 5, -0.5), Vector3.Down()),
          10,
        );
        expect(hit).toMatchObject({
          sort: "crate",
          id: lineCrateId(id, slot, product),
        });
        const model = factory.beltOrCrateModel(
          "crate",
          hit!.id,
          Matrix.Identity(),
        );
        expect(model).toBeDefined();
        return model!.parts[0]!.positions.length;
      },
      { timeout: 5_000 },
    );
  };
  const plain = await crate("iron-ingot");
  expect(await crate("iron-ingot#G2")).toBe(plain);
  expect(await crate("iron-ingot#G3")).toBe(plain);
  expect(await crate("no-model-of-its-own")).not.toBe(plain);
  factory.dispose();
}, 30_000);

test("a place without lines builds no catalogue, and lines come, go and come back (#2436)", () => {
  const scene = new Scene(new NullEngine()),
    asked = vi.mocked(manufacturing.sharedCatalog).mockClear(),
    height = vi.fn(() => undefined),
    factory = createFactoryScene(
      scene,
      new TransformNode("ship", scene),
      height,
      undefined,
      () => "data:,",
    ),
    layout = {
      ...{ bounds: { x0: 0, y0: 0, x1: 1, y1: 1 }, pieces: [] },
      ...{ walls: [], walkways: [], machines: [], tanks: [], stores: [] },
    } as unknown as FactoryLayout,
    row = {
      ...{ id: "line", instanceId: "ship-1", deckId: "deck-0" },
      ...{ designId: "built", name: "", x: 0, y: 0, mayOrder: false },
      ...{ cratesJson: "{}", stockJson: "{}", savedMicros: 0n },
      layoutJson: JSON.stringify(layout),
      stateJson: saveLine(createFloor(new Map(), layout, {}, {})),
    };
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const rows of [undefined, []]) factory.update(rows, 0.02, 0);
  expect(asked).not.toHaveBeenCalled();
  // The catalogue is not there yet: the frame goes on without the line.
  asked.mockReturnValueOnce(undefined);
  factory.update([row], 0.02, 0);
  expect([...factory.lines().keys()]).toEqual([]);
  factory.update([row], 0.02, 0);
  expect([...factory.lines().keys()]).toEqual(["line"]);
  factory.update([], 0.02, 0);
  expect([...factory.lines().keys()]).toEqual([]);
  factory.update([row], 0.02, 0);
  expect([...factory.lines().keys()]).toEqual(["line"]);
  factory.dispose();
});
