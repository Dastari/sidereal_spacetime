import { SHIP_PLANS } from "@sidereal/content/prefabs";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { expect, test } from "vitest";
import { prefabToShipMetres } from "./prefab-construction";
import { cameraYaw, shipCameras, shipScreens } from "./ship-cameras";

test.each(
  SHIP_PLANS.filter(({ name }) => ["Wayfarer", "Bastion"].includes(name)),
)("the pilot of the $name sees the airlock, the hold and the roof", (plan) => {
  const cameras = shipCameras(plan),
    screens = shipScreens(plan),
    toShip = prefabToShipMetres(plan);
  // Who stands outside the airlock is on the large picture from the start.
  const first = screens
    .find(({ id }) => id.endsWith("/main"))!
    .slots.find(({ main }) => main)!.camera;
  expect(cameras.find(({ id }) => id === first)).toMatchObject({
    name: "AIRLOCK",
    part: "outside",
  });
  expect(new Set(cameras.map(({ part }) => part))).toEqual(
    new Set(["inside", "outside", "gun"]),
  );
  // Every camera in a room stands in it and looks into it.
  for (const camera of cameras.filter(({ room }) => room)) {
    const [x0, y0, x1, y1] = plan.rooms.find((r) => r.id === camera.room)!.rect,
      [ax, ay] = toShip([x0, y0]),
      [bx, by] = toShip([x1, y1]),
      inRoom = (x: number, y: number) =>
        x > Math.min(ax, bx) &&
        x < Math.max(ax, bx) &&
        y > Math.min(ay, by) &&
        y < Math.max(ay, by);
    expect(inRoom(camera.x, camera.y)).toBe(true);
    expect(
      inRoom(camera.x + Math.sin(camera.yaw), camera.y + Math.cos(camera.yaw)),
    ).toBe(true);
  }
  // The glasses look at the pilot's chair.
  const chair = plan.fixtures!.find(
      ({ design }) => design === "shipyard.equipment.pilot-seat",
    )!,
    [cx, cy] = toShip([chair.at[0] + 0.5, chair.at[1] + 0.5]);
  for (const { at, facingDeg } of screens) {
    const a = (facingDeg * Math.PI) / 180,
      [dx, dy] = [cx - at[0], cy - at[1]];
    expect(
      (Math.sin(a) * dx + Math.cos(a) * dy) / Math.hypot(dx, dy),
    ).toBeGreaterThan(0.85);
  }
});

test("a camera that the owner puts up looks away from the hull, one on the roof goes round", () => {
  const isLamp = (m: ShipPrefabDocumentV1["mounts"][number]) =>
      m.component === "front-light.sm" && m.attach === "face",
    plan = SHIP_PLANS.find(({ mounts }) => mounts.some(isLamp))!,
    lamp = plan.mounts.find(isLamp)!,
    side = { ...lamp, id: "eye", component: "outside-camera.sm" },
    withCamera = (mounts: (typeof side)[]) =>
      shipCameras({ ...plan, mounts: [...plan.mounts, ...mounts] });
  const own = withCamera([side]).find(({ mountId }) => mountId === "eye")!;
  expect(own).toMatchObject({ part: "outside", room: undefined });
  const toShip = prefabToShipMetres(plan),
    [x, y] = toShip(lamp.at),
    // Away from the hull is where the lamp's side looks.
    out = lamp.normal === "port" ? -1 : 1;
  expect(Math.sin(own.yaw) * out).toBeCloseTo(1);
  expect((own.x - x) * out).toBeGreaterThan(0.5);
  expect(Math.abs(own.y - y)).toBeLessThan(0.6);
  expect(cameraYaw(own, 0)).toBe(cameraYaw(own, 9_000));
  const { normal: _, z: __, ...roof } = { z: 0, ...side },
    round = withCamera([{ ...roof, attach: "top" }]).find(
      ({ mountId }) => mountId === "eye",
    )!;
  expect(round.name).toBe("Roof");
  expect(cameraYaw(round, 0)).not.toBeCloseTo(cameraYaw(round, 9_000));
  // Two on one side are told apart.
  expect(
    withCamera([side, { ...side, id: "eye-2" }])
      .filter(({ mountId }) => mountId)
      .map(({ name }) => name.at(-1)),
  ).toEqual(["1", "2"]);
});
