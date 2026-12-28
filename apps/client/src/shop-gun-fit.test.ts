import { armed, rectTiles } from "@sidereal/content/prefabs/builders";
import { expect, it, vi } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { DbConnection } from "@sidereal/net";
import { checkGunFit, gunFit, unknownFit } from "./shop-gun-fit";

const doc = prefabById("fed.s.wren-plan")!;
const plan = JSON.stringify({
  prefab: { document: doc, catalog: defaultPrefabComponentCatalog().revision },
});
const flak = "part.flak-cannon.md";
function result(item: string, json = plan) {
  const probe = gunFit(item, json);
  for (;;) {
    const next = probe.next();
    if (next.done) return next.value;
  }
}
it("tests the selected Wren's actual roof and side clearance before buying", () => {
  expect(result(flak)).toMatch(/Free roof space .*MD fixed mount/);
  expect(result("part.side-cannon.sm")).toContain("SM side mount");
  expect(result(flak, "{}")).toBe(unknownFit);
});
it("drops a pending result when the delivery changes and never checks visitor plans", () => {
  const queue: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (step: FrameRequestCallback) =>
    queue.push(step),
  );
  try {
    const db = {
      ownShips: { iter: () => [{ id: "wren" }] },
      ownConstructionInstances: {
        iter: () => [
          { id: "wren", documentJson: plan },
          { id: "guest", documentJson: plan },
        ],
      },
    } as unknown as DbConnection["db"];
    const invalidate = vi.fn();
    const fit = checkGunFit(db, invalidate);
    expect(fit.read(flak, "wren")).toMatch(/Checking/);
    expect(fit.read(flak, "guest")).toBe(unknownFit);
    while (queue.length) queue.shift()!(0);
    expect(invalidate).not.toHaveBeenCalled();
    expect(fit.read(flak, "")).toBe(unknownFit);
    fit.read(flak, "wren");
    while (queue.length) queue.shift()!(0);
    expect(invalidate).toHaveBeenCalledOnce();
    expect(fit.read(flak, "wren")).toMatch(/MD fixed mount/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("distinguishes a matching swap from a mount taken by two smaller guns", () => {
  function full(count: 1 | 2) {
    const guns = armed(
      "guns",
      "fixed",
      "MD",
      [0, 0],
      "fore",
      count === 1 ? "autocannon.md" : "autocannon.sm",
      count,
    );
    const document = {
      ...doc,
      volumes: [{ ...doc.volumes[0], tiles: rectTiles(0, 0, 2, 2) }],
      mountTiles: [guns.tile],
      mounts: guns.mounts,
      rooms: [],
      edges: [],
      fixtures: [],
      logic: undefined,
      wakeBeside: undefined,
    };
    return JSON.stringify({
      prefab: { document, catalog: defaultPrefabComponentCatalog().revision },
    });
  }
  expect(result(flak, full(1))).toMatch(/Taken by .*MD fixed mount/);
  expect(result(flak, full(2))).toContain("Change the layout");
});
