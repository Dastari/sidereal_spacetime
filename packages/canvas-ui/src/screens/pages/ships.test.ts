import { expect, test } from "vitest";
import { createShipsSource, type ServiceNow } from "./ships";

test("a ship is named in capitals, in its row and in the answer", () => {
  let now: ServiceNow = {
    place: "Service",
    ships: [
      {
        ...{ id: "a", name: "Teal", berth: "N1", state: { word: "Damaged" } },
        services: [
          { id: "repair", label: "Repair", cells: ["340 cr"], run() {} },
        ],
      },
    ],
  };
  const desk = createShipsSource(
      () => now,
      () => {},
    ),
    row = desk.sheet().table!.rows[0]!;
  expect(row.cells[0]).toBe("TEAL");
  row.action!.menu![0]!.run!();
  now = { ...now, answer: { text: "Repaired." } };
  expect(desk.sheet().figure!.label).toBe("Repair, TEAL");
});
