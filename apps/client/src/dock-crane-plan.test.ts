import { expect, it, vi } from "vitest";
import { createDockPlan, type DockFloor } from "./dock-crane-plan";

it("keeps the highlighted slots, floor and confirmation together after a drag, turn and rejected drop", () => {
  const floor: DockFloor = {
    load: true,
    stationId: "station",
    shipId: "ship",
    targets: [
      {
        id: "picked",
        deckId: "hold",
        source: "revision",
        sizeClass: "cargo-crate-medium",
        grid: [8, 3, 26, 9],
        x: 11,
        y: 5,
        quarterTurns: 0,
      },
    ],
  };
  const db = {
    ownShipCargoContainers: {
      iter: () => [
        { ...floor.targets[0], id: "fixed", shipId: "ship", x: 8, y: 7 },
      ],
    },
  };
  const editor = createDockPlan(
    db as unknown as Parameters<typeof createDockPlan>[0],
    floor,
    (id) => id,
    vi.fn(),
  );
  const slots = () => editor.rows(false).rows.find((r) => r.kind === "slots")!;
  const grid = slots();
  expect(grid.items[0]).toMatchObject({ fixed: true, x: 0, y: 2 });
  grid.move("picked", 9, 4);
  const turn = editor
    .rows(false)
    .rows.find((r) => r.kind === "button" && r.id === "turn");
  if (turn?.kind === "button") turn.run();
  expect(slots().items[1]).toMatchObject({ x: 9, y: 2, w: 2, h: 4, turns: 1 });
  expect(floor.targets[0]).toMatchObject({ x: 12.5, y: 6, quarterTurns: 1 });
  slots().move("picked", 0, 0);
  expect(editor.rows(false).rows).toContainEqual(
    expect.objectContaining({ text: expect.stringContaining("taken") }),
  );
  expect(editor.plan.targets[0]).toMatchObject({
    x: 12.5,
    y: 6,
    quarterTurns: 1,
  });
});
