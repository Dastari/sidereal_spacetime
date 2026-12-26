import { expect, test } from "vitest";
import { SHIP_PLANS } from "@sidereal/content/prefabs";
import { fixtureSize } from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { shipScreens } from "@sidereal/sim/ship-cameras";
import cabin from "../prefab-ship/cabin-kit.json";
import { fleetUrl } from "../prefab-ship/fleet-components";
import { fleetAsset } from "../prefab-ship/fleet-test-assets";

const DESK = "cabin.command.front";
/** Points of the desk from its middle: to the right of who sits there, away, up. */
async function deskPoints() {
  const { sha256 } = cabin.pieces.find(({ id }) => id === `prop.${DESK}`)!,
    file = Buffer.from(await fleetAsset(fleetUrl(sha256)).arrayBuffer()),
    long = file.readUInt32LE(12),
    gltf = JSON.parse(file.toString("utf8", 20, 20 + long)),
    bin = file.subarray(28 + long),
    points: [right: number, off: number, z: number][] = [];
  for (const { attributes } of gltf.meshes[0].primitives) {
    const {
        bufferView,
        byteOffset = 0,
        count,
      } = gltf.accessors[attributes.POSITION],
      view = gltf.bufferViews[bufferView],
      from = (view.byteOffset ?? 0) + byteOffset;
    for (let i = 0; i < count; i++) {
      const [x, y, z] = [0, 4, 8].map((axis) =>
        bin.readFloatLE(from + i * (view.byteStride ?? 12) + axis),
      ) as [number, number, number];
      points.push([-x, z, y]);
    }
  }
  return points;
}

test("nothing painted on the pilot's desk lies before the live glass, which lies close to it", async () => {
  const points = await deskPoints(),
    plan = SHIP_PLANS.find(({ name }) => name === "Wayfarer")!,
    desk = plan.fixtures!.find(({ design }) => design === DESK)!,
    [w, d] = fixtureSize(desk),
    [mx, my] = prefabToShipMetres(plan)([
      desk.at[0] + w / 2,
      desk.at[1] + d / 2,
    ]),
    screens = shipScreens(plan).filter(({ id }) => id.startsWith(desk.id)),
    main = screens.find(({ id }) => id.endsWith("/main"))!,
    // Who sits there looks at the middle glass.
    look = (main.facingDeg * Math.PI) / 180 + Math.PI;
  expect(screens).toHaveLength(3);
  for (const { id, at, facingDeg, leanDeg, widthM, heightM } of screens) {
    const a = (facingDeg * Math.PI) / 180,
      lean = (leanDeg * Math.PI) / 180,
      before = points.flatMap(([right, off, z]) => {
        const x = mx + Math.cos(look) * right + Math.sin(look) * off - at[0],
          y = my - Math.sin(look) * right + Math.cos(look) * off - at[1],
          out = Math.sin(a) * x + Math.cos(a) * y,
          up = Math.cos(lean) * (z - at[2]) - Math.sin(lean) * out,
          along = Math.cos(a) * x - Math.sin(a) * y,
          far = Math.cos(lean) * out + Math.sin(lean) * (z - at[2]);
        return Math.abs(along) < widthM / 2 &&
          Math.abs(up) < heightM / 2 &&
          Math.abs(far) < 0.06
          ? [far]
          : [];
      });
    expect(before.length, id).toBeGreaterThan(20);
    expect(Math.max(...before), id).toBeLessThan(-0.002);
    expect(Math.min(...before), id).toBeGreaterThan(-0.02);
  }
});
