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
    { id: "H2", place: "Hangars" },
  ],
  berthId: "",
  queue: 0,
  pending: false,
};
function draw(
  panel: ReturnType<typeof createDockingPanel>,
  change: Partial<DockingPanelState> = {},
) {
  const buttons = new Map<string, () => void>();
  const words: string[] = [];
  const ui = serviceTestUi({
    button: ((id: string, _label: string, _r: unknown, run: () => void) =>
      buttons.set(id, run)) as never,
    text: ((text: string) => words.push(text)) as never,
  });
  const actions = {
    requestBerth: vi.fn(),
    cancelBerth: vi.fn(),
    leaveBerth: vi.fn(),
    moveCargo: vi.fn(),
    stopCargo: vi.fn(),
  };
  const changed = vi.fn();
  const rect = panel.draw(ui, area, { ...base, ...change }, actions, changed);
  return { buttons, words, actions, changed, rect };
}

it("opens the free berths and asks for one, or for any", () => {
  const panel = createDockingPanel();
  const closed = draw(panel);
  expect([...closed.buttons.keys()]).toEqual(["dock-ask"]);
  expect(closed.words).toContain("3 free berths fit your ship.");
  closed.buttons.get("dock-ask")!();
  expect(closed.changed).toHaveBeenCalled();
  const open = draw(panel);
  expect([...open.buttons.keys()]).toEqual([
    "dock-any",
    "dock-N1",
    "dock-N2",
    "dock-H2",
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

it("paints again only when something readable changes", () => {
  const a = dockingRevision(base);
  expect(dockingRevision({ ...base, rangeM: 640.3 })).toBe(a);
  expect(dockingRevision({ ...base, rangeM: 646 })).not.toBe(a);
  expect(dockingRevision(undefined)).toBe("");
});
