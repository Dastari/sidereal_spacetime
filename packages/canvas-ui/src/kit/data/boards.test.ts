import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import {
  createKanban,
  moveKanbanCard,
  type KanbanCard,
  type KanbanMove,
} from "./kanban";
import {
  createScheduler,
  packLane,
  type ScheduleChange,
  type ScheduleTask,
} from "./scheduler";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const still = { reducedMotion: () => true };

const cards: KanbanCard[] = [
  { id: "a", column: "wait", title: "Weld frame" },
  { id: "b", column: "wait", title: "Fit pump" },
  { id: "c", column: "work", title: "Seal hull" },
  { id: "d", column: "work", title: "Test drive" },
  { id: "e", column: "done", title: "Refuel" },
];
const columns = [
  { id: "wait", title: "Waiting" },
  { id: "work", title: "Working", limit: 3 },
  { id: "done", title: "Done" },
];
const layout = (list: readonly KanbanCard[]) =>
  columns
    .map(
      ({ id }) =>
        list
          .filter((c) => c.column === id)
          .map((c) => c.id)
          .join("") || "-",
    )
    .join(" ");

test("a card's index counts the other cards of its column", () => {
  const move = (id: string, to: string, index: number) =>
    layout(moveKanbanCard(cards, { id, to, index }));
  expect(move("a", "wait", 1)).toBe("ba cd e");
  expect(move("a", "work", 1)).toBe("b cad e");
  expect(move("a", "done", 9)).toBe("b cd ea");
  expect(moveKanbanCard(cards, { id: "x", to: "work", index: 0 })).toBe(cards);
});

function boardFixture(width = 800) {
  const f = kitFixture(width, 500);
  let list: readonly KanbanCard[] = cards;
  const moves: KanbanMove[] = [];
  const open = vi.fn();
  const kanban = createKanban(f.ui, "board", { label: "Repairs", ...still });
  f.ui.modal = true;
  f.ui.draw = () =>
    kanban.draw(
      { x: 0, y: 0, w: width, h: 460 },
      {
        columns,
        cards: list,
        onOpen: open,
        onAdd: () => {},
        canMove: (m) =>
          m.to !== "done" || m.id !== "d" || "Test it before closing",
        onMove: (m) => {
          moves.push(m);
          list = moveKanbanCard(list, m);
        },
      },
    );
  f.paint();
  const drag = (from: string, x: number, y: number) => {
    const { rect } = f.find(from);
    f.pointer("pointerdown", rect.x + 20, rect.y + 15);
    f.pointer("pointermove", rect.x + 30, rect.y + 20);
    f.pointer("pointermove", x, y);
    f.paint();
    f.pointer("pointerup", x, y);
    f.paint();
  };
  return { ...f, kanban, moves, open, drag, layout: () => layout(list) };
}

test("cards drag between columns, up to the limit", () => {
  const f = boardFixture();
  const c = f.find("board/work:c").rect;
  f.drag("board/wait:a", c.x + 40, c.y + 4);
  expect(f.layout()).toBe("b acd e");
  // Working now holds its three.
  f.drag("board/wait:b", c.x + 40, c.y + 4);
  expect(f.layout()).toBe("b acd e");
  const e = f.find("board/done:e").rect;
  f.drag("board/work:d", e.x + 40, e.y + 4);
  expect(f.layout()).toBe("b acd e");
  f.drag("board/work:c", e.x + 40, e.y + e.h + 30);
  expect(f.layout()).toBe("b ad ec");
});

test("a column that refuses the dragged card shows no place for it", () => {
  const f = boardFixture();
  const { rect } = f.find("board/work:c");
  const lines = (x: number, y: number) => {
    f.pointer("pointermove", x, y);
    f.paint();
    let drawn = 0;
    f.ui.ctx.fillRect = (_x, _y, w, h) => {
      if (h === 3 && w > 100) drawn++;
    };
    f.paint();
    return drawn;
  };
  const from = f.find("board/work:d").rect;
  f.pointer("pointerdown", from.x + 20, from.y + 15);
  expect(lines(rect.x + 40, rect.y + 4)).toBeGreaterThan(0);
  // This card has to be tested before it is done.
  const done = f.find("board/done:e").rect;
  expect(lines(done.x + 40, done.y + 4)).toBe(0);
});

test("cards move from the keyboard, and Escape returns them", () => {
  const f = boardFixture();
  f.click("board/wait:a");
  f.key("Enter");
  expect(f.open).toHaveBeenCalledOnce();
  f.key("ArrowRight");
  expect(f.ui.focus).toBe("board/work-focus");
  f.key("ArrowLeft");
  f.key(" ");
  expect(f.kanban.lifted).toBe("a");
  f.key("ArrowRight");
  expect(f.layout()).toBe("b acd e");
  f.key("ArrowDown");
  expect(f.layout()).toBe("b cad e");
  expect(f.kanban.lifted).toBe("a");
  f.key("Escape");
  expect(f.layout()).toBe("ab cd e");
  f.key(" ");
  f.key("ArrowDown");
  f.key(" ");
  expect(f.layout()).toBe("ba cd e");
  expect(f.kanban.lifted).toBeUndefined();
});

test("the move menu lists columns and refuses with a reason", () => {
  const f = boardFixture();
  const { x, y } = f.find("board/work:d").rect;
  f.pointer("pointermove", x + 20, y + 10);
  f.paint();
  f.click("board/work:d/move");
  expect(f.find("board-menu-done").disabled).toBe(true);
  f.click("board-menu-up");
  expect(f.layout()).toBe("ab dc e");
});

test("columns collapse, and a narrow board shows one at a time", () => {
  const f = boardFixture();
  f.click("board-work-collapse");
  expect(f.has("board/work:c")).toBe(false);
  // A collapsed column still takes cards.
  const strip = f.find("board-work-expand").rect;
  f.drag("board/wait:a", strip.x + 10, strip.y + 100);
  expect(f.layout()).toBe("b cda e");
  f.click("board-work-expand");
  expect(f.has("board/work:c")).toBe(true);

  const phone = boardFixture(320);
  expect(phone.has("board/work:c")).toBe(false);
  phone.click("board-next");
  expect(phone.has("board/work:c")).toBe(true);
  expect(phone.has("board/wait:a")).toBe(false);
});

const T0 = new Date(2348, 5, 12, 8, 0).getTime(),
  MIN = 60_000;
const task = (
  id: string,
  lane: string,
  from: number,
  to: number,
  extra: Partial<ScheduleTask> = {},
): ScheduleTask => ({
  id,
  lane,
  label: id,
  start: T0 + from * MIN,
  end: T0 + to * MIN,
  ...extra,
});

test("overlapping tasks get rows of their own", () => {
  const { rows, count } = packLane([
    task("a", "x", 0, 60),
    task("b", "x", 30, 90),
    task("c", "x", 60, 80),
  ]);
  expect(count).toBe(2);
  expect([rows.get("a"), rows.get("b"), rows.get("c")]).toEqual([0, 1, 0]);
});

function plan() {
  const f = kitFixture(900, 400);
  let tasks: readonly ScheduleTask[] = [
    task("plate", "press", 30, 90),
    task("rod", "press", 120, 180, { locked: true }),
    task("wire", "loom", 60, 120),
  ];
  const changes: ScheduleChange[] = [];
  let selected = "";
  const schedule = createScheduler(f.ui, "plan", {
    label: "Production",
    ...still,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    schedule.draw(
      { x: 0, y: 0, w: 880, h: 300 },
      {
        lanes: [
          { id: "press", label: "Press" },
          { id: "loom", label: "Loom" },
          { id: "kiln", label: "Kiln", disabled: true },
        ],
        tasks,
        from: T0,
        to: T0 + 240 * MIN,
        now: T0 + 45 * MIN,
        blocks: [
          {
            lane: "loom",
            start: T0 + 180 * MIN,
            end: T0 + 240 * MIN,
            label: "Service",
          },
        ],
        snap: 10 * MIN,
        selected,
        onSelect: (id) => (selected = id),
        onChange: (c) => {
          changes.push(c);
          tasks = tasks.map((t) => (t.id === c.id ? { ...t, ...c } : t));
        },
      },
    );
  f.paint();
  const px = schedule.area.viewport.w / 240;
  const move = (name: string, dx: number, dy: number, at = 0.5) => {
    const { x, y, w, h } = f.find(name).rect;
    const sx = x + w * at,
      sy = y + h / 2;
    f.pointer("pointermove", sx, sy);
    f.pointer("pointerdown", sx, sy);
    f.pointer("pointermove", sx + dx / 2, sy + dy / 2);
    f.pointer("pointermove", sx + dx, sy + dy);
    f.paint();
    f.pointer("pointerup", sx + dx, sy + dy);
    f.paint();
  };
  return {
    ...f,
    schedule,
    changes,
    px,
    move,
    selected: () => selected,
    at: (id: string) => {
      const t = tasks.find((x) => x.id === id)!;
      return [t.lane, (t.start - T0) / MIN, (t.end - T0) / MIN];
    },
  };
}

test("tasks drag to another time and lane, and snap", () => {
  const f = plan();
  f.move("plan:plate", 43 * f.px, 45);
  expect(f.at("plate")).toEqual(["loom", 70, 130]);
  // Into the service period, onto a stopped machine, or when locked.
  f.move("plan:wire", 80 * f.px, 0);
  f.move("plan:wire", 0, 100);
  f.move("plan:rod", 30 * f.px, 0);
  expect(f.changes).toHaveLength(1);
});

test("the ends of a chosen task resize it", () => {
  const f = plan();
  f.click("plan:plate");
  expect(f.selected()).toBe("plate");
  f.move("plan:plate/end", 21 * f.px, 0);
  expect(f.at("plate")).toEqual(["press", 30, 110]);
  f.move("plan:plate/start", 400 * f.px, 0);
  // Never shorter than one step.
  expect(f.at("plate")).toEqual(["press", 100, 110]);
});

test("tasks are planned from the keyboard", () => {
  const f = plan();
  f.click("plan:plate");
  f.key("ArrowRight");
  expect(f.schedule.cursor).toBe("rod");
  f.key("ArrowDown");
  expect(f.schedule.cursor).toBe("wire");
  f.key(" ");
  f.key("ArrowRight");
  f.key("ArrowRight", { shiftKey: true });
  f.key("ArrowDown");
  f.key(" ");
  // The kiln is off, so the task stays lifted.
  expect(f.schedule.lifted).toBeDefined();
  f.key("ArrowUp");
  f.key(" ");
  expect(f.at("wire")).toEqual(["loom", 70, 140]);
  f.key(" ");
  f.key("ArrowRight");
  f.key("Escape");
  expect(f.changes).toHaveLength(1);
});

test("zoom keeps the plan at least as wide as the view", () => {
  const f = plan();
  const width = () => f.find("plan:rod").rect.w;
  const before = width();
  f.click("plan-in");
  expect(width()).toBeGreaterThan(before * 1.4);
  f.click("plan-out");
  f.click("plan-out");
  expect(width()).toBeCloseTo(before, 1);
});
