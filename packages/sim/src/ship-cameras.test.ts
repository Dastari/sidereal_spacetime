import { cabinPiece, type CabinPiece } from "@sidereal/content/cabin-furniture";
import { SHIP_PLANS } from "@sidereal/content/prefabs";
import {
  fixtureSize,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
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

test("a screen on the wall of a room has its glass before the wall and looks into the room", () => {
  // Any piece at a wall, with the glass of a screen on it.
  const design = "cabin.finds",
    piece = cabinPiece(design) as {
      -readonly [K in keyof CabinPiece]: CabinPiece[K];
    };
  piece.glass = { at: [0.1, 0.05, 1.4], widthM: 1.6, heightM: 0.9 };
  try {
    const plan = SHIP_PLANS.find(({ name }) => name === "Wayfarer")!,
      room = plan.rooms.find(({ cargoGrid }) => cargoGrid)!,
      [x0, y0, x1, y1] = room.rect,
      at: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2];
    for (const facing of ["fore", "aft", "port", "starboard"] as const) {
      const fixture = { ...plan.fixtures![0]!, id: "tv", design, facing, at },
        { screen, middle } = (() => {
          const doc = { ...plan, fixtures: [fixture] } as ShipPrefabDocumentV1,
            [w, d] = fixtureSize(fixture as never);
          return {
            screen: shipScreens(doc).find(({ id }) => id === "tv")!,
            middle: prefabToShipMetres(doc)([at[0] + w / 2, at[1] + d / 2]),
          };
        })(),
        a = (screen.facingDeg * Math.PI) / 180,
        [dx, dy] = [screen.at[0] - middle[0], screen.at[1] - middle[1]];
      expect(screen).toMatchObject({ room: room.id, page: "cameras" });
      // Out of the wall, and along it as far as the drawing says.
      expect(dx * Math.sin(a) + dy * Math.cos(a)).toBeCloseTo(0.05);
      expect(Math.abs(dx * Math.cos(a) - dy * Math.sin(a))).toBeCloseTo(0.1);
      expect(screen.wallM).toBeCloseTo(0.05 + piece.texels[1] / 32);
      // Nothing is on it before somebody connects a camera.
      expect(screen.slots.map(({ camera }) => camera)).toEqual([""]);
    }
  } finally {
    delete piece.glass;
  }
});
