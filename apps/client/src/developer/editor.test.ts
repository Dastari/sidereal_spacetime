import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import type {
  DeveloperChange,
  DeveloperDone,
} from "@sidereal/sim/developer-change";
import {
  PINNED_STATION_PLANS,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { describe, expect, it, vi } from "vitest";
import {
  carriedWords,
  floorPlace,
  heldAt,
  shipOutline,
  stationOutline,
  toWorld,
  turned,
  type Carried,
} from "./carry";
import {
  createDeveloperEditor,
  type DeveloperEditCalls,
  type DeveloperEditorHost,
} from "./editor";

const close = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe("where a carried thing goes", () => {
  it("draws every ship and every station, and nothing for an unknown one", () => {
    for (const { id } of PREFAB_SHIPS)
      expect(shipOutline(id).shapes.flat().length, id).toBeGreaterThan(3);
    for (const {
      plan: { id: planId, revision },
    } of PINNED_STATION_PLANS)
      expect(
        stationOutline(`${planId}@${revision}`).shapes.length,
        planId,
      ).toBeGreaterThan(0);
    expect(shipOutline("nothing").shapes).toEqual([]);
    expect(stationOutline("nothing@1").shapes).toEqual([]);
  });
  it("holds the middle at the pointer, on the 1 m grid unless told otherwise", () => {
    const outline = { shapes: [], middle: [10, 4] as const },
      pointer = { x: 100.4, y: -7.7 };
    for (const heading of [0, 0.7, -2]) {
      const free = heldAt(pointer, heading, outline, true);
      close(toWorld(free, outline.middle), pointer);
      const held = heldAt(pointer, heading, outline, false);
      expect([held.x, held.y].every(Number.isInteger)).toBe(true);
      expect(Math.hypot(held.x - free.x, held.y - free.y)).toBeLessThan(0.71);
      expect(held.heading).toBe(heading);
    }
  });
  it("turns in steps of 15 degrees, and all the way round", () => {
    expect(turned(0.02, 1)).toBeCloseTo(Math.PI / 12, 9);
    let heading = 0;
    for (let i = 0; i < 24; i++) heading = turned(heading, 1);
    expect(Math.sin(heading)).toBeCloseTo(0, 9);
    expect(Math.cos(heading)).toBeCloseTo(1, 9);
  });
  it("finds the spot on the floor of a turned vessel", () => {
    const vessel = { id: "v", x: 50, y: 20, heading: 1.1 },
      p = floorPlace(vessel, 2, toWorld(vessel, [3, -4]));
    expect(p.vesselId).toBe("v");
    expect(p.deck).toBe(2);
    close(p, { x: 3, y: -4 });
  });
  it("says how far and which way", () => {
    const c = { from: { x: 0, y: 0, heading: 0 } } as Carried;
    expect(carriedWords(c, { x: 30, y: 40, heading: Math.PI / 2 })).toBe(
      "50 m · 90° left",
    );
    expect(carriedWords(c, { x: 0, y: 2500, heading: 0 })).toBe("2.5 km");
  });
});

/** The dialogs draw nothing here: what is tested is what is asked of the server. */
vi.mock("@sidereal/canvas-ui/developer", () => {
  const dialog = () => ({ open: vi.fn(), close: vi.fn(), draw: vi.fn() });
  return {
    createDeveloperHistory: dialog,
    createDeveloperNameDialog: dialog,
    createDeveloperReview: (ui: { review: unknown }) => (ui.review = dialog()),
    drawDeveloperGhost: vi.fn(),
    drawDeveloperPlacing: vi.fn(),
  };
});
type Dialog = Record<"open" | "close" | "draw", ReturnType<typeof vi.fn>>;
const area = { x: 0, y: 0, width: 800, height: 600 };

function bench(plan: { warnings?: string[]; blocked?: string } = {}) {
  const asked: { changeJson: string; operationId: string; basis: string }[] =
      [],
    history: DeveloperDone[] = [];
  const calls = {
    plan: vi.fn(async () =>
      JSON.stringify({
        lines: ["Moves it"],
        warnings: [],
        basis: "b",
        ...plan,
      }),
    ),
    change: vi.fn(async (args: (typeof asked)[number]) => {
      asked.push(args);
      const change = JSON.parse(args.changeJson) as DeveloperChange;
      const undoes = change.do === "undo" ? change.operationId : undefined;
      for (const [i, h] of history.entries())
        if (h.operationId === undoes) history[i] = { ...h, undone: true };
      history.unshift({
        ...{ operationId: args.operationId, micros: `${asked.length}` },
        ...{ lines: ["Moves it"], mine: true, by: "", undone: false },
        ...(undoes ? { undoes } : {}),
      } as DeveloperDone);
    }),
    history: async () => JSON.stringify(history),
    designs: async () =>
      JSON.stringify({
        ship: [{ id: PREFAB_SHIPS[0]!.id, name: "A ship", detail: "" }],
        station: [],
      }),
    shops: async () => "{}",
    economy: async () => "{}",
  };
  const ui = {
    invalidate: vi.fn(),
    now: () => 0,
  } as unknown as Parameters<typeof createDeveloperEditor>[0] & {
    review: Dialog;
  };
  const host: DeveloperEditorHost = {
    ask: async <T>(q: (c: DeveloperEditCalls) => Promise<string>) =>
      JSON.parse(await q(calls)) as T,
    systemId: () => "sys",
    systems: () => [
      { id: "sys", name: "One" },
      { id: "far", name: "Two" },
    ],
    openSystem: vi.fn(),
    vessel: (_, id) => ({
      ...{ systemId: "sys", x: 5, y: 5, heading: 0 },
      ...{ name: id, design: PREFAB_SHIPS[0]!.id },
    }),
    floor: () => undefined,
    person: () => ({ x: 1, y: 1 }),
    middle: () => ({ x: 0, y: 0 }),
    project: (x, y) => ({ x, y }),
    choose: vi.fn(),
    changed: vi.fn(),
  };
  return { asked, calls, host, ui, editor: createDeveloperEditor(ui, host) };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
const ship = { kind: "ship", id: "s1", name: "s1" } as const;
const key = (code: string, more: object = {}) =>
  ({ code, ...more }) as KeyboardEvent;

describe("changing the world", () => {
  it("moves a ship at once, turned and on the grid, and takes it back and does it again", async () => {
    const { asked, editor, host, ui } = bench();
    expect(editor.key(key("KeyM"), ship)).toBe(true);
    expect(editor.carrying()).toBe(true);
    editor.point({ x: 40.3, y: 11.8 }, true);
    editor.key(key("KeyR", { shiftKey: true }), ship);
    editor.put();
    await settle();
    expect(editor.carrying()).toBe(false);
    expect(ui.review.open).not.toHaveBeenCalled();
    const first = JSON.parse(asked[0]!.changeJson) as {
      to: { x: number; y: number; heading: number };
    };
    expect(first).toMatchObject({ do: "move", kind: "ship", id: "s1" });
    expect(first.to).toMatchObject({ systemId: "sys", x: 40, y: 12 });
    expect(first.to.heading).toBeCloseTo(Math.PI / 12, 9);
    expect(host.changed).toHaveBeenCalledOnce();

    editor.key(key("KeyZ", { ctrlKey: true }), undefined);
    await settle();
    expect(JSON.parse(asked[1]!.changeJson)).toEqual({
      do: "undo",
      operationId: asked[0]!.operationId,
    });
    editor.key(key("KeyY", { ctrlKey: true }), undefined);
    await settle();
    expect(JSON.parse(asked[2]!.changeJson)).toEqual({
      do: "undo",
      operationId: asked[1]!.operationId,
    });
  });
  it("puts a small machine on the grid of a turned station, and points one out to go", async () => {
    const { asked, editor, host } = bench(),
      station = PINNED_STATION_PLANS.find((s) => s.plan.id === "keystone")!,
      room = station.plan.rooms.find((r) => r.id === "factory")!,
      wing = station.plan.wings.find((w) => w.id === room.wing)!,
      vessel = { id: "st", x: 900, y: -40, heading: 0.4, deck: room.deck },
      middle = wingToStation(wing, [room.rect[0] + 10.2, room.rect[1] + 10.3]),
      thing = { kind: "station", id: "st", name: "st" } as const,
      pick = (id: string) => {
        const menu = editor.tools(thing).find((t) => t.id === "machines");
        const { entries } = menu as unknown as {
          entries: { id: string; action(): void }[];
        };
        entries.find((e) => e.id === id)!.action();
      };
    Object.assign(host, {
      vessel: () => ({
        ...{ systemId: "sys", name: "st", ...vessel },
        design: `keystone@${station.plan.revision}`,
      }),
    });
    // Nothing goes into a station that is shut.
    pick("machine-smelter");
    expect(editor.carrying()).toBe(false);
    Object.assign(host, { floor: () => vessel });
    pick("machine-smelter");
    editor.key(key("KeyR"), thing);
    editor.point(toWorld(vessel, middle), true);
    editor.put();
    await settle();
    const put = JSON.parse(asked[0]!.changeJson);
    expect(put).toMatchObject({
      ...{ do: "machine", id: "st", facility: "smelter", turns: 3 },
      at: { vesselId: "st", deck: room.deck },
    });
    // Its middle lies in the middle of a cell, 2 x 3 m when it is turned: belts could reach it.
    const [x, y] = stationToWing(wing, [put.at.x, put.at.y]);
    expect(Math.abs(x - Math.floor(x))).toBeCloseTo(0.5);
    expect(Math.abs(y - Math.floor(y))).toBeCloseTo(0.5);
    pick("machine-away");
    editor.point(toWorld(vessel, middle), true);
    editor.put();
    await settle();
    expect(JSON.parse(asked[1]!.changeJson)).toMatchObject({
      ...{ do: "no-machine", id: "st" },
    });
  });
  it("takes a ship to a place in another star system", async () => {
    const { asked, editor, host } = bench();
    const tool = editor.tools(ship).find(({ id }) => id === "move-system");
    (tool as { action(): void }).action();
    const others = vi.mocked(host.choose).mock.calls[0]![1];
    expect(others.map(({ label }) => label)).toEqual(["TWO"]);
    others[0]!.run();
    expect(host.openSystem).toHaveBeenCalledWith("far");
    editor.point({ x: 100, y: 0 }, true);
    editor.put();
    await settle();
    expect(JSON.parse(asked[0]!.changeJson)).toMatchObject({
      ...{ do: "move", kind: "ship", id: "s1" },
      to: { systemId: "far" },
    });
  });
  it("asks first when something is lost, and changes nothing until it is agreed", async () => {
    const { asked, editor, ui } = bench({ warnings: ["The cargo is lost"] });
    editor.key(key("KeyM"), ship);
    editor.put();
    await settle();
    expect(ui.review.open).toHaveBeenCalledOnce();
    expect(asked).toHaveLength(0);
    editor.drawTop(area as never);
    const drawn = ui.review.draw.mock.calls.at(-1)![0] as {
      accept(): void;
      plan: { warnings: string[] };
    };
    expect(drawn.plan.warnings).toEqual(["The cargo is lost"]);
    drawn.accept();
    drawn.accept();
    await settle();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.basis).toBe("b");
    expect(ui.review.close).toHaveBeenCalled();
  });
  it("always asks before it removes, and only a ship or a station", async () => {
    const { asked, calls, editor, ui } = bench();
    editor.key(key("Delete"), { kind: "person", id: "p", name: "p" });
    await settle();
    expect(calls.plan).not.toHaveBeenCalled();
    editor.key(key("Delete"), ship);
    await settle();
    expect(ui.review.open).toHaveBeenCalledOnce();
    expect(asked).toHaveLength(0);
  });
  it("shows the refusal of the server in the list instead of closing it", async () => {
    const { calls, editor, ui } = bench({ warnings: ["w"] });
    calls.change.mockRejectedValueOnce(new Error("Somebody moved it"));
    editor.key(key("KeyM"), ship);
    editor.put();
    await settle();
    editor.drawTop(area as never);
    (ui.review.draw.mock.calls.at(-1)![0] as { accept(): void }).accept();
    await settle();
    editor.drawTop(area as never);
    expect(ui.review.draw.mock.calls.at(-1)![0]).toMatchObject({
      pending: false,
      plan: { blocked: "Somebody moved it" },
    });
  });
  it("keeps a thing in the hand when it does not fit, for another try", async () => {
    const { asked, calls, editor, ui } = bench();
    calls.plan.mockResolvedValueOnce(
      JSON.stringify({
        ...{ lines: [], warnings: [], basis: "" },
        blocked: "Another ship is in the way",
      }),
    );
    editor.key(key("KeyM"), ship);
    editor.point({ x: 40, y: 12 }, true);
    editor.put();
    await settle();
    expect(ui.review.open).not.toHaveBeenCalled();
    expect(asked).toHaveLength(0);
    expect(editor.carrying()).toBe(true);
    editor.put();
    await settle();
    expect(JSON.parse(asked[0]!.changeJson)).toMatchObject({
      to: { x: 40, y: 12 },
    });
  });
  it("puts nobody where there is no floor", async () => {
    const { calls, editor } = bench();
    editor.key(key("KeyM"), { kind: "person", id: "p", name: "p" });
    editor.put();
    await settle();
    expect(calls.plan).not.toHaveBeenCalled();
    expect(editor.stop()).toBe(false);
  });
  it("forwards expectedRevision and re-plans when picking dispositions for unplaced items", async () => {
    const { asked, calls, editor, host, ui } = bench();
    (host as { vessel: DeveloperEditorHost["vessel"] }).vessel = (_, id) => ({
      systemId: "sys",
      x: 5,
      y: 5,
      heading: 0,
      name: id,
      design: PREFAB_SHIPS[0]!.id,
      revision: 7,
    });
    calls.plan
      .mockResolvedValueOnce(
        JSON.stringify({
          lines: [],
          warnings: [],
          basis: "",
          blocked: "1 entry has no place in the new design",
          unplaced: [
            {
              key: "item:i1",
              kind: "item",
              id: "i1",
              label: "Medkit ×1",
              reason: "Storage removed",
              options: [
                { value: "move-to-storage", label: "Move to ship storage" },
                { value: "remove", label: "Remove (Undo restores)" },
              ],
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          lines: ["Rebuilds ship", "Moves Medkit ×1 to ship storage"],
          warnings: [],
          basis: "b-resolved",
          unplaced: [
            {
              key: "item:i1",
              kind: "item",
              id: "i1",
              label: "Medkit ×1",
              reason: "Storage removed",
              options: [
                { value: "move-to-storage", label: "Move to ship storage" },
                { value: "remove", label: "Remove (Undo restores)" },
              ],
            },
          ],
        }),
      );

    const designTool = editor
      .tools(ship)
      .find((t) => "id" in t && t.id === "design");
    expect(designTool && "action" in designTool).toBe(true);
    if (designTool && "action" in designTool) designTool.action();
    await settle();
    const chosen = (host.choose as ReturnType<typeof vi.fn>).mock
      .calls[0]![1] as Array<{ run(): void }>;
    chosen[0]!.run();
    await settle();

    expect(
      JSON.parse(
        (calls.plan.mock.calls[0] as unknown as [{ changeJson: string }])[0]
          .changeJson,
      ),
    ).toMatchObject({
      do: "design",
      kind: "ship",
      id: "s1",
      expectedRevision: 7,
    });

    editor.drawTop(area as never);
    const props = ui.review.draw.mock.calls.at(-1)![0] as {
      onPickPlacement?: (k: string, v: string) => void;
      accept: () => void;
    };
    expect(props.onPickPlacement).toBeDefined();
    props.onPickPlacement!("item:i1", "move-to-storage");
    await settle();

    expect(
      JSON.parse(
        (calls.plan.mock.calls[1] as unknown as [{ changeJson: string }])[0]
          .changeJson,
      ),
    ).toMatchObject({
      do: "design",
      kind: "ship",
      id: "s1",
      expectedRevision: 7,
      placements: { "item:i1": "move-to-storage" },
    });

    editor.drawTop(area as never);
    (ui.review.draw.mock.calls.at(-1)![0] as { accept(): void }).accept();
    await settle();
    expect(asked).toHaveLength(1);
    expect(asked[0]!.basis).toBe("b-resolved");
  });
});
