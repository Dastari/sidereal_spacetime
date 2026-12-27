import { expect, it, vi } from "vitest";
import type { DeveloperDefinitionsProps } from "@sidereal/canvas-ui/developer";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { DeveloperDone } from "@sidereal/sim/developer-change";
import type { EconomyAnswer } from "@sidereal/sim/economy-edit";
import { planShelves } from "@sidereal/sim/station-economy";
import { economySettings } from "@sidereal/content/economy-factors";
import { settingHelp } from "./setting-help";
import { createEconomyRoom } from "./economy";

vi.mock("@sidereal/canvas-ui/developer", () => ({
  createDeveloperDefinitions: (ui: Record<string, unknown>) => ({
    draw: (_r: unknown, props: unknown) => {
      ui.view = props;
    },
  }),
}));

const shelf = planShelves(KEYSTONE_PLAN.id).find(
    ({ kind, offer, shop }) =>
      kind === "ordinary" && !shop.faction && offer.price >= 100,
  )!,
  { definitionId: ware, full, price } = shelf.offer;
async function bench(factors: EconomyAnswer["factors"] = {}) {
  const answer: EconomyAnswer = {
    ...{ key: "", factors },
    stations: [
      {
        ...{ id: "a", name: "First", planId: KEYSTONE_PLAN.id, hours: 24 },
        shelves: [[shelf.shop.id, ware, full]],
        flow: { [ware]: [2, 1.5] },
      },
    ],
  };
  const ui = { invalidate: vi.fn() } as Record<string, unknown>,
    live = vi.fn(),
    room = createEconomyRoom(ui as never, {
      ...{ live, may: () => true, steps: () => undefined },
      ask: async <T>() => answer as T,
    });
  room.open();
  await Promise.resolve();
  await Promise.resolve();
  const view = () => {
    room.draw({ x: 0, y: 0, w: 1200, h: 700 });
    return ui.view as DeveloperDefinitionsProps;
  };
  const line = (id = ware) => view().lines.find((l) => l.id === id)!;
  const set = (id: string, value: number | string) => {
    const field = view()
      .form!.groups.flatMap((g) => g.fields)
      .find((f) => f.id === id)!;
    (field as { onChange: (v: unknown) => void }).onChange(value);
  };
  return { room, live, view, line, set };
}

it("shows the new numbers beside the old, and asks the server before anything happens", async () => {
  const { room, live, view, line, set } = await bench();
  expect(line().values).toMatchObject({
    ...{ price, "at:a": price, has: full, full, came: 2, went: 1.5 },
  });
  view().select(ware);
  set("price", price * 2);
  expect(line().before!.price).toBe(price);
  expect(line().values["at:a"]).toBe(line().values.price);
  expect(Number(line().values.price) / price).toBeCloseTo(2, 1);
  // The same field again replaces the first wish.
  set("price", price * 3);
  expect(view().form!.changes).toHaveLength(1);
  view().form!.publish!.run();
  expect(live).toHaveBeenCalledWith(
    {
      do: "economy",
      edits: [{ of: { good: ware }, field: "price", to: 3 }],
    },
    ...[expect.any(String), expect.any(String)],
  );
  // Taking something else back does not lose the wishes; making this change does.
  room.refresh({ kind: "goods", undoes: "x" } as DeveloperDone);
  expect(view().form!.changes).toHaveLength(1);
  room.refresh({ kind: "goods" } as DeveloperDone);
  expect(view().form!.changes).toHaveLength(0);
  room.close();
});
it("changes a class by a percentage, and one of it by hand after that", async () => {
  const { room, view, line, set } = await bench({ [ware]: { goes: 2 } });
  view().add!.run();
  set("scope", `class:${shelf.offer.goods}`);
  set("price", 150);
  expect(Number(line().values.price) / price).toBeCloseTo(1.5, 1);
  view().select(ware);
  set("price", price);
  expect(line().values.price).toBe(price);
  expect(view().form!.changes).toHaveLength(2);
  view().form!.discard!();
  expect(line().state.label).toBe("Changed");
  // Back to how the game was written.
  (view().form!.tools[0] as { action: () => void }).action();
  view().openTab("changed");
  expect(line().state.label).toBe("New");
  room.close();
});

it("edits a setting in its own unit and previews a whole group without writing", async () => {
  const { room, view, live, line, set } = await bench();
  view().openTab("settings");
  expect(view().lines.length).toBeGreaterThanOrEqual(20);
  expect(view().lines.length).toBeLessThanOrEqual(30);
  expect(line("setting:recovery:kept").decimals).toBe(3);
  const recipe = "setting:make:iron-ingot:seconds";
  expect(line(recipe)).toBeUndefined();
  expect(view().sections!.searchRows!().some((row) => row.id === recipe)).toBe(
    true,
  );
  view().sections!.change("Recipes");
  expect(line(recipe).values.price).toBe(8);
  view().sections!.change("Jobs");
  const id = "setting:patrol-wait";
  expect(line(id).values).toMatchObject({ unit: "min", base: 15, price: 15 });
  view().select(id);
  const fields = view().form!.groups.flatMap((g) => g.fields);
  expect(fields.find((f) => f.id === "price")).toMatchObject({
    unit: "min",
    description: expect.stringMatching(/another patrol job/),
  });
  expect(fields.find((f) => f.id === "default")).toMatchObject({
    value: "15 min",
  });
  set("price", 30);
  expect(line(id).before).toMatchObject({ price: 15, base: 15 });
  expect(line(id).values.price).toBe(30);
  const preview = view().form!.groups.find((group) => group.id === "reactor")!;
  expect(preview.fields.at(-1)).toMatchObject({ tone: "warning" });
  view().form!.discard!();
  set("scope", "class:settings:Jobs");
  set("price", 120);
  expect(line(id).values.price).toBe(18);
  expect(live).not.toHaveBeenCalled();
  view().form!.publish!.run();
  expect(live.mock.calls[0]?.[0].edits).toEqual([
    { of: { class: "settings:Jobs" }, field: "price", times: 1.2 },
  ]);
  room.close();
});

it("restores the original setting through the draft before requesting a live edit", async () => {
  const id = "setting:patrol-wait";
  const { view, line, live, room } = await bench({ [id]: { price: 2 } });
  view().openTab("settings");
  view().sections!.change("Jobs");
  view().select(id);
  expect(line(id).values.price).toBe(30);
  const restore = view().form!.tools!.find((t) => t.id === "written")!;
  if (!("action" in restore)) throw Error("Missing reset");
  restore.action();
  expect(line(id).values.price).toBe(15);
  expect(live).not.toHaveBeenCalled();
  room.close();
});

it("explains the scale and effect of material, recipe and timing controls", () => {
  const help = (key: string) =>
    settingHelp(economySettings.get("setting:" + key)!);
  expect(help("workshop:mix:2:nickel-ingot")).toContain("0.5 means half");
  expect(help("workshop:bonus")).toMatch(/bonus material/);
  expect(help("make:iron-ingot:seconds")).toMatch(/one batch/);
  expect(help("station-locks:warningSeconds")).toMatch(/visitor/);
});

it("previews a change in patrol income and saving time without publishing it", async () => {
  const { room, view, line, set, live } = await bench();
  try {
    view().openTab("balance");
    const before = line("patrol").values["0"];
    view().sections!.change("Goals");
    const hours = line("shuttle").values["0"];
    view().sections!.change("Income");
    view().select("patrol");
    set("price", 300);
    expect(line("patrol").before?.["0"]).toBe(before);
    expect(line("patrol").values["0"]).toBe(Number(before) / 2);
    view().sections!.change("Goals");
    expect(line("shuttle").values["0"]).toBeGreaterThan(Number(hours));
    view().sections!.change("Income");
    view().select("patrol");
    expect(live).not.toHaveBeenCalled();
    view().form!.discard!();
    expect(line("patrol").values["0"]).toBe(before);
  } finally {
    room.close();
  }
});
