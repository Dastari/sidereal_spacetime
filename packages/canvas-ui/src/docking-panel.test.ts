import { expect, it, vi } from "vitest";
import {
  createDockingPanel,
  dockingRevision,
  type DockingPanelState,
} from "./docking-panel";
import { serviceTestUi } from "./kit/test-ui";

const area = { x: 12, y: 100, w: 400, h: 600 };
const base: DockingPanelState = {
  station: "Keystone",
  phase: "",
  rangeM: 640,
  free: [
    { id: "N1", place: "The Wharf" },
    { id: "N2", place: "The Wharf" },
    { id: "P2", place: "Hangars" },
  ],
  berthId: "",
  queue: 0,
  pending: false,
};
function draw(
  panel: ReturnType<typeof createDockingPanel>,
  change: Partial<DockingPanelState> = {},
  room = area,
) {
  const buttons = new Map<string, () => void>();
  const words: string[] = [],
    labels: string[] = [];
  const ui = serviceTestUi({
    button: ((id: string, label: string, _r: unknown, run: () => void) => {
      buttons.set(id, run);
      labels.push(label);
    }) as never,
    text: ((text: string) => words.push(text)) as never,
  });
  const actions = {
    requestBerth: vi.fn(),
    cancelBerth: vi.fn(),
    leaveBerth: vi.fn(),
    dockByItself: vi.fn(),
    undockByItself: vi.fn(),
    moveCargo: vi.fn(),
    stopCargo: vi.fn(),
    useGate: vi.fn(),
    keepGuns: vi.fn(),
  };
  const changed = vi.fn();
  const rect = panel.draw(ui, room, { ...base, ...change }, actions, changed);
  const toggles = new Map(
    ui.hits.map((hit) => [hit.id, () => void hit.action?.()]),
  );
  return { buttons, labels, toggles, words, actions, changed, rect };
}

it("lets a ship ask that this page does not know (#1603)", () => {
  const panel = createDockingPanel(),
    { buttons, words } = draw(panel, { unsure: true });
  expect([...buttons.keys()]).toEqual(["dock-ask"]);
  expect(words.join(" ")).toContain(
    "Ask the station which berth fits your ship.",
  );
  expect(words.join(" ")).not.toContain("3 free berths fit your ship.");
  expect(dockingRevision({ ...base, unsure: true })).not.toBe(
    dockingRevision(base),
  );
});

it("does not count an explanatory cargo bay as a berth that fits (#2113)", () => {
  const panel = createDockingPanel();
  const change = {
    free: [base.free[0]!, { id: "C1", place: "Cargo bay", unfit: true }],
  };
  const closed = draw(panel, change);
  expect(closed.words).toContain("1 free berth fits your ship.");
  closed.buttons.get("dock-ask")!();
  expect(draw(panel, change).buttons.has("dock-C1")).toBe(true);
});

it("opens the free berths and asks for one, or for any", () => {
  const panel = createDockingPanel();
  const closed = draw(panel);
  expect([...closed.buttons.keys()]).toEqual(["dock-ask"]);
  expect(closed.words).toContain("3 free berths fit your ship.");
  expect(
    draw(createDockingPanel(), { collarsOnly: true }).words.join(" "),
  ).toContain("Too large for a landing pad: your ship docks at a collar.");
  closed.buttons.get("dock-ask")!();
  expect(closed.changed).toHaveBeenCalled();
  const open = draw(panel);
  expect([...open.buttons.keys()]).toEqual([
    "dock-any",
    "dock-N1",
    "dock-N2",
    "dock-P2",
  ]);
  expect(open.rect.h).toBeGreaterThan(closed.rect.h);
  open.buttons.get("dock-N2")!();
  expect(open.actions.requestBerth).toHaveBeenCalledWith("N2");
  open.buttons.get("dock-any")!();
  expect(open.actions.requestBerth).toHaveBeenCalledWith("");
  // The answer closes the list.
  draw(panel, { phase: "assigned", berthId: "N2" });
  expect([...draw(panel).buttons.keys()]).toEqual(["dock-ask"]);
});

it("says what to do next, with distance, speed and sideways offset", () => {
  const { words, buttons, actions } = draw(createDockingPanel(), {
    phase: "assigned",
    berthId: "N2",
    approach: {
      text: "Fly down the lane to N2.",
      distanceM: 212.4,
      speedMs: 8.31,
      offsetM: -4.2,
    },
  });
  expect(words.join(" ")).toContain("down the lane");
  for (const word of ["N2", "212 m", "8.3 m/s", "4 m"])
    expect(words).toContain(word);
  buttons.get("dock-cancel")!();
  expect(actions.cancelBerth).toHaveBeenCalled();
});

it("offers the docking control of a station that has one, and flying by hand again", () => {
  const kept = {
      phase: "assigned",
      berthId: "N2",
      approach: { text: "Turn left.", distanceM: 90, speedMs: 4, offsetM: 1 },
    },
    none = draw(createDockingPanel(), kept),
    offer = draw(createDockingPanel(), { ...kept, control: true });
  // Without the service there is not a word about it.
  expect([...none.buttons.keys()]).toEqual(["dock-cancel"]);
  expect(none.words.join(" ")).not.toMatch(/control|dock/i);
  expect(offer.words.join(" ")).toContain("docking control can dock for you");
  expect([...offer.buttons.keys()]).toEqual(["dock-self", "dock-cancel"]);
  offer.buttons.get("dock-self")!();
  expect(offer.actions.dockByItself).toHaveBeenCalledWith(true);
  const flying = draw(createDockingPanel(), {
    ...{ ...kept, control: true },
    flies: "in",
  });
  // It does not tell the pilot where to steer now.
  expect(flying.words.join(" ")).toMatch(
    /Docking control flies.*Any flight key/,
  );
  expect(flying.words.join(" ")).not.toContain("Turn left");
  expect([...flying.buttons.keys()]).toEqual(["dock-by-hand"]);
  flying.buttons.get("dock-by-hand")!();
  expect(flying.actions.dockByItself).toHaveBeenCalledWith(false);
  expect(
    draw(createDockingPanel(), { ...kept, flies: "waits" }).words.join(" "),
  ).toContain("in the way");
});

it("offers the same service on the way out, and undocking by hand under it", () => {
  const docked = { phase: "docked", berthId: "N2" },
    offer = draw(createDockingPanel(), { ...docked, control: true });
  expect(offer.words.join(" ")).toContain("docking control can fly you out");
  expect([...offer.buttons.keys()]).toEqual(["dock-out", "dock-leave"]);
  offer.buttons.get("dock-out")!();
  expect(offer.actions.undockByItself).toHaveBeenCalled();
  expect(offer.actions.dockByItself).not.toHaveBeenCalled();
  // Also while the clamps let go, and after the berth is free again.
  for (const phase of ["releasing", "departing"]) {
    const { words, buttons } = draw(createDockingPanel(), {
      ...{ phase, flies: "out" },
    });
    expect(words.join(" ")).toContain("Docking control flies");
    expect([...buttons.keys()]).toEqual(["dock-by-hand"]);
  }
});

it("says when a berth is no longer kept, but not after the pilot gave it up", () => {
  const panel = createDockingPanel(),
    lost = "Berth N2 is no longer kept for you. Ask again.",
    kept = { phase: "assigned", berthId: "N2" };
  draw(panel, kept);
  expect(draw(panel).words.join(" ")).toContain(lost);
  draw(panel, kept).buttons.get("dock-cancel")!();
  // The answer of the server takes a moment.
  draw(panel, kept);
  expect(draw(panel).words.join(" ")).not.toContain(lost);
});

it("calls a landing pad a pad, in the list and afterwards", () => {
  const panel = createDockingPanel(),
    pad = { kind: "pad", place: "Landing pads" } as const;
  draw(panel, { free: [{ id: "P2", ...pad }] }).buttons.get("dock-ask")!();
  expect(draw(panel, { free: [{ id: "P2", ...pad }] }).labels).toContain(
    "Pad P2",
  );
  draw(panel, { phase: "assigned", berthId: "P2", kind: "pad" });
  expect(draw(panel).words.join(" ")).toContain("Pad P2 is no longer kept");
});

it("lets a ship that waits for one berth take another one (#1682)", () => {
  const panel = createDockingPanel(),
    hold = { phase: "hold", queue: 1 },
    closed = draw(panel, hold);
  expect([...closed.buttons.keys()]).toEqual(["dock-other", "dock-cancel"]);
  closed.buttons.get("dock-other")!();
  const open = draw(panel, hold);
  expect([...open.buttons.keys()]).toEqual([
    "dock-any",
    "dock-N1",
    "dock-N2",
    "dock-P2",
    "dock-cancel",
  ]);
  open.buttons.get("dock-N1")!();
  expect(open.actions.requestBerth).toHaveBeenCalledWith("N1");
  // Nothing is free: it can only wait or leave.
  expect([
    ...draw(createDockingPanel(), { ...hold, free: [] }).buttons.keys(),
  ]).toEqual(["dock-cancel"]);
});

it("offers the queue, undocking and nothing at all when a ship cannot dock", () => {
  const wait = draw(createDockingPanel(), { free: [] });
  wait.buttons.get("dock-queue")!();
  expect(wait.actions.requestBerth).toHaveBeenCalledWith("");
  const docked = draw(createDockingPanel(), { phase: "docked", berthId: "N2" });
  docked.buttons.get("dock-leave")!();
  expect(docked.actions.leaveBerth).toHaveBeenCalled();
  expect(draw(createDockingPanel(), { phase: "clamping" }).buttons.size).toBe(
    0,
  );
  const refused = draw(createDockingPanel(), {
    refusal: "This ship has no airlock that can open to a station.",
  });
  expect(refused.buttons.size).toBe(0);
});

it("unloads and loads at a cargo bay, and says why crates wait", () => {
  const at = (cargo: DockingPanelState["cargo"]) =>
    draw(createDockingPanel(), { phase: "docked", berthId: "C1", cargo });
  const idle = at({ aboard: 6, waiting: 0, flying: 0, stored: 1 });
  expect([...idle.buttons.keys()]).toEqual([
    "dock-unload",
    "dock-load",
    "dock-leave",
  ]);
  expect(idle.words).toContain("6 crates aboard, 1 at the station.");
  idle.buttons.get("dock-unload")!();
  idle.buttons.get("dock-load")!();
  expect(idle.actions.moveCargo.mock.calls).toEqual([[false], [true]]);
  const busy = at({
    aboard: 0,
    waiting: 3,
    flying: 2,
    stored: 0,
    wait: "Landing zone full",
  });
  expect(busy.words.join(" ")).toContain("Landing zone full");
  busy.buttons.get("dock-stop")!();
  expect(busy.actions.stopCargo).toHaveBeenCalled();
});

it("keeps the guns fed in a jump, only for somebody who learned it", () => {
  const drive = (guns?: boolean) => ({
    free: [],
    gate: {
      ...{ title: "Ready", tone: "ready" as const, text: "To Waypoint.", guns },
      command: { id: "open" as const, text: "Start jump drive" },
    },
  });
  const without = draw(createDockingPanel(), drive());
  expect([...without.toggles.keys()]).toEqual([]);
  const off = draw(createDockingPanel(), drive(false));
  expect(off.rect.h).toBeGreaterThan(without.rect.h);
  off.toggles.get("gate-guns")!();
  expect(off.actions.keepGuns).toHaveBeenCalledWith(true);
  expect(dockingRevision({ ...base, ...drive(true) })).not.toBe(
    dockingRevision({ ...base, ...drive(false) }),
  );
});

it("paints again only when something readable changes", () => {
  const a = dockingRevision(base);
  expect(dockingRevision({ ...base, rangeM: 640.3 })).toBe(a);
  expect(dockingRevision({ ...base, rangeM: 646 })).not.toBe(a);
  expect(dockingRevision(undefined)).toBe("");
});

it("keeps every button inside the panel in a small window", () => {
  const place = (id: string) =>
    /^N/.test(id) ? "The Wharf" : /^L/.test(id) ? "Liner gates" : id;
  const every = [..."N1 N2 N3 N4 L1 L2 P1 P2 P3 P4 EVA-S C1".split(" ")].map(
    (id) => ({ id, place: place(id) }),
  );
  const cargo = { aboard: 4, waiting: 0, flying: 0, stored: 12 };
  const faults: string[] = [];
  // The room left over the readings: 1280 x 720 and 960 x 540 give 264; 220 is a window 500 high.
  for (const [w, h] of [
    [936, 264],
    [924, 256],
    [820, 220],
    [366, 420],
    [1398, 520],
  ] as const)
    for (const pointerType of ["mouse", "touch"] as const) {
      const panel = createDockingPanel();
      const paint = (change: Partial<DockingPanelState>) => {
        const at: { id: string; x: number; y: number; w: number; h: number }[] =
          [];
        const runs = new Map<string, () => void>();
        const ui = serviceTestUi({
          button: ((
            id: string,
            _label: string,
            r: { x: number; y: number; w: number; h: number },
            run: () => void,
          ) => {
            at.push({ id, ...r });
            runs.set(id, run);
          }) as never,
        });
        Object.assign(ui, { pointerType });
        const r = panel.draw(
          ui,
          { x: 12, y: 100, w, h },
          { ...base, free: every, ...change },
          {
            requestBerth: vi.fn(),
            cancelBerth: vi.fn(),
            leaveBerth: vi.fn(),
            dockByItself: vi.fn(),
            undockByItself: vi.fn(),
            moveCargo: vi.fn(),
            stopCargo: vi.fn(),
            useGate: vi.fn(),
          },
          vi.fn(),
        );
        for (const [i, b] of at.entries()) {
          const inside =
            b.x >= r.x &&
            b.y >= r.y &&
            b.x + b.w <= r.x + r.w + 0.01 &&
            b.y + b.h <= r.y + r.h &&
            r.h <= h &&
            r.w <= w;
          const covered = at
            .slice(0, i)
            .some(
              (o) =>
                o.x < b.x + b.w - 0.01 &&
                b.x < o.x + o.w - 0.01 &&
                o.y < b.y + b.h &&
                b.y < o.y + o.h,
            );
          if (!inside || covered)
            faults.push(`${b.id} ${w}x${h} ${pointerType}`);
        }
        return { at, runs };
      };
      paint({}).runs.get("dock-ask")!();
      expect(paint({}).at).toHaveLength(13);
      paint({ error: "No berth is free that fits this ship right now." });
      paint({ phase: "docked", berthId: "C1", cargo });
      paint({ phase: "docked", berthId: "C1", cargo, error: "Stand clear." });
    }
  expect(faults).toEqual([]);
});

it("shows a jump gate with its own command and no berths", () => {
  const { buttons, words, actions } = draw(createDockingPanel(), {
    free: [],
    gate: {
      title: "Ready",
      tone: "ready",
      text: "Leads to the far gate.",
      command: { id: "open", text: "Open the gate" },
    },
  });
  expect([...buttons.keys()]).toEqual(["gate-open"]);
  expect(words).toEqual(
    expect.arrayContaining(["Ready", "Leads to the far gate."]),
  );
  buttons.get("gate-open")!();
  expect(actions.useGate).toHaveBeenCalledWith("open");
});

it("is one row with the next thing to do where nothing else fits", () => {
  const panel = createDockingPanel(),
    low = { ...area, h: 60 };
  const asked = draw(panel, {}, low);
  expect(asked.rect.h).toBeLessThanOrEqual(60);
  asked.buttons.get("dock-ask")!();
  // There is no room to choose: any berth.
  expect(asked.actions.requestBerth).toHaveBeenCalledWith("");
  const jump = draw(
    panel,
    {
      gate: {
        ...{ title: "Ready", tone: "ready", text: "Hold still." },
        command: { id: "open", text: "Charge" },
      },
    },
    low,
  );
  jump.buttons.get("gate-open")!();
  expect(jump.actions.useGate).toHaveBeenCalledWith("open");
  expect(jump.words).toContain("Hold still.");
});
