import { SHIP_PLANS } from "@sidereal/content/prefabs";
import { expect, test } from "vitest";
import { prefabToShipMetres } from "./prefab-construction";
import { shipCameras, shipScreens } from "./ship-cameras";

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
