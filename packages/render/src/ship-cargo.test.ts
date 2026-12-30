import {
  CARGO_CONTAINER_SIZE_CLASSES,
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { createObjectPresentation } from "./object-presentation";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { readFileSync } from "node:fs";
import farHashes from "./freight-far-hashes.json";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { afterEach, expect, it, vi } from "vitest";
import { createShipCargo, type ShipCargoPlacement } from "./ship-cargo";
import { loadHandover } from "./load-handover";
import { createConstructionLighting } from "./construction-instance";

const bytes = (url: string) =>
  new Uint8Array(
    readFileSync(
      new URL("../../../assets/runtime/" + url.slice(8), import.meta.url),
    ),
  );
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
/** Longer than a crate that has left the deck is drawn on for whoever lifts it. */
function later(update: () => void) {
  const now = performance.now() + 100;
  vi.spyOn(performance, "now").mockReturnValue(now);
  update();
  vi.mocked(performance.now).mockRestore();
}
const row: ShipCargoPlacement = {
  id: "alpha",
  deckId: "main",
  shipId: "wren",
  x: 1,
  y: 1,
  quarterTurns: 0,
  sizeClass: "cargo-crate-medium",
  revision: 1n,
};

function fixture(prefab = false) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const vessel = new TransformNode("vessel", scene),
    lighting = createConstructionLighting(scene, []);
  const doc = prefab ? prefabById("fed.s.wren")! : undefined;
  const changed = vi.fn();
  const cargo = createShipCargo(
    scene,
    vessel,
    { shipId: "wren", deckId: "main", floor: prefab ? 0.1875 : 3.1875, doc },
    { loaded: lighting.addActor, changed },
  );
  const fetchFile = vi.fn(async (url: string) => new Response(bytes(url)));
  vi.stubGlobal("fetch", fetchFile);
  cleanup.push(() => {
    cargo.dispose();
    scene.dispose();
    engine.dispose();
  });
  const meshes = () =>
    vessel
      .getChildMeshes()
      .filter(
        (m): m is Mesh => m instanceof Mesh && m.metadata?.role === "cargo",
      );
  const bounds = (id: string) => {
    const min = new Vector3(Infinity, Infinity, Infinity),
      max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const mesh of meshes()) {
      if (!mesh.metadata.shipCargoIds.includes(id)) continue;
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      min.minimizeInPlace(box.minimumWorld);
      max.maximizeInPlace(box.maximumWorld);
    }
    return {
      min,
      max,
      center: min.add(max).scale(0.5),
      size: max.subtract(min),
    };
  };
  return {
    cargo,
    scene,
    lighting,
    vessel,
    doc,
    meshes,
    bounds,
    fetchFile,
    changed,
  };
}

it("loads one real Blender GLB per class, mounts all four shapes within their rotated footprints and preserves deck height", async () => {
  const { cargo, meshes, bounds, fetchFile, scene, lighting, vessel } =
    fixture();
  const rows = [
    row,
    { ...row, id: "small", x: 3, sizeClass: "cargo-crate-small" },
    { ...row, id: "large", x: 4, sizeClass: "cargo-crate-large" },
    { ...row, id: "locker", x: 7, sizeClass: "cargo-locker-wall" },
  ];
  cargo.update(rows, "main", true);
  await vi.waitFor(
    () =>
      expect(
        new Set(meshes().flatMap((m) => m.metadata.shipCargoIds)).size,
      ).toBe(4),
    { timeout: 5000 },
  );
  // The near and the far version of a crate; a locker has one.
  expect(fetchFile).toHaveBeenCalledTimes(7);
  for (const r of rows) expect(bounds(r.id).min.y).toBeCloseTo(3.1875);
  expect(bounds("alpha").size.x).toBeCloseTo(1.98);
  expect(bounds("small").size.x).toBeLessThan(1);
  expect(bounds("large").size.z).toBeGreaterThan(1);
  expect(bounds("locker").max.z).toBeCloseTo(-1.03);
  expect(bounds("locker").size.y).toBeCloseTo(1.72);
  const casters = lighting.primaryLight.getShadowGenerator()!.getShadowMap()!
    .renderList!;
  expect(casters.length).toBe(meshes().length);
  cargo.update(rows, "main", false);
  expect(meshes().every((m) => !m.isEnabled())).toBe(true);
  cargo.update(rows, "main", true);
  expect(meshes().every((m) => m.isEnabled())).toBe(true);
  vessel.setEnabled(false);
  expect(meshes().every((m) => !m.isEnabled())).toBe(true);
  cargo.update([], "main", true);
  later(() => cargo.update([], "main", true));
  expect(meshes()).toHaveLength(0);
  expect(scene.meshes).toHaveLength(0);
  expect(casters).toHaveLength(0);
});

it("updates thin-instance bounds in place, handles removals and stale revisions, and excludes other decks and ships", async () => {
  const { cargo, meshes, fetchFile, bounds, changed } = fixture();
  const excluded = [
    { ...row, shipId: "elsewhere" },
    { ...row, deckId: "upper" },
    { ...row, x: 15 },
    { ...row, x: NaN },
    { ...row, x: 1.25 },
    { ...row, baseZM: -0.5 },
    { ...row, baseZM: 0.25 },
    { ...row, quarterTurns: 5 },
    { ...row, sizeClass: "bad" },
  ];
  cargo.update(excluded, "main", true);
  expect(fetchFile).not.toHaveBeenCalled();
  const other = { ...row, x: 4, id: "beta" };
  cargo.update([row, other], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  const first = meshes()[0];
  expect(first.thinInstanceCount).toBe(2);
  expect(first.metadata.shipCargoIds).toEqual(["alpha", "beta"]);
  const moved = { ...row, x: 10, quarterTurns: 1, revision: 2n };
  cargo.update([moved], "main", true);
  expect(meshes()[0]).toBe(first);
  // Somebody may be lifting the one that is gone.
  expect(first.metadata.shipCargoIds).toEqual(["alpha", "beta"]);
  later(() => cargo.update([moved], "main", true));
  expect(first.thinInstanceCount).toBe(1);
  expect(bounds("alpha").center.x).toBeCloseTo(10.5);
  expect(bounds("alpha").center.z).toBeCloseTo(-2);
  expect(bounds("alpha").size.z).toBeCloseTo(1.98);
  changed.mockClear();
  cargo.update([row], "main", true);
  expect(changed).not.toHaveBeenCalled();
  expect(bounds("alpha").center.x).toBeCloseTo(10.5);
  expect(fetchFile).toHaveBeenCalledTimes(2);
  cargo.update([moved], "upper", true);
  expect(first.isDisposed()).toBe(true);
});

it("has the model of a crate that comes out of somebody's arms before the arms let go of it", async () => {
  const { cargo, meshes, fetchFile, scene } = fixture();
  cargo.update([], "main", true);
  const arms = loadHandover(scene).bear(
    "crate",
    row.sizeClass,
    () => new Vector3(2, 3, -2),
  );
  cargo.update([row], "main", true);
  expect(arms.target).toBeDefined();
  expect(fetchFile).toHaveBeenCalled();
  expect(arms.ready!()).toBe(false);
  await vi.waitFor(() => expect(arms.ready!()).toBe(true));
  expect(meshes().some((m) => m.isEnabled())).toBe(false);
  arms.release();
  cargo.update([row], "main", true);
  expect(meshes().some((m) => m.isEnabled())).toBe(true);
});

it("maps the lower-left prefab cell to ship-local X and -Z around the hull origin", async () => {
  const { cargo, doc, bounds, meshes } = fixture(true);
  const [ox, oy] = prefabOrigin(doc!);
  const [x, y] = doc!.rooms.find((r) => !r.deck)!.rect.map(Math.floor);
  cargo.update([{ ...row, x, y }], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  const { center, min, size } = bounds(row.id);
  expect(center.x).toBeCloseTo(oy - y - 0.5);
  expect(center.z).toBeCloseTo(ox - x - 1);
  expect(min.y).toBeCloseTo(0.1875);
  expect(size.z).toBeCloseTo(1.98);
});

it("keeps the locker against the rotated edge and rejects an altered prop", async () => {
  const { cargo, meshes, bounds, fetchFile } = fixture();
  const locker = { ...row, sizeClass: "cargo-locker-wall" };
  cargo.update([locker], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  for (const quarterTurns of [1, 2, 3]) {
    cargo.update(
      [{ ...locker, quarterTurns, revision: BigInt(quarterTurns + 1) }],
      "main",
      true,
    );
    const { min, max } = bounds(row.id);
    if (quarterTurns === 1) expect(max.x).toBeCloseTo(1.97);
    if (quarterTurns === 2) expect(min.z).toBeCloseTo(-1.97);
    if (quarterTurns === 3) expect(min.x).toBeCloseTo(1.03);
  }
  expect(fetchFile).toHaveBeenCalledTimes(1);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  fetchFile.mockResolvedValueOnce(new Response("changed"));
  cargo.update([{ ...row, revision: 5n }], "main", true);
  await vi.waitFor(() =>
    expect(warn).toHaveBeenCalledWith(
      "Ship cargo visual unavailable",
      row.sizeClass,
      expect.objectContaining({
        message: expect.stringContaining("Changed cargo prop"),
      }),
    ),
  );
  expect(meshes()).toHaveLength(0);
});

it("aborts late placement loads on vessel teardown without leaving a mesh or root", async () => {
  const { cargo, scene } = fixture();
  let signal: AbortSignal | undefined, finish!: (r: Response) => void;
  vi.stubGlobal("fetch", (_url: string, options: RequestInit) => {
    signal = options.signal!;
    return new Promise<Response>((resolve) => {
      finish = resolve;
    });
  });
  cargo.update([row], "main", true);
  cargo.dispose();
  expect(signal?.aborted).toBe(true);
  finish(new Response(null, { status: 404 }));
  await new Promise((r) => setTimeout(r, 0));
  expect(scene.meshes).toHaveLength(0);
  expect(
    scene.transformNodes.some((n) => n.name.startsWith("ship-cargo:")),
  ).toBe(false);
});

it("previews the exact prop, hides just its accepted ID, and restores the latest projection on cancel", async () => {
  const { cargo, scene, meshes, fetchFile, changed } = fixture();
  const other = { ...row, x: 6, id: "beta" };
  cargo.update([row, other], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  const source = meshes()[0];
  const count = scene.materials.length;
  const target = { ...row, x: 3, y: 7, quarterTurns: 1 };
  expect(cargo.showPreview(target, true)).toBe(true);
  expect(cargo.previewActive).toBe(true);
  expect(source.metadata.shipCargoIds).toEqual(["beta"]);
  const ghost = scene.getMeshByName("cargo-hologram")!;
  const pad = scene.getMeshByName("cargo-footprint")!;
  expect(ghost.isPickable || pad.isPickable).toBe(false);
  expect(ghost.getTotalIndices()).toBe(
    // Only the version that is drawn, near or far.
    meshes().reduce((n, m) => n + m.subMeshes[0]!.indexCount, 0),
  );
  ghost.computeWorldMatrix(true);
  const box = ghost.getBoundingInfo().boundingBox;
  expect(box.centerWorld.x).toBeCloseTo(3.5);
  expect(box.centerWorld.z).toBeCloseTo(-8);
  expect(box.extendSizeWorld.z * 2).toBeCloseTo(1.98);
  expect(box.minimumWorld.y).toBeCloseTo(3.1875);
  changed.mockClear();
  cargo.showPreview({ ...target }, true);
  expect(changed).not.toHaveBeenCalled();
  cargo.showPreview({ ...target, x: 16 }, true);
  expect(pad.material!.depthFunction).toBe(Constants.ALWAYS);
  cargo.showPreview({ ...target, x: 6, y: 1 }, false);
  expect(pad.material!.depthFunction).toBe(Constants.ALWAYS);
  cargo.showPreview(target, true);
  expect(pad.material!.depthFunction).not.toBe(Constants.ALWAYS);
  expect(scene.getMeshByName("cargo-hologram")).toBe(ghost);
  const last = [{ ...row, x: 9, revision: 3n }];
  cargo.update(last, "main", true);
  later(() => cargo.update(last, "main", true));
  expect(source.isEnabled()).toBe(false);
  expect(ghost.isEnabled()).toBe(true);
  cargo.clearPreview();
  expect(ghost.isDisposed() && pad.isDisposed()).toBe(true);
  expect(scene.materials).toHaveLength(count);
  expect(cargo.previewActive).toBe(false);
  expect(source.isEnabled()).toBe(true);
  expect(source.metadata.shipCargoIds).toEqual(["alpha"]);
  source.computeWorldMatrix(true);
  expect(source.getBoundingInfo().boundingBox.centerWorld.x).toBeGreaterThan(9);
  expect(fetchFile).toHaveBeenCalledTimes(2);
});

it("keeps the latest pending placement across async swaps and clears on wrong scope or invalid input", async () => {
  const { cargo, scene, meshes } = fixture();
  cargo.update([], "main", true);
  let first: AbortSignal | undefined;
  let finish!: () => void;
  vi.stubGlobal("fetch", (url: string, options: RequestInit) => {
    if (!first) {
      first = options.signal!;
      return new Promise<Response>((resolve) => {
        finish = () => resolve(new Response(bytes(url)));
      });
    }
    return Promise.resolve(new Response(bytes(url)));
  });
  expect(cargo.showPreview(row, true)).toBe(true);
  const old = scene.getMeshByName("cargo-hologram")!;
  expect(scene.getMeshByName("cargo-footprint")!.isEnabled()).toBe(true);
  expect(old.isEnabled()).toBe(false);
  const locker = { ...row, sizeClass: "cargo-locker-wall" };
  cargo.showPreview(locker, true);
  expect(first?.aborted).toBe(true);
  expect(old.isDisposed()).toBe(true);
  cargo.showPreview({ ...locker, quarterTurns: 3, x: 7 }, true);
  finish();
  const ghost = scene.getMeshByName("cargo-hologram")!;
  await vi.waitFor(() => expect(ghost.isEnabled()).toBe(true));
  ghost.computeWorldMatrix(true);
  expect(ghost.getBoundingInfo().boundingBox.minimumWorld.x).toBeCloseTo(7.03);
  expect(meshes().some((m) => m.isEnabled())).toBe(false);
  expect(cargo.showPreview({ ...locker, deckId: "other" }, true)).toBe(false);
  expect(cargo.showPreview({ ...locker, shipId: "other" }, true)).toBe(false);
  expect(cargo.showPreview({ ...locker, x: 0.25 }, true)).toBe(false);
  expect(cargo.showPreview({ ...locker, quarterTurns: 4 }, true)).toBe(false);
  expect(scene.meshes).toHaveLength(0);
  cargo.showPreview(row, true);
  cargo.update([], "other", true);
  expect(cargo.previewActive).toBe(false);
  cargo.showPreview(row, true);
  cargo.dispose();
  expect(cargo.showPreview(row, true)).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials.some((m) => m.name.startsWith("cargo-"))).toBe(false);
});

it.each([true, false])(
  "projects a CSS pointer onto a rotated vessel grid with the installed floor, Wren = %s",
  (prefab) => {
    const { cargo, scene, doc, vessel } = fixture(prefab);
    const canvas = {
      getBoundingClientRect: () => ({
        left: 200,
        top: 50,
        width: 800,
        height: 500,
      }),
    } as HTMLCanvasElement;
    expect(cargo.ray(canvas, 600, 300)).toBeUndefined();
    vessel.position.set(-16, 1, 6);
    vessel.rotation.y = 1.13;
    const floor = prefab ? 0.1875 : 3.1875;
    const [ox, oy] = doc ? prefabOrigin(doc) : [0, 0];
    const x = 3.25,
      y = 4.75;
    const point = doc
      ? new Vector3(oy - y, floor, ox - x)
      : new Vector3(x, floor, -y);
    const target = Vector3.TransformCoordinates(
      point,
      vessel.computeWorldMatrix(true),
    );
    const camera = new FreeCamera(
      "pointer",
      target.add(new Vector3(2, 8, 5)),
      scene,
    );
    camera.setTarget(target);
    scene.getEngine().setHardwareScalingLevel(1.5);
    scene.updateTransformMatrix(true);
    const ray = cargo.ray(canvas, 600, 300)!;
    expect(ray.floor).toBeCloseTo(floor);
    const t = (ray.floor - ray.origin[2]) / ray.direction[2];
    expect(t).toBeGreaterThan(0);
    expect(ray.origin[0] + t * ray.direction[0]).toBeCloseTo(x);
    expect(ray.origin[1] + t * ray.direction[1]).toBeCloseTo(y);
  },
);

it("matches every installed prop in all four poses on Wren and clears revoked moves", async () => {
  const { cargo, scene, doc, bounds, meshes, fetchFile } = fixture(true);
  const [x, y] = doc!.rooms.find((r) => !r.deck)!.rect.map(Math.floor);
  let revision = 1n;
  const kinds = [...CARGO_CONTAINER_SIZE_CLASSES, "ship-part-box"] as const;
  for (const sizeClass of kinds) {
    for (let quarterTurns = 0; quarterTurns < 4; quarterTurns++) {
      const target = {
        ...row,
        x,
        y,
        sizeClass,
        quarterTurns,
        revision: revision++,
      };
      cargo.update([target], "main", true);
      await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
      const installed = bounds(row.id);
      expect(cargo.showPreview(target, true)).toBe(true);
      const ghost = scene.getMeshByName("cargo-hologram")!;
      ghost.computeWorldMatrix(true);
      const projected = ghost.getBoundingInfo().boundingBox;
      expect(
        projected.minimumWorld.equalsWithEpsilon(installed.min, 0.0001),
      ).toBe(true);
      expect(
        projected.maximumWorld.equalsWithEpsilon(installed.max, 0.0001),
      ).toBe(true);
      if (quarterTurns !== 3) cargo.clearPreview();
      else {
        cargo.update([], "main", true);
        later(() => cargo.update([], "main", true));
        expect(cargo.previewActive).toBe(false);
        expect(ghost.isDisposed()).toBe(true);
        expect(meshes()).toHaveLength(0);
      }
    }
  }
  expect(fetchFile).toHaveBeenCalledTimes(
    kinds.length + Object.keys(farHashes).length,
  );
});

it("picks only the nearest installed cargo by stable ID after thin-instance compaction", async () => {
  const { cargo, scene, meshes } = fixture();
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({
      left: 40,
      top: 20,
      width: 800,
      height: 480,
    }),
  }) as unknown as HTMLCanvasElement;
  const camera = new FreeCamera("pick", new Vector3(6, 7, -4), scene);
  camera.setTarget(new Vector3(6, 3.62, -1.5));
  const onSelect = vi.fn();
  let foreground = false;
  const visual = createObjectPresentation(
    canvas,
    scene,
    [],
    [],
    () => false,
    onSelect,
    (_event, maxDistance) =>
      foreground && maxDistance && maxDistance > 1
        ? "prefab:console"
        : undefined,
  );
  cleanup.unshift(() => visual.dispose());
  const click = () => {
    scene.render();
    canvas.dispatchEvent(
      Object.assign(new Event("pointerdown"), {
        button: 0,
        clientX: 440,
        clientY: 260,
      }),
    );
  };
  const other = { ...row, id: "beta", x: 5 };
  cargo.update([row, other], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  click();
  expect(onSelect).toHaveBeenLastCalledWith("cargo:beta");
  foreground = true;
  click();
  expect(onSelect).toHaveBeenLastCalledWith("prefab:console");
  const seat = CreateBox("seat", { size: 0.6 }, scene);
  seat.isPickable = false;
  seat.metadata = { authoredStudy: { placementRanges: [] } };
  seat.position.set(5, 5.31, -2.75);
  click();
  expect(onSelect).toHaveBeenLastCalledWith("cargo:beta");
  seat.position.x = 6;
  click();
  expect(onSelect).toHaveBeenLastCalledWith("prefab:console");
  seat.dispose();
  foreground = false;
  cargo.update([other], "main", true);
  click();
  expect(onSelect).toHaveBeenLastCalledWith("cargo:beta");
  cargo.showPreview(other, true);
  click();
  expect(onSelect).toHaveBeenLastCalledWith(undefined);
  cargo.clearPreview();
  click();
  expect(onSelect).toHaveBeenLastCalledWith("cargo:beta");
  cargo.update([other], "main", false);
  click();
  expect(onSelect).toHaveBeenLastCalledWith(undefined);
});

it("picks the upper of two stacked crates, follows a move and stays behind authored fixtures", async () => {
  const { cargo, scene, meshes, bounds } = fixture();
  const rect = { left: 0, top: 0, width: 800, height: 480 };
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => rect,
  }) as unknown as HTMLCanvasElement;
  const camera = new FreeCamera("pick", new Vector3(3, 14, 2), scene);
  const onSelect = vi.fn();
  const visual = createObjectPresentation(
    canvas,
    scene,
    [],
    [],
    () => false,
    onSelect,
    () => "prefab:console",
  );
  cleanup.unshift(() => visual.dispose());
  const press = (type = "pointerdown") => {
    scene.render();
    canvas.dispatchEvent(
      Object.assign(new Event(type), {
        button: 0,
        clientX: rect.width / 2,
        clientY: rect.height / 2,
      }),
    );
  };
  const upper = { ...row, id: "upper", baseZM: 1 };
  cargo.update([row, upper], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  const authored = CreateBox("fixture", { size: 0.4 }, scene);
  authored.isPickable = false;
  authored.metadata = { authoredStudy: { placementRanges: [] } };
  const above = bounds(upper.id).center;
  camera.setTarget(above);
  // Behind the crates, then between the camera and the upper crate.
  authored.position.copyFrom(above).y -= 6;
  press();
  expect(onSelect).toHaveBeenLastCalledWith("cargo:upper");
  authored.position.copyFrom(Vector3.Lerp(camera.position, above, 0.5));
  press();
  expect(onSelect).toHaveBeenLastCalledWith("prefab:console");
  authored.isVisible = false;
  press();
  // With no visible authored geometry the placed object volume still decides.
  expect(onSelect).toHaveBeenLastCalledWith("prefab:console");
  authored.isVisible = true;
  authored.position.y -= 40;
  const moved = { ...upper, baseZM: 0, x: 4, revision: 2n };
  cargo.update([row, moved], "main", true);
  press();
  expect(onSelect).toHaveBeenLastCalledWith("cargo:alpha");
  // Both crates share one instanced mesh, so aim from the row's own footprint.
  const spec = cargoContainerSpec(moved.sizeClass)!;
  const face = cargoFootprintForRotation(spec, moved.quarterTurns)!;
  camera.setTarget(
    new Vector3(
      moved.x + face.width / 2,
      3.1875 + spec.heightM / 2,
      -moved.y - face.height / 2,
    ),
  );
  press();
  expect(onSelect).toHaveBeenLastCalledWith("cargo:upper");
  // Only the press resolves geometry; a drag never picks again.
  const calls = onSelect.mock.calls.length;
  const pick = vi.spyOn(scene, "pickWithRay");
  for (const type of ["pointermove", "pointermove", "pointerup"]) press(type);
  expect(pick).not.toHaveBeenCalled();
  expect(onSelect).toHaveBeenCalledTimes(calls);
});

it("fits the EVA dispenser facing the crew lane and keeps ordinary tanks on freight art", async () => {
  const { cargo, bounds, meshes, fetchFile } = fixture(true);
  const dispenser = {
    ...row,
    sizeClass: "suit-propellant-tank",
    quarterTurns: 1,
  };
  const freight = { ...row, id: "sealed", x: 3, sizeClass: "cargo-tank-small" };
  cargo.update([dispenser, freight], "main", true);
  await vi.waitFor(() =>
    expect(new Set(meshes().flatMap((m) => m.metadata.shipCargoIds)).size).toBe(
      2,
    ),
  );
  expect(fetchFile.mock.calls.map(([url]) => url).sort()).toEqual([
    "/assets/ship-objects/airlock-r001/eva-propellant.glb",
    "/assets/ship-objects/freight-far-r003/cargo-tank-small.glb",
    "/assets/ship-objects/freight-r003/cargo-tank-small.glb",
  ]);
  const { center, size, min } = bounds(dispenser.id);
  expect(min.y).toBeCloseTo(0.1875);
  expect(size.x).toBeCloseTo(0.98);
  expect(size.z).toBeCloseTo(0.98);
  expect(size.y).toBeCloseTo(1.25);
  const gauge = meshes().find(
    (m) =>
      m.material?.name === "slot6_emit_a" &&
      m.metadata.shipCargoIds.includes(dispenser.id),
  );
  // Prefab -X faces the lane from the forward wall, corresponding to local +Z.
  expect(gauge?.getBoundingInfo().boundingBox.maximumWorld.z).toBeGreaterThan(
    center.z + 0.3,
  );
});

it("seats a rotated half case on a tank and refreshes a ghost when only its support changes", async () => {
  const { cargo, scene, bounds, meshes } = fixture();
  const tank = { ...row, sizeClass: "cargo-tank-small" };
  const lid = {
    ...row,
    id: "top",
    sizeClass: "cargo-crate-half",
    quarterTurns: 1,
    x: 1.5,
    baseZM: 1,
  };
  cargo.update([tank, lid], "main", true);
  await vi.waitFor(() => expect(meshes()).toHaveLength(2));
  expect(bounds("top").min.y).toBeCloseTo(bounds("alpha").max.y);
  expect(bounds("top").size.x).toBeCloseTo(0.48);
  expect(bounds("top").center.x).toBeCloseTo(1.75);
  for (const baseZM of [1, 0.5, 0]) {
    expect(cargo.showPreview({ ...lid, baseZM }, true)).toBe(true);
    const ghost = scene.getMeshByName("cargo-hologram")!;
    ghost.computeWorldMatrix(true);
    expect(ghost.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(
      3.1875 + baseZM,
    );
  }
});

it("shows the plain crate at the usual height of the camera and the full one close by", async () => {
  const { cargo, meshes, scene, vessel } = fixture();
  cargo.update([row], "main", true);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  const crate = meshes()[0]!,
    eye = vessel.position.add(new Vector3(2, 0, -2)),
    triangles = (heightM: number) => {
      scene.activeCamera = new FreeCamera(
        "eye",
        eye.add(new Vector3(0, heightM, 0)),
        scene,
      );
      scene.activeCamera.computeWorldMatrix();
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      return crate.subMeshes[0]!.indexCount / 3;
    };
  const near = triangles(6),
    far = triangles(60);
  expect(far).toBeLessThanOrEqual(600);
  expect(near).toBeGreaterThan(4 * far);
  expect(triangles(6)).toBe(near);
});

it("prepares incoming freight without a phantom placement, then displays it in the placement frame", async () => {
  const { cargo, meshes, fetchFile } = fixture();
  const empty: ShipCargoPlacement[] = [];
  cargo.update(empty, "main", true, ["cargo-crate-small"]);
  await vi.waitFor(() => expect(meshes().length).toBeGreaterThan(0));
  expect(
    meshes().every(
      (m) => !m.isEnabled() && m.metadata.shipCargoIds.length === 0,
    ),
  ).toBe(true);
  fetchFile.mockClear();
  const arrived = { ...row, sizeClass: "cargo-crate-small" };
  cargo.update([arrived], "main", true);
  expect(
    meshes().some(
      (m) => m.isEnabled() && m.metadata.shipCargoIds.includes(row.id),
    ),
  ).toBe(true);
  expect(fetchFile).not.toHaveBeenCalled();
  cargo.update(empty, "main", true, ["cargo-crate-medium"]);
  later(() => cargo.update(empty, "main", true));
  expect(meshes()).toHaveLength(0);
});
