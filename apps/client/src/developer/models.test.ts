import { existsSync } from "node:fs";
import { expect, it, vi } from "vitest";
import type { DeveloperModelsProps } from "@sidereal/canvas-ui/developer";
import list from "@sidereal/content/game-models.json";
import { finishColour, type Finish } from "@sidereal/render/atlas-paint";
import { createModelsRoom, metres, readModels, type ModelList } from "./models";

vi.mock("@sidereal/canvas-ui/developer", async (actual) => ({
  ...(await actual<typeof import("@sidereal/canvas-ui/developer")>()),
  createDeveloperModels: (ui: Record<string, unknown>) => ({
    draw: (_r: unknown, props: unknown) => void (ui.view = props),
  }),
}));

it("lists only models whose files are there", () => {
  const all = readModels(list as unknown as ModelList);
  expect(all.length).toBeGreaterThan(4000);
  expect(new Set(all.map((m) => m.id)).size).toBe(all.length);
  const files = [...new Set(all.map((m) => m.path))].filter(
    // Made while the game is prepared.
    (f) => !f.startsWith("crew/first-guns-r001/items/tech/"),
  );
  expect(files.filter((f) => !existsSync("assets/runtime/" + f))).toEqual([]);
});

it("says small things in centimetres", () => {
  expect(metres(0.314)).toBe("31.4 cm");
  expect(metres(2.7501)).toBe("2.75 m");
});

it("shows the model that was asked for last, plays it, and gives its memory back on leaving", async () => {
  vi.stubGlobal("document", { createElement: () => ({}) });
  const stage = {
    ...{ load: vi.fn(async () => ["steel"]), play: vi.fn() },
    ...{ showFloor: vi.fn(), dispose: vi.fn(), lookFrom: vi.fn() },
    ...{ clips: ["open"], size: [2, 1, 0.5] },
  };
  const answers = new Map<string, (bytes: Uint8Array) => void>();
  const ui = { invalidate: vi.fn() } as unknown as {
    view: DeveloperModelsProps;
  };
  const room = createModelsRoom(ui as never, {
    may: () => true,
    list: async () => ({
      Interiors: {
        Doors: [
          ["slow", "Slow door", "a.glb", 10],
          ["quick", "Quick door", "b.glb", 20],
        ],
      },
    }),
    stage: async () => stage as never,
    read: (path) => new Promise((done) => answers.set(path, done)),
  });
  const look = () => {
    room.draw({ x: 0, y: 0, w: 1200, h: 700 });
    return ui.view;
  };
  const settle = () => new Promise((done) => setTimeout(done));
  room.open();
  await settle();
  look().outliner.select("model:slow");
  look().outliner.select("model:quick");
  answers.get("b.glb")!(new Uint8Array(2048));
  await settle();
  answers.get("a.glb")!(new Uint8Array(1));
  await settle();
  expect(stage.load).toHaveBeenCalledTimes(1);
  // The real stage asks for a dye on every material; the room shows models as they were made.
  const [, finish] = stage.load.mock.calls[0] as unknown as [unknown, Finish];
  expect(finishColour(finish, "steel")).toBeUndefined();
  const { model } = look(),
    fields = Object.fromEntries(
      model!.groups.flatMap((g) => g.fields.map((f) => [f.id, f])),
    );
  expect(model!.title).toBe("QUICK DOOR");
  expect(fields.length).toMatchObject({ value: "2 m" });
  expect(fields.height).toMatchObject({ value: "50 cm" });
  (fields.clip as unknown as { onChange: (v: string) => void }).onChange("0");
  expect(stage.play).toHaveBeenCalledWith(0);
  room.rest();
  expect(stage.dispose).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
