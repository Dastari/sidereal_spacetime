import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { stationNeons } from "@sidereal/sim/station-sign-shadow";
import type * as Overhead from "./overhead";
import { createStationSigns } from "./index";

const drawn = vi.hoisted(() => [] as { sign: string; neon: number }[]);
vi.mock("./overhead", async (original) => {
  const real = await original<typeof Overhead>();
  const doorSign: typeof real.doorSign = (...args) => {
    drawn.push({
      sign: `${args[1].door} from ${args[1].from}`,
      neon: args[4].neon,
    });
    real.doorSign(...args);
  };
  return { ...real, doorSign };
});

it("keeps room for a neon only on the side of the door it hangs on", () => {
  const context: object = new Proxy(
    {},
    { get: () => () => context, set: () => true },
  );
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => context;
  }
  vi.stubGlobal("OffscreenCanvas", Canvas);
  const engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  const signs = createStationSigns(new Scene(engine), plan);
  signs.setView(0);
  for (const r of plan.rooms) signs.setRoomVisible(r.id, true);
  signs.update(1, false);
  const wide = new Set(drawn.filter((d) => d.neon).map((d) => d.sign));
  const hung = stationNeons(plan).map(
    ({ door }) => `${door.door} from ${door.from}`,
  );
  expect(hung.length).toBeGreaterThan(5);
  expect([...wide].sort()).toEqual(hung.sort());
  engine.dispose();
  vi.unstubAllGlobals();
});
