import { AMBIENCE_LOOKS } from "@sidereal/content/ambience";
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
function bench(o: { may?: boolean; edit?: boolean; home?: Doc } = {}) {
  const drafts = new Map<string, DraftDetail<Doc>>(),
    undos: SystemCommand[][] = [];
  const detail = (id: string): DraftDetail<Doc> =>
    id === "live:system:home"
      ? {
          ...{ id, kind: "system", name: "home", from: "home@1" },
          ...{ revision: "0", by: "", micros: "0", dropped: false },
          ...{ document: o.home ?? HOME, steps: [], problems: [] },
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
            ...("document" in c && { document: c.document }),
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
    visit = vi.fn(),
    choose = vi.fn(),
    room = createSystemsRoom(ui as never, {
      ask: async (question) => JSON.parse(await question(calls)),
      may: () => o.may ?? true,
      live: o.edit === false ? undefined : live,
      ...{ choose, visit, systemId: () => "home", things: async () => [] },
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
  return { room, ui, calls, live, visit, choose, drafts, settle, press };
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
it("shows an area in the world while it is changed, and a slider is one step", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  let view = await b.press("draft");
  view = await b.press("new-zones");
  view.placing!.put({ x: 5.1e6, y: 2e5 });
  view = await b.settle();
  view = await b.press("world");
  expect(view.world).toBe(true);
  expect(b.visit).toHaveBeenCalledWith({
    ...{ x: 5.1e6, y: 2e5, systemId: "home" },
  });
  const field = (id: string) =>
      b.ui.view
        .form!.groups.flatMap((g) => g.fields)
        .find((f) => f.id === id) as unknown as {
        value: unknown;
        onChange: (v: unknown) => void;
        onReset?: () => void;
      },
    fog = () => {
      const zone = b.room.region("home")!.zones!.find((z) => !z.root)!;
      return { sky: zone.backgroundId, ...zone.ambience };
    };
  field("ambience-look").onChange("dark-field");
  await b.settle();
  expect(fog()).toEqual({ look: "dark-field", sky: "green-storm" });
  expect(field("ambience-fog-density").value).toBe(
    AMBIENCE_LOOKS.find(({ id }) => id === "dark-field")!.ambience.fog!.density,
  );

  // Where two areas overlap, the one with the higher rank is seen.
  field("priority").onChange(3);
  await b.settle();
  const zone = () =>
    b.room.region("home")!.zones!.find((z) => !z.root)!.priority;
  expect(zone()).toBe(3);
  field("priority").onChange(0);
  await b.settle();
  expect(zone()).toBeUndefined();

  expect(field("area-intensity").value).toBe(100);
  field("area-intensity").onChange(200);
  await b.settle();
  expect(fog().intensityPct).toBe(200);
  field("area-intensity").onChange(100);
  await b.settle();
  const motion = () => field("ambience-fog-motion");
  expect(motion().value).toBe("streaks");
  motion().onChange("smoke");
  await b.settle();
  expect(fog().fog).toEqual({ smoke: 1 });
  motion().onReset!();
  await b.settle();
  expect(motion().value).toBe("streaks");
  const steps = b.calls.draftChange.mock.calls.length;
  vi.useFakeTimers();
  for (const v of [0.8, 0.6, 0.5]) {
    field("ambience-fog-density").onChange(v);
    b.room.draw({ x: 0, y: 0, w: 1400, h: 800 });
    // Seen at once.
    expect(fog().fog).toEqual({ density: v });
  }
  expect(b.calls.draftChange).toHaveBeenCalledTimes(steps);
  vi.advanceTimersByTime(1000);
  vi.useRealTimers();
  await b.settle();
  expect(b.calls.draftChange).toHaveBeenCalledTimes(steps + 1);
  field("ambience-fog-density").onReset!();
  await b.settle();
  expect(fog()).toEqual({ look: "dark-field", sky: "green-storm" });
  expect(b.room.region("elsewhere")).toBeUndefined();
});
it("bends the line on both sides of a round point by hand", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  await b.press("draft");
  let view = await b.press("new-zones");
  view.placing!.put({ x: 0, y: 5e6 });
  view = await b.settle();
  const zone = () => [...b.drafts.values()][0]!.document.zones![0]!,
    set = (id: string, to: unknown) => {
      const field = b.ui.view
        .form!.groups.flatMap((g) => g.fields)
        .find((f) => f.id === id);
      (field as { onChange: (v: unknown) => void }).onChange(to);
      return b.settle();
    },
    bends = () =>
      b.ui.view.handles!.filter((h) => h.id.startsWith("bend")).length;
  await set("shape", "polygon");
  b.ui.view.pickHandle!("point-0");
  view = await b.settle();
  expect(bends()).toBe(0);
  view = await set("round", true);
  expect(bends()).toBe(2);
  const at = zone().vertices[0]!,
    pull = (x: number, y: number) => {
      const { x: zx, y: zy } = zone();
      const to = { x: zx + at.x + x, y: zy + at.y + y };
      b.ui.view.pickHandle!("bend-out");
      b.ui.view.reshape!("bend-out", to, true);
      return b.settle();
    };
  await pull(3000, 0);
  let bent = zone().vertices[0]!;
  expect(bent.out).toEqual({ x: 3000, y: 0 });
  // The other side keeps in line with it.
  expect(bent.in!.x).toBeLessThan(0);
  expect(bent.in!.y).toBeCloseTo(0);
  await set("even", false);
  const before = zone().vertices[0]!.in;
  await pull(0, 4000);
  bent = zone().vertices[0]!;
  expect(bent.out).toEqual({ x: 0, y: 4000 });
  expect(bent.in).toEqual(before);
});
it("keeps the number of asteroids when a legacy field is stretched", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  await b.press("draft");
  let view = await b.press("new-fields");
  view.placing!.put({ x: 0, y: 5e6 });
  view = await b.settle();
  const fieldById = (id: string) =>
    b.ui.view.form!.groups.flatMap((g) => g.fields).find((f) => f.id === id);
  // Switch to legacy ellipsoid shape and confirm fixed asteroid count is preserved on resize.
  (fieldById("shape") as { onChange: (v: string) => void }).onChange(
    "ellipsoid",
  );
  view = await b.settle();
  expect(fieldById("count")).toMatchObject({ value: 250 });
  view.reshape!("width", { x: 3e6, y: 5e6 }, true);
  view = await b.settle();
  expect(fieldById("count")).toMatchObject({ value: 250 });
  expect([...b.drafts.values()][0]!.document.fields[0]!.width).toBeCloseTo(6e6);
});
it("authors procedural ring/arc fields with density, materials, finds, live preview, and server limits", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  await b.press("draft");
  let view = await b.press("new-fields");
  view.placing!.put({ x: 0, y: 5e6 });
  view = await b.settle();

  const fieldById = (id: string) =>
    b.ui.view.form!.groups.flatMap((g) => g.fields).find((f) => f.id === id);
  const currentField = () => [...b.drafts.values()][0]!.document.fields[0]!;

  // Starts as a procedural ring with inner hole + live rock preview dots + 3-day stats.
  expect(currentField().procedural).toBe(true);
  expect(currentField().shape).toBe("ring");
  expect(view.map!.areas[0]!.holes?.length).toBe(1);
  expect(view.map!.previewDots!.length).toBeGreaterThan(0);
  expect(fieldById("est-rocks")).toBeDefined();

  // Anchor to planet cers, trim to a 180-degree arc, adjust density, add water-ice & loot-crate find.
  (fieldById("anchor") as { onChange: (v: string) => void }).onChange("cers");
  view = await b.settle();
  expect(currentField().anchorBodyId).toBe("cers");
  (fieldById("arcSweep") as { onChange: (v: number) => void }).onChange(180);
  view = await b.settle();
  expect(view.map!.areas[0]!.holes).toBeUndefined(); // Arc wedge has no inner hole loop.
  expect(view.handles!.map((h) => h.id)).toEqual(
    expect.arrayContaining(["outer", "inner", "arc-start", "arc-end"]),
  );

  (fieldById("density") as { onChange: (v: number) => void }).onChange(50);
  view = await b.settle();
  (fieldById("mat-water-ice") as { onChange: (v: number) => void }).onChange(
    40,
  );
  view = await b.settle();
  (fieldById("find-loot-crate") as { onChange: (v: number) => void }).onChange(
    15,
  );
  view = await b.settle();

  expect(currentField().density).toBe(50);
  expect(
    currentField().materials?.some(
      (m) => m.materialId === "water-ice" && m.chancePct === 40,
    ),
  ).toBe(true);
  expect(
    currentField().finds?.some(
      (f) => f.kind === "loot-crate" && f.chancePct === 15,
    ),
  ).toBe(true);
  expect(fieldById("yield-water-ice")).toBeDefined();
  expect(fieldById("find-est-loot-crate")).toBeDefined();

  // Server-exact limit check refuses density above FIELD_LIMITS.maxDensityPerKm2 (100).
  const beforeCalls = b.calls.draftChange.mock.calls.length;
  (fieldById("density") as { onChange: (v: number) => void }).onChange(250);
  await b.settle();
  expect(b.ui.said!.at(-1)!.title).toBe("That is not possible");
  expect(b.calls.draftChange).toHaveBeenCalledTimes(beforeCalls);
  expect(currentField().density).toBe(50);

  // Ready to publish through Go live.
  view.live!.run();
  await b.settle();
  expect(b.live).toHaveBeenCalledTimes(1);
});
it("paints blob fields with add, erase, and density brushes and undoes a stroke atomically", async () => {
  const b = bench();
  b.room.open();
  await b.settle();
  await b.press("draft");
  let view = await b.press("new-fields");
  view.placing!.put({ x: 1e6, y: 1e6 });
  view = await b.settle();

  const fieldById = (id: string) =>
    b.ui.view.form!.groups.flatMap((g) => g.fields).find((f) => f.id === id);
  const currentField = () => [...b.drafts.values()][0]!.document.fields[0]!;

  // Switch to painted blob shape -> starter add stroke created, brush toolbar appears.
  (fieldById("shape") as { onChange: (v: string) => void }).onChange("blob");
  view = await b.settle();
  expect(currentField().shape).toBe("blob");
  expect(currentField().strokes).toHaveLength(1);

  // Activate Add brush, drag a multi-dab stroke across the map -> committed as ONE undoable step.
  view = await b.press("brush-add");
  expect(view.paint?.op).toBe("add");
  const beforeStrokeCalls = b.calls.draftChange.mock.calls.length;
  view.paint!.stroke({ x: 1.001e6, y: 1.001e6 }, "start");
  view.paint!.stroke({ x: 1.002e6, y: 1.001e6 }, "move");
  view.paint!.stroke({ x: 1.003e6, y: 1.001e6 }, "move");
  // Still only previewing while dragging — zero server edits sent yet.
  expect(b.calls.draftChange).toHaveBeenCalledTimes(beforeStrokeCalls);
  view.paint!.stroke({ x: 1.003e6, y: 1.001e6 }, "end");
  view = await b.settle();
  expect(b.calls.draftChange).toHaveBeenCalledTimes(beforeStrokeCalls + 1);
  expect(currentField().strokes!.length).toBeGreaterThan(1);
  const afterAddCount = currentField().strokes!.length;

  // Erase brush & Density brush strokes also commit cleanly.
  view = await b.press("brush-erase");
  expect(view.paint?.op).toBe("erase");
  view.paint!.stroke({ x: 1.002e6, y: 1.001e6 }, "start");
  view.paint!.stroke({ x: 1.002e6, y: 1.001e6 }, "end");
  view = await b.settle();
  expect(currentField().strokes!.at(-1)!.op).toBe("erase");

  view = await b.press("brush-density");
  expect(view.paint?.op).toBe("density");
  view.paint!.stroke({ x: 1.001e6, y: 1.001e6 }, "start");
  view.paint!.stroke({ x: 1.001e6, y: 1.001e6 }, "end");
  view = await b.settle();
  expect(currentField().strokes!.at(-1)!.op).toBe("density");

  // Undo reverts the density brush stroke, then erase, then the entire multi-dab add stroke in one step each.
  b.room.steps().undo!.run();
  await b.settle();
  b.room.steps().undo!.run();
  await b.settle();
  expect(currentField().strokes!.length).toBe(afterAddCount);
  b.room.steps().undo!.run();
  await b.settle();
  expect(currentField().strokes).toHaveLength(1);

  // Esc stops brush painting cleanly.
  expect(b.room.stop()).toBe(true);
  view = await b.settle();
  expect(view.paint).toBeUndefined();
});
it("places, edits, and lists jump gates and service depots on the map", async () => {
  const depot = { id: "depot", name: "Depot", x: -2e6, y: 1e6, radiusM: 250 },
    b = bench({ home: { ...HOME, depots: [depot] } });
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

  // A second gate, and the choice at one end connects both.
  const [first] = [...b.drafts.values()][0]!.document.gates!;
  view = await b.press("new-gates");
  view.placing!.put({ x: 2e6 + 900, y: -1e6 });
  view = await b.settle();
  const field = (id: string) =>
    view.form!.groups.flatMap((g) => g.fields).find((f) => f.id === id) as {
      value: string;
      onChange: (v: string) => void;
    };
  expect(field("room").value).toContain("100 m more room");
  field("leads").onChange(first!.id);
  view = await b.settle();
  const gates = () => [...b.drafts.values()][0]!.document.gates!;
  expect(new Set(gates().map(({ name }) => name)).size).toBe(2);
  expect(gates().map((g) => g.destinationGateId)).toEqual([
    gates()[1]!.id,
    first!.id,
  ]);
  field("leads").onChange("");
  view = await b.settle();
  expect(gates().map((g) => g.destinationGateId)).toEqual([
    undefined,
    undefined,
  ]);

  // The depot that is there can be changed, and no other can be added.
  expect(view.tools.map((t) => t.id)).not.toContain("new-depots");
  view.select("depots:depot");
  view = await b.settle();
  expect(view.form!.detail).toBe("Service depot");
  const radiusField = view
    .form!.groups.flatMap((g) => g.fields)
    .find((f) => f.id === "radius") as { onChange: (v: number) => void };
  radiusField.onChange(450);
  view = await b.settle();
  expect([...b.drafts.values()][0]!.document.depots?.[0]?.radiusM).toBe(450);
  expect(view.map!.points).toHaveLength(3);
  expect(view.outliner.nodes.map((n) => n.id)).toEqual(
    expect.arrayContaining(["gates", "depots"]),
  );
});

it.each(["zones", "fields"] as const)(
  "copies %s at a new position and undoes only that placement",
  async (list) => {
    const b = bench();
    b.room.open();
    await b.settle();
    await b.press("draft");
    const adding = await b.press("new-" + list);
    adding.placing!.put({ x: 5.1e6, y: 2e5 });
    await b.settle();
    const read = () => [...b.drafts.values()][0]!.document[list]!;
    const first = read()[0]!;
    let placing = await b.press("copy-area");
    expect(placing.placing!.label).toContain("copy");
    expect(b.room.stop()).toBe(true);
    expect(read()).toHaveLength(1);
    placing = await b.press("copy-area");
    placing.placing!.put({ x: 5.8e6, y: 3e5 });
    await b.settle();
    expect(read()).toHaveLength(2);
    const second = read()[1]!;
    expect(second.id).not.toBe(first.id);
    expect(second).toEqual({
      ...first,
      id: second.id,
      name: first.name + " copy",
      x: 5.8e6,
      y: 3e5,
    });
    b.room.steps().undo!.run();
    await b.settle();
    expect(read()).toEqual([first]);
  },
);

it("begins a new star system in a free place, and asks for its name before it goes live", async () => {
  const { room, choose, settle, live, drafts } = bench();
  room.open();
  const view = await settle();
  (
    view.tools.find((t) => t.id === "open") as unknown as { action(): void }
  ).action();
  const items = choose.mock.calls.at(-1)![1] as {
    id: string;
    run(): void;
  }[];
  items.find(({ id }) => id === "new-system")!.run();
  let now = await settle();
  now = await settle();
  const [draft] = [...drafts.values()],
    map = draft!.document;
  expect(now.map!.bodies).toHaveLength(1);
  expect(map.primaryStarId).toBe(map.bodies[0]!.id);
  expect(Math.hypot(map.center.x, map.center.y)).toBeGreaterThan(
    HOME.radius + map.radius,
  );
  expect(now.live).toMatchObject({
    blocked: "Give the star system a name first",
  });
  drafts.set(draft!.id, {
    ...draft!,
    document: { ...map, name: "Lodestar" },
  });
  room.refresh();
  now = await settle();
  expect(now.live!.blocked).toBeUndefined();
  now.live!.run();
  await settle();
  expect(live.mock.calls.at(-1)).toMatchObject([
    { do: "map", draftId: draft!.id },
    "Put Lodestar into the world?",
    "Go live",
  ]);
});
