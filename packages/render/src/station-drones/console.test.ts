import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { expect, test, vi } from "vitest";
import type { StationVessel } from "../station/vessel";
import {
  CONSOLE_RING,
  CONSOLE_SCREEN,
  consoleLook,
  createArenaConsoles,
} from "./console";
import { consoleWords } from "./console-screen";

const draw = vi.fn();
// The screen is drawn on a browser canvas.
vi.mock("./console-screen", async (original) => ({
  ...(await original<object>()),
  createConsoleScreen: (scene: Scene) => ({
    material: new StandardMaterial("screen", scene),
    draw,
    dispose() {},
  }),
}));
const consoles = KEYSTONE_PLAN.fixtures.filter(
  ({ kind }) => kind === "drone-console",
);

test("dark without power, busy while drones stand, idle otherwise", () => {
  expect(consoleLook(false, 3)).toBe("off");
  expect(consoleLook(true, 3)).toBe("busy");
  expect(consoleLook(true, 0)).toBe("idle");
  expect(consoleLook(true)).toBe("idle");
  expect(consoleWords(0, 0)).toEqual(["READY", "DRONES"]);
  expect(consoleWords(4, 2)).toEqual(["4", "WAVE 2"]);
});
test("fits the desk that the rooms bring, and stands on it", () => {
  const { pieces } = JSON.parse(
    readFileSync(
      new URL(
        "../../../../scripts/art_library/station_furnish/pieces.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as {
    pieces: {
      id: string;
      sockets?: { name: string; at: number[]; size: number[] }[];
    }[];
  };
  const socket = (name: string) =>
    pieces
      .find(({ id }) => id === "console.drone")!
      .sockets!.find((s) => s.name === name)!;
  CONSOLE_SCREEN.at.forEach((v, k) =>
    expect(socket("screen").at[k]).toBeCloseTo(v, 2),
  );
  expect(socket("screen").size).toEqual(CONSOLE_SCREEN.size);
  expect(socket("drone").at).toEqual([...CONSOLE_RING]);
  expect(consoles).toHaveLength(2);
  for (const { room, at, rotationDeg } of consoles)
    expect(
      KEYSTONE_FURNISH.rooms[room]!.filter(
        ([piece]) => piece === "console.drone",
      ).map(([, x, y, , turn]) => [x, y, turn]),
    ).toEqual([[at[0], at[1], (rotationDeg + 180) % 360]]);
});
test("shows the small drone only in rooms that are seen and have power", () => {
  const scene = new Scene(new NullEngine());
  scene.useRightHandedSystem = true;
  const visible = new Set<string>(),
    dark = new Set<string>();
  const vessel = {
    dark: () => dark,
    station: {
      rooms: { visible },
      station: { plan: KEYSTONE_PLAN, decks: new Map() },
    },
  } as unknown as StationVessel;
  const view = createArenaConsoles(scene, new TransformNode("ship", scene));
  const drawn = () =>
    scene.meshes.filter((m) => m.isEnabled() && m.name.endsWith("hologram"))
      .length;
  view.update(vessel, undefined, 0.1);
  expect(drawn()).toBe(0);
  visible.add("ready");
  expect(view.update(vessel, undefined, 0.1)).toBe(true);
  expect(view.update(vessel, undefined, 0.1)).toBe(false);
  expect(drawn()).toBe(1);
  view.update(vessel, { standing: 4, wave: 2 }, 0.1);
  expect(draw).toHaveBeenLastCalledWith(4, 2);
  dark.add("ready");
  expect(view.update(vessel, undefined, 0.1)).toBe(true);
  expect(drawn()).toBe(0);
  view.update(undefined, undefined, 0.1);
  expect(scene.meshes).toHaveLength(0);
  view.dispose();
});
