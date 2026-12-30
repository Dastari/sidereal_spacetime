import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { APPEAR_MS, createAppearFades, shareOf } from "../appear-fade";
import { renderRootReady } from "../mesh-readiness";
import {
  createRemoteShipExteriors,
  type RemoteExteriorPrototype,
  type RemoteShipExteriorsOptions,
} from "./remote-exteriors";

let engine: NullEngine | undefined;
afterEach(() => engine?.dispose());

/** One ship of another player. It flies 30 m/s to the right, `far` metres below the camera. */
async function setup(options: Partial<RemoteShipExteriorsOptions> = {}) {
  engine = new NullEngine({
    ...{ renderWidth: 1280, renderHeight: 720, textureSize: 512 },
    ...{ deterministicLockstep: false, lockstepMaxSteps: 1 },
  });
  const scene = new Scene(engine),
    camera = new FreeCamera("camera", new Vector3(0, 40, 0), scene),
    fades = createAppearFades(scene),
    listeners = new Set<() => void>();
  let ids = [] as string[],
    epoch = 1,
    now = 0;
  const snapshot = () => ({
    epoch,
    shipMotion: ids.map((shipId) => ({ shipId })),
    shipDescription: ids.map((shipId) => ({
      shipId,
      publishedExteriorAssetId: "prefab:fed.s.wren",
      appearanceRevision: 1n,
    })),
  });
  let rows = snapshot();
  const load = async (): Promise<RemoteExteriorPrototype> => ({
    ...{ key: "hull", exact: true, radius: 8, sources: [], nozzles: [] },
    theme: "federation",
    metrics: { exteriorMeshes: 1, exteriorTriangles: 12, proxyTriangles: 12 },
    instantiate(parent) {
      const [full, proxy] = ["full", "proxy"].map((name) => {
        const node = new TransformNode(name, scene);
        node.parent = parent;
        CreateBox(name, {}, scene).parent = node;
        return node;
      });
      return { full: full!, proxy: proxy! };
    },
    dispose() {},
  });
  const ships = createRemoteShipExteriors(
    scene,
    {
      getSnapshot: () => rows,
      subscribeTable: (_, listener) => (
        listeners.add(listener),
        () => listeners.delete(listener)
      ),
      sampleShip: (id, at = 0) =>
        ids.includes(id)
          ? { x: (at / 1000) * 30, y: 0, heading: 0 }
          : undefined,
    },
    { localShipId: () => undefined, load, ...options },
  );
  const see = (...next: string[]) => {
      ids = next;
      rows = snapshot();
      for (const listener of listeners) listener();
    },
    update = () => ships.update({ x: 0, y: 0 }, now, camera, 720, undefined, 0),
    pass = (ms: number) => {
      for (const end = now + ms; now < end;) {
        now = Math.min(end, now + 50);
        update();
        fades.step(now);
      }
    },
    root = (id = "a") =>
      scene.getTransformNodeByName(`remote-ship-${id}`) ?? undefined,
    share = (id?: string) => {
      root(id)!.computeWorldMatrix();
      return shareOf(root(id)!);
    };
  fades.settle();
  pass(1100);
  see("a");
  await ships.settled();
  update();
  // No time passes meanwhile.
  await vi.waitFor(() => expect(renderRootReady(root()!)).toBe(true), 10_000);
  return {
    ...{ scene, fades, ships, see, pass, root, share, camera },
    leaveSystem() {
      epoch++;
      see();
    },
  };
}

it("a ship out of sight flies on while it fades, and nobody can find it", async () => {
  const { ships, see, pass, root, share } = await setup();
  pass(250);
  expect(share()).toBeCloseTo(0.5, 1);
  pass(1000);
  expect(share()).toBe(1);
  expect(ships.pickBounds("a")).toBeDefined();
  const x = root()!.position.x;
  see();
  pass(250);
  expect(share()).toBeCloseTo(0.5, 1);
  expect(root()!.position.x).toBeCloseTo(x + 7.5, 0);
  expect(ships.pickBounds("a")).toBeUndefined();
  expect(ships.activationTarget("a")).toBeUndefined();
  expect([...ships.hulls()]).toEqual([]);
  expect(ships.count).toBe(0);
  // Back in sight: the same picture turns round.
  const same = root();
  see("a");
  pass(50);
  expect(root()).toBe(same);
  expect(share()).toBeGreaterThan(0.5);
  expect(ships.pickBounds("a")).toBeDefined();
  see();
  pass(APPEAR_MS + 100);
  expect(root()).toBeUndefined();
});

it("offers visible players and station traffic for picking, never own, hidden or departing hulls", async () => {
  const { ships, see, pass } = await setup({
    localShipId: () => "mine",
    hidden: (id) => id === "hidden",
  });
  see("mine", "player", "delivery:load", "shuttle:visit", "hidden");
  pass(1000);
  const seen = () => [...ships.seen()].map((b) => b.shipId);
  expect(seen()).toEqual(["player", "delivery:load", "shuttle:visit"]);
  see("mine", "player");
  pass(50);
  expect(seen()).toEqual(["player"]);
});

it("no fade where it would say something wrong", async () => {
  // Destroyed.
  let wreck = false;
  const lost = await setup({ destroyed: () => wreck });
  lost.pass(1000);
  lost.see();
  wreck = true;
  lost.pass(50);
  expect(lost.root()).toBeUndefined();
  engine!.dispose();
  // On a landing pad, and gone into its hangar.
  const landed = await setup({ heightM: () => 2 });
  landed.pass(50);
  expect(landed.share()).toBe(1);
  landed.see();
  expect(landed.root()).toBeUndefined();
  engine!.dispose();
  // The ship that the player has just left.
  let own: string | undefined = "a";
  const mine = await setup({ localShipId: () => own });
  mine.pass(100);
  own = undefined;
  mine.pass(50);
  expect(mine.root()!.isEnabled()).toBe(true);
  expect(mine.share()).toBe(1);
  engine!.dispose();
  // Another system.
  const away = await setup();
  away.pass(1000);
  away.leaveSystem();
  expect(away.root()).toBeUndefined();
});

it("the simple and the full model take turns without a hole", async () => {
  const { pass, root, camera } = await setup(),
    models = () =>
      root()!
        .getChildren()
        .filter((node) => node.isEnabled())
        .map((node) => {
          (node as TransformNode).computeWorldMatrix(true);
          return { name: node.name, share: shareOf(node as TransformNode) };
        });
  pass(1000);
  expect(models()).toEqual([{ name: "full", share: 1 }]);
  camera.position.y = 500;
  camera.computeWorldMatrix();
  pass(200);
  const both = models();
  expect(both.map(({ name }) => name)).toEqual(["full", "proxy"]);
  expect(both[0]!.share + both[1]!.share).toBe(1);
  expect(both[0]!.share).toBeLessThan(1);
  pass(APPEAR_MS);
  expect(models()).toEqual([{ name: "proxy", share: 1 }]);
});
vi.setConfig({ testTimeout: 20_000 });
