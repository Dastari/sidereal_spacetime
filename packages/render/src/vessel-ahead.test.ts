import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { createVesselAhead } from "./vessel-ahead";

function setup() {
  const scene = new Scene(new NullEngine());
  const asked: { input: string; done: () => void; fail: () => void }[] = [];
  const discard = vi.fn((value: { root: TransformNode }) =>
    value.root.dispose(),
  );
  const ahead = createVesselAhead<string, { root: TransformNode; of: string }>({
    key: (input) => input,
    root: () => new TransformNode("ahead", scene),
    load: (input, root) =>
      new Promise((resolve, reject) =>
        asked.push({
          input,
          done: () => resolve({ root, of: input }),
          fail: () => reject(Error("no file")),
        }),
      ),
    discard,
  });
  return { scene, asked, discard, ahead };
}
const settle = () => new Promise((done) => setTimeout(done));
afterEach(() => void vi.restoreAllMocks());

it("loads the place behind the hatch once and hands it over once", async () => {
  const { asked, ahead, discard } = setup();
  ahead.want("station");
  ahead.want("station");
  expect(asked.length).toBe(1);
  expect(ahead.value).toBeUndefined();
  asked[0]!.done();
  await settle();
  expect(ahead.value?.of).toBe("station");
  const taken = ahead.take("station")!;
  expect(taken.loaded).toBe(true);
  expect((await taken.ready).of).toBe("station");
  expect(ahead.take("station")).toBeUndefined();
  ahead.want(undefined);
  expect(discard).not.toHaveBeenCalled();
});

it("hands over what is still loading, and nothing but what is asked for", async () => {
  const { asked, ahead } = setup();
  ahead.want("station");
  expect(ahead.take("another")).toBeUndefined();
  const taken = ahead.take("station")!;
  expect(taken.loaded).toBe(false);
  asked[0]!.done();
  expect((await taken.ready).of).toBe("station");
});

it("keeps the vessel just left while it is wanted, and starts nothing far from the hatch", () => {
  const { scene, asked, ahead, discard } = setup();
  ahead.want("ship", false);
  expect(asked.length).toBe(0);
  const root = new TransformNode("ship", scene);
  ahead.park("ship", { root, of: "ship" });
  ahead.want("ship", false);
  expect(ahead.holds("ship")).toBe(true);
  // The ship was refitted meanwhile.
  ahead.want("ship, refitted", false);
  expect(discard).toHaveBeenCalledOnce();
  expect(root.isDisposed()).toBe(true);
  expect(asked.length).toBe(0);
});

it("throws away what comes too late", async () => {
  const { asked, ahead, discard } = setup();
  ahead.want("station");
  ahead.want(undefined);
  asked[0]!.done();
  await settle();
  expect(discard).toHaveBeenCalledOnce();
  expect(ahead.value).toBeUndefined();
});

it("does not try again and again after a fault", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { asked, ahead } = setup();
  ahead.want("station");
  asked[0]!.fail();
  await settle();
  ahead.want("station");
  expect(asked.length).toBe(1);
  expect(warn).toHaveBeenCalledOnce();
  ahead.want(undefined);
  ahead.want("station");
  expect(asked.length).toBe(2);
});
