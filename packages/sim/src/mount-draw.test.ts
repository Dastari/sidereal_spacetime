import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { mountedDraw } from "./mount-draw";
import { powerDevices } from "./ship-power";
import { compilePrefabShipSystems } from "./prefab-ship-systems";

const CATALOG = "ship-components-v1@4";

it("counts the drive of a large mount with its gun, and says plainly why the gun does not run", () => {
  const maw = prefabById("rj.l.maw")!,
    large = maw.mounts.filter((m) => mountedDraw(maw, m.id));
  expect(large).toHaveLength(2);
  const { input, report } = compilePrefabShipSystems(maw, CATALOG, []),
    lines = report.issues
      .filter(({ code }) => code === "gun-without-power")
      .map(({ message }) => message);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/: Needs 1,\d\d\d kW, \d+ kW left after/);
  // Moving off at speed the mounts rest.
  const guns = (mode: "combat" | "cruise") =>
    powerDevices(input, mode).filter(({ id }) =>
      large.some((m) => id === `mount:${m.id}`),
    );
  for (const { demandW } of guns("combat"))
    expect(demandW).toBeGreaterThanOrEqual(1_200_000);
  for (const { demandW } of guns("cruise")) {
    expect(demandW).toBeGreaterThanOrEqual(60_000);
    expect(demandW).toBeLessThan(120_000);
  }
});

it("a turret XXL with its gun needs the reactor XXL", () => {
  const maw = structuredClone(prefabById("rj.l.maw")!),
    gun = maw.mounts.find(({ component }) => component === "autocannon.lg")!;
  maw.mountTiles!.find(({ id }) => id === gun.tile)!.size = "XXL";
  gun.component = "autocannon.xl";
  expect(mountedDraw(maw, gun.id)).toEqual({
    restKw: 180,
    activeKw: 3600,
    heatKw: 360,
  });
  const short = () =>
    compilePrefabShipSystems(maw, CATALOG, []).report.issues.filter(
      ({ code, message }) =>
        code === "gun-without-power" && message.includes("Needs 3,6"),
    );
  expect(short()).toHaveLength(1);
  maw.mounts.find(({ component }) =>
    component.startsWith("reactor."),
  )!.component = "reactor.xxl";
  expect(short()).toEqual([]);
});

it("lets a small ship carry one, and tells it what is missing", () => {
  const wren = structuredClone(prefabById("fed.s.wren")!),
    gun = wren.mounts.find(({ tile }) => tile)!;
  wren.mountTiles!.find(({ id }) => id === gun.tile)!.size = "XL";
  const { report } = compilePrefabShipSystems(wren, CATALOG, []);
  expect(
    report.issues.find(({ code }) => code === "gun-without-power")?.message,
  ).toMatch(/: Needs 1,2\d\d kW, ship makes \d+ kW$/);
});
