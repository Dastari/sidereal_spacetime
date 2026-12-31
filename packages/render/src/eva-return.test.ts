import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { createEvaReturn, warmPreparedShip } from "./eva-return";
import { notifyFramePassed } from "./mesh-readiness";

const source = {
  instanceId: "owner",
  deckId: "main",
  documentJson: "original",
  furnishingRevision: 1n,
  furnishingsJson: "{}",
};

function launch() {
  vi.useFakeTimers();
  const slot = createEvaReturn<{ dispose: () => void }>();
  const view = { dispose: vi.fn() };
  slot.park(source, view);
  return { slot, view };
}

afterEach(() => vi.useRealTimers());

it("keeps the parked own ship without timing out while retained and hands it back once", () => {
  const { slot, view } = launch();
  slot.retainOnly("owner");
  vi.advanceTimersByTime(600_000);
  expect(slot.readyFor("owner")).toBe(true);
  expect(slot.has(source, "owner")).toBe(true);
  expect(slot.take({ ...source }, "owner")).toBe(view);
  expect(slot.readyFor("owner")).toBe(false);
  expect(slot.take(source, "owner")).toBeUndefined();
  expect(view.dispose).not.toHaveBeenCalled();
});

it.each([
  { deckId: "upper" },
  { instanceId: "away" },
  { documentJson: "changed" },
  { furnishingsJson: "changed" },
  { furnishingRevision: 2n },
])("discards changed assemblies %#", (patch) => {
  const { slot, view } = launch();
  expect(slot.take({ ...source, ...patch }, "owner")).toBeUndefined();
  expect(slot.take(source, "owner")).toBeUndefined();
  expect(view.dispose).toHaveBeenCalledOnce();
});

it("releases the hidden ship when ownership is lost, the world closes or memory limit drops it", () => {
  for (const reason of ["ownership", "dispose", "far", "visitor"]) {
    const { slot, view } = launch();
    if (reason === "ownership") slot.retainOnly(undefined);
    if (reason === "dispose") slot.clear();
    if (reason === "far") slot.want(undefined);
    if (reason === "visitor")
      expect(slot.take(source, undefined)).toBeUndefined();
    expect(slot.take(source, "owner")).toBeUndefined();
    slot.clear();
    expect(view.dispose).toHaveBeenCalledOnce();
  }
});

it("prepares the own ship on demand, keeps it while begin is false, and wakes in-flight slices immediately on claim", async () => {
  let resolveLoad!: (value: { dispose: () => void }) => void;
  let urgentCheck: (() => boolean) | undefined;
  const woke = vi.fn();
  const load = vi.fn(
    (
      _src,
      control: { urgent(): boolean; onUrgent(fn: () => void): () => void },
    ) => {
      urgentCheck = control.urgent;
      control.onUrgent(woke);
      return new Promise<{ dispose: () => void }>((r) => {
        resolveLoad = r;
      });
    },
  );
  const slot = createEvaReturn<{ dispose: () => void }>({ load });

  // begin=false does not start loading when empty
  slot.want({ source, ownerShipId: "owner", begin: false });
  expect(load).not.toHaveBeenCalled();

  // begin=true starts quiet sliced loading
  slot.want({ source, ownerShipId: "owner", begin: true });
  expect(load).toHaveBeenCalledTimes(1);
  expect(urgentCheck?.()).toBe(false);
  expect(woke).not.toHaveBeenCalled();
  expect(slot.readyFor("owner")).toBe(false);

  // Claiming while in-flight hands over the promise, flips urgent=true and wakes immediately
  const claimed = slot.claim(source, "owner");
  expect(claimed?.loaded).toBe(false);
  expect(urgentCheck?.()).toBe(true);
  expect(woke).toHaveBeenCalledTimes(1);

  const built = { dispose: vi.fn() };
  resolveLoad(built);
  expect(await claimed!.ready).toBe(built);
  expect(built.dispose).not.toHaveBeenCalled();

  // Visitor / mismatched owner never starts loading
  slot.want({ source, ownerShipId: "stranger", begin: true });
  expect(load).toHaveBeenCalledTimes(1);
});

it("keeps a parked own ship intact when claim is called for a station (no construction)", () => {
  const { slot, view } = launch();
  expect(slot.claim(undefined, undefined)).toBeUndefined();
  expect(slot.readyFor("owner")).toBe(true);
  expect(view.dispose).not.toHaveBeenCalled();
  expect(slot.claim(source, "owner")?.loaded).toBe(true);
});

it("warms a hidden ship with each of the lamps that will reach a mesh, and with each once", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("ship", scene),
    machine = CreateBox("machine", {}, scene);
  machine.parent = root;
  machine.material = new StandardMaterial("paint", scene);
  new HemisphericLight("ceiling", Vector3.Up(), scene);
  const lamp = (name: string) => {
    const light = new PointLight(name, Vector3.Zero(), scene);
    light.parent = root;
    return light;
  };
  const near = lamp("near");
  near.includedOnlyMeshes = [machine];
  lamp("elsewhere").includedOnlyMeshes = [CreateBox("other", {}, scene)];
  root.setEnabled(false);
  const lamps = () =>
    Object.entries(machine.subMeshes[0]!.materialDefines ?? {}).filter(
      ([name, on]) => on && /^LIGHT\d$/.test(name),
    ).length;
  const isReady = machine.isReady.bind(machine);
  let warmed = 0;
  const frames = setInterval(() => notifyFramePassed(scene), 1);
  // It was looked at in the dark before.
  while (!machine.isReady(true)) await new Promise((done) => setTimeout(done));
  expect(lamps()).toBe(1);
  vi.spyOn(machine, "isReady").mockImplementation((all) => {
    const ready = isReady(all);
    warmed = lamps();
    return ready;
  });
  await warmPreparedShip(scene, root, () => true);
  clearInterval(frames);
  expect(warmed).toBe(2);
  expect(machine.lightSources.map((light) => light.name)).toEqual(["ceiling"]);
  engine.dispose();
});
