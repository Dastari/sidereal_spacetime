import { expect, it, vi } from "vitest";
import type { DeveloperSystemProps } from "@sidereal/canvas-ui/developer";
import { newSystemMap } from "@sidereal/content/system-map";
import type { DraftChange, DraftDetail } from "@sidereal/sim/developer-draft";
import {
  editSystemMap,
  systemStepWords,
  type SystemCommand,
} from "@sidereal/sim/system-draft";
import type { Doc } from "./system-form";
import { createSystemsRoom, type DraftCalls } from "./systems";

/** The kit draws nothing here: what counts is what the room says and what it asks the server. */
vi.mock("@sidereal/canvas-ui/developer", () => {
  const drawn = (key: string) => (ui: Record<string, unknown>) => ({
    ...{ open: vi.fn(), close: vi.fn(), fit: vi.fn(), focus: vi.fn() },
    middle: () => undefined,
    draw: (...args: unknown[]) => {
      ui[key] = args.at(-1);
    },
  });
  return {
    createDeveloperSystem: drawn("view"),
    createDeveloperNameDialog: drawn("naming"),
  };
});
vi.mock("@sidereal/canvas-ui/kit", async (real) => ({
  ...(await real<object>()),
  createToasts: (ui: Record<string, unknown>) => ({
    push: (t: unknown) => ((ui.said as unknown[]) ??= []).push(t),
    ...{ draw: vi.fn(), dismiss: vi.fn() },
  }),
}));

const body = (id: string, kind: string, x: number, parentId?: string) => ({
  ...{ id, name: id, kind, x, y: 0, height: -80, radius: 30, seed: 1 },
  ...{ appearance: "rocky-r010", parentId },
});
const HOME: Doc = {
  ...newSystemMap("home", [
    { ...body("sun", "star", 0), seed: 3901 },
    body("cers", "planet", 5e6, "sun"),
    body("small", "moon", 5.2e6, "cers"),
  ]),
  ...{ name: "Home", radius: 2e7 },
};
/** A server that keeps drafts and refuses what is out of date. */
function bench(o: { may?: boolean; edit?: boolean } = {}) {
  const drafts = new Map<string, DraftDetail<Doc>>(),
    undos: SystemCommand[][] = [];
  const detail = (id: string): DraftDetail<Doc> =>
    id === "live:system:home"
      ? {
          ...{ id, kind: "system", name: "home", from: "home@1" },
          ...{ revision: "0", by: "", micros: "0", dropped: false },
          ...{ document: HOME, steps: [], problems: [] },
        }
      : drafts.get(id)!;
  const calls = {
    draftList: vi.fn(async () =>
      JSON.stringify({
        drafts: [...drafts.values()],
        designs: [{ id: "home", name: "Home", detail: "", plan: false }],
      }),
    ),
    draft: vi.fn(async ({ id }: { id: string }) => JSON.stringify(detail(id))),
    draftChange: vi.fn(
      async (a: Parameters<DraftCalls["draftChange"]>[0]): Promise<void> => {
        const was = drafts.get(a.draftId),
          c = JSON.parse(a.changeJson) as DraftChange<Doc, SystemCommand>;
        if (BigInt(was?.revision ?? 0) !== a.expectedRevision)
          throw Error("SenderError: Somebody else has changed this draft");
        const revision = String(a.expectedRevision + 1n);
        if (c.do === "open")
          drafts.set(a.draftId, {
            ...detail("live:system:home"),
            ...{ id: a.draftId, name: c.name, revision },
          });
        else if (c.do === "edit" || c.do === "undo") {
          const commands = c.do === "edit" ? c.commands : undos.pop()!,
            { document, undo } = editSystemMap(was!.document, commands, true);
          if (c.do === "edit") undos.push(undo);
          drafts.set(a.draftId, {
            ...{ ...was!, document, revision },
            steps: undos.map((_, n) => ({
              ...{ n, by: "", micros: "0", undone: false },
              words: systemStepWords(was!.document, document),
            })),
          });
        }
      },
    ),
  };
  const ui = { invalidate: vi.fn() } as unknown as {
      view: DeveloperSystemProps;
      said?: { title: string; detail?: string }[];
    },
    live = vi.fn(),
    choose = vi.fn(),
    room = createSystemsRoom(ui as never, {
      ask: async (question) => JSON.parse(await question(calls)),
      may: () => o.may ?? true,
      live: o.edit === false ? undefined : live,
      ...{ choose, systemId: () => "home", things: async () => [] },
      show: vi.fn(),
    });
  const settle = async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
    room.draw({ x: 0, y: 0, w: 1400, h: 800 });
    return ui.view;
  };
  const press = async (id: string) => {
    const tool = [...ui.view.tools, ...(ui.view.form?.tools ?? [])].find(
      (t) => t.id === id,
    ) as unknown as { action?: () => void; change?: (on: boolean) => void };
    (tool.action ?? (() => tool.change!(true)))();
    return settle();
  };
  return { room, ui, calls, live, choose, drafts, settle, press };
}
const place = (v: DeveloperSystemProps, id: string) => {
  const { x, y } = v.map!.bodies.find((b) => b.id === `bodies:${id}`)!;
  return { x, y };
};

it("shows the live map and changes nothing on it", async () => {
  const b = bench();
  b.room.open();
  let view = await b.settle();
  expect(view.detail).toBe("The live map");
  expect(view.move).toBeUndefined();
  expect(view.live).toBeUndefined();
  view.select("bodies:cers");
  view = await b.settle();
  expect(view.form!.groups[0]!.fields.every((f) => f.disabled)).toBe(true);
  expect(b.room.badge().world.label).toBe("LIVE MAP");
  expect(b.calls.draftChange).not.toHaveBeenCalled();
});
it("does not exist without the right to design", () => {
  const b = bench({ may: false });
  b.room.open();
  expect(b.room.any()).toBe(false);
  expect(b.calls.draftList).not.toHaveBeenCalled();
});
it("moves a planet with its moon in a draft, takes it back and goes live", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  let view = await b.press("draft");
  expect(view.detail).toBe("Like the live map");
  view.select("bodies:cers");
  view = await b.settle();
  view.move!("bodies:cers", { x: 5.5e6, y: 1e6 }, false);
  // Only shown while the pointer is down.
  expect(b.calls.draftChange).toHaveBeenCalledTimes(1);
  view = await b.settle();
  expect(place(view, "small")).toEqual({ x: 5.7e6, y: 1e6 });
  view.move!("bodies:cers", { x: 6e6, y: 1e6 }, true);
  view = await b.settle();
  expect(place(view, "cers")).toEqual({ x: 6e6, y: 1e6 });
  expect(place(view, "small")).toEqual({ x: 6.2e6, y: 1e6 });
  expect(view.detail).toBe("2 differences from the live map");

  view.live!.run();
  await b.settle();
  const [id] = [...b.drafts.keys()];
  expect(b.live).toHaveBeenCalledWith(
    { do: "map", draftId: id, revision: 2 },
    "Change Home for everybody?",
    "Go live",
  );
  b.room.steps().undo!.run();
  view = await b.settle();
  expect(place(view, "cers")).toEqual({ x: 5e6, y: 0 });
});
it("puts new things down like those that are there", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  await b.press("draft");
  b.ui.view.select("bodies:cers");
  await b.settle();
  for (const [tool, list] of [
    ["new-moon", "bodies"],
    ["new-fields", "fields"],
    ["new-zones", "zones"],
  ] as const) {
    let view = await b.press(tool);
    view.placing!.put({ x: 5.1e6, y: 2e5 });
    view = await b.settle();
    expect(view.placing).toBeUndefined();
    expect(view.selected).toMatch(new RegExp(`^${list}:`));
    if (list === "bodies")
      expect(
        view.map!.bodies.find((x) => x.id === view.selected)?.parentId,
      ).toBe("bodies:cers");
  }
  const [draft] = [...b.drafts.values()];
  expect(draft!.document.fields).toHaveLength(1);
  expect(draft!.document.zones).toHaveLength(1);
  // A field outside the system is refused here already, and stays in the hand.
  const steps = b.calls.draftChange.mock.calls.length;
  let view = await b.press("new-fields");
  view.placing!.put({ x: 9e7, y: 0 });
  view = await b.settle();
  expect(view.placing).toBeDefined();
  expect(b.ui.said!.at(-1)!.title).toBe("That is not possible");
  expect(b.calls.draftChange).toHaveBeenCalledTimes(steps);
});
it("sends quick steps one after the other and drops them all when one is refused", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  let view = await b.press("draft");
  for (const x of [1e6, 2e6, 3e6]) view.move!("bodies:cers", { x, y: 0 }, true);
  view = await b.settle();
  expect(
    b.calls.draftChange.mock.calls.map(([a]) => a.expectedRevision),
  ).toEqual([0n, 1n, 2n, 3n]);
  expect(place(view, "cers").x).toBe(3e6);
  // Somebody else works on it too.
  const [draft] = [...b.drafts.values()];
  b.drafts.set(draft!.id, { ...draft!, revision: "9" });
  for (const x of [4e6, 5e6]) view.move!("bodies:cers", { x, y: 0 }, true);
  view = await b.settle();
  expect(b.calls.draftChange).toHaveBeenCalledTimes(5);
  expect(b.ui.said!.at(-1)).toMatchObject({
    detail: "Somebody else has changed this draft",
  });
  expect(place(view, "cers").x).toBe(3e6);
});
it("keeps the number of asteroids when a field is stretched", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  await b.press("draft");
  let view = await b.press("new-fields");
  view.placing!.put({ x: 0, y: 5e6 });
  view = await b.settle();
  const count = () =>
    b.ui.view
      .form!.groups.flatMap((g) => g.fields)
      .find((f) => f.id === "count");
  expect(count()).toMatchObject({ value: 250 });
  view.reshape!("width", { x: 3e6, y: 5e6 }, true);
  view = await b.settle();
  expect(count()).toMatchObject({ value: 250 });
  expect([...b.drafts.values()][0]!.document.fields[0]!.width).toBeCloseTo(6e6);
});
it("places, edits, and lists jump gates and service depots on the map", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  await b.press("draft");
  let view = await b.press("new-gates");
  view.placing!.put({ x: 2e6, y: -1e6 });
  view = await b.settle();
  expect(view.selected).toMatch(/^gates:/);
  expect(view.form!.detail).toBe("Jump gate");
  const lookField = view
    .form!.groups.flatMap((g) => g.fields)
    .find((f) => f.id === "look") as { onChange: (v: string) => void };
  lookField.onChange("ring");
  view = await b.settle();
  expect([...b.drafts.values()][0]!.document.gates?.[0]?.look).toBe("ring");

  view = await b.press("new-depots");
  view.placing!.put({ x: -2e6, y: 1e6 });
  view = await b.settle();
  expect(view.selected).toMatch(/^depots:/);
  expect(view.form!.detail).toBe("Service depot");
  const radiusField = view
    .form!.groups.flatMap((g) => g.fields)
    .find((f) => f.id === "radius") as { onChange: (v: number) => void };
  radiusField.onChange(450);
  view = await b.settle();
  expect([...b.drafts.values()][0]!.document.depots?.[0]?.radiusM).toBe(450);
  expect(view.map!.points).toHaveLength(2);
  expect(view.outliner.nodes.map((n) => n.id)).toEqual(
    expect.arrayContaining(["gates", "depots"]),
  );
});
