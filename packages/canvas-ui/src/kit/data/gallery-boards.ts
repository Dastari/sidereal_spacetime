import { drawSpecimens, type KitPage } from "../gallery-page";
import { createKanban, moveKanbanCard, type KanbanCard } from "./kanban";
import { createScheduler, type ScheduleTask } from "./scheduler";

const jobs: readonly KanbanCard[] = [
  {
    id: "j1",
    column: "queue",
    title: "Replace coolant pump on reactor 2",
    icon: "gear",
    badge: { label: "Urgent", tone: "danger" },
    meta: "Nova",
    tone: "danger",
  },
  {
    id: "j2",
    column: "queue",
    title: "Reseal airlock 2",
    detail: "Seal kit in bay A4",
    icon: "oxygen",
    meta: "40 min",
  },
  { id: "j3", column: "queue", title: "Clean survey dish", meta: "15 min" },
  {
    id: "j4",
    column: "work",
    title: "Patch cargo bay B4",
    icon: "repair",
    detail: "Hull breach, 0.4 m",
    level: 0.62,
    levelTone: "warning",
    meta: "Bram",
  },
  {
    id: "j5",
    column: "work",
    title: "Reload turret pair",
    icon: "guns",
    level: 0.2,
    meta: "Rook",
  },
  {
    id: "j6",
    column: "check",
    title: "Fore shield calibration",
    icon: "shield",
    badge: { label: "Test at 80 %", tone: "warning" },
    meta: "Nova",
  },
  {
    id: "j7",
    column: "done",
    title: "Refuel at Kestrel Reach",
    icon: "flame",
    badge: { label: "Done", tone: "success" },
    locked: true,
  },
  {
    id: "j8",
    column: "done",
    title: "Service drone bay lift",
    icon: "ship",
    badge: { label: "Done", tone: "success" },
  },
];

export const kanbanPage: KitPage = {
  id: "kanban",
  title: "Kanban board",
  create: (ui) => {
    const board = createKanban(ui, "repairs", { label: "Repair jobs" });
    const loading = createKanban(ui, "repairs-loading", {
      label: "Loading jobs",
    });
    const columns = [
      { id: "queue", title: "Waiting" },
      { id: "work", title: "In progress", limit: 2, tone: "warning" as const },
      { id: "check", title: "Inspection" },
      { id: "done", title: "Finished", tone: "success" as const },
    ];
    let cards = jobs,
      added = 0;
    return ({ area }) =>
      drawSpecimens(ui, area, [
        {
          label: "Drag, use the card menu, or press Space and the arrow keys",
          height: 500,
          wide: true,
          draw: (r) =>
            board.draw(r, {
              columns,
              cards,
              onMove: (move) => {
                cards = moveKanbanCard(cards, move);
              },
              canMove: (move) =>
                move.to !== "done" ||
                cards.find((c) => c.id === move.id)?.column === "check" ||
                cards.find((c) => c.id === move.id)?.column === "done" ||
                "Inspect it first",
              onAdd: (column) => {
                cards = [
                  ...cards,
                  { id: `new${++added}`, column, title: `New job ${added}` },
                ];
              },
            }),
        },
        {
          label: "Loading",
          height: 220,
          wide: true,
          draw: (r) =>
            loading.draw(r, {
              columns: columns.slice(0, 3),
              cards: [],
              loading: true,
            }),
        },
      ]);
  },
};

const MIN = 60_000;
const start = new Date(2348, 5, 12, 6, 0).getTime();
const task = (
  id: string,
  lane: string,
  label: string,
  from: number,
  length: number,
  extra: Partial<ScheduleTask> = {},
): ScheduleTask => ({
  id,
  lane,
  label,
  start: start + from * MIN,
  end: start + (from + length) * MIN,
  ...extra,
});
const production: readonly ScheduleTask[] = [
  task("s1", "press", "Hull plate", 20, 130, {
    detail: "48 of 60",
    progress: 0.8,
    tone: "success",
  }),
  task("s2", "press", "Armour plate", 160, 200, { detail: "0 of 24" }),
  task("s3", "press", "Bracket set", 380, 90),
  task("s4", "loom", "Power cable", 60, 180, {
    detail: "120 of 260 m",
    progress: 0.46,
  }),
  task("s5", "loom", "Relay board", 200, 150, {
    problem: "Copper runs out at 11:10",
  }),
  task("s6", "kiln", "Ceramic tile", 0, 100, {
    progress: 1,
    tone: "muted",
    locked: true,
  }),
  task("s7", "kiln", "Heat shield", 300, 240, { detail: "12 of 12" }),
  task("s8", "assembler", "Coolant pump", 110, 90, {
    progress: 0.3,
    pending: true,
  }),
  task("s9", "assembler", "Thruster nozzle", 230, 260),
  task("s10", "assembler", "Bearing set", 260, 120, { tone: "warning" }),
];

export const schedulePage: KitPage = {
  id: "schedule",
  title: "Production schedule",
  create: (ui) => {
    const plan = createScheduler(ui, "production", {
      label: "Production queue",
    });
    let tasks = production,
      selected = "s2";
    const lanes = [
      { id: "press", label: "Plate press", detail: "Bay C1" },
      { id: "loom", label: "Cable loom", detail: "Bay C2" },
      { id: "kiln", label: "Kiln", detail: "Bay C3" },
      { id: "assembler", label: "Assembler", detail: "Bay D1" },
      {
        id: "smelter",
        label: "Smelter",
        detail: "Offline",
        disabled: true,
      },
    ];
    const blocks = [
      {
        lane: "press",
        start: start + 520 * MIN,
        end: start + 620 * MIN,
        label: "Tool change",
      },
      {
        start: start + 660 * MIN,
        end: start + 720 * MIN,
        label: "Reactor service",
      },
    ];
    return ({ area }) =>
      drawSpecimens(ui, area, [
        {
          label:
            "Drag to move, drag an end to resize, or press Space and the arrow keys",
          height: 420,
          wide: true,
          draw: (r) =>
            plan.draw(r, {
              lanes,
              tasks,
              blocks,
              from: start,
              to: start + 14 * 60 * MIN,
              now: start + 150 * MIN,
              snap: 10 * MIN,
              selected,
              onSelect: (id) => {
                selected = id;
              },
              onChange: (change) => {
                tasks = tasks.map((t) =>
                  t.id === change.id ? { ...t, ...change } : t,
                );
              },
            }),
        },
      ]);
  },
};
