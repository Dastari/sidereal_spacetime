import { expect, test } from "vitest";
import { machineScreens } from "./machine-screens";

test("only an exposed, intact tooling display on this deck carries the machine page", () => {
  const spot = { facility: "smelter", size: "md", x: 5, y: 4, turns: 1 };
  const line = {
    id: "line",
    x: 10,
    y: 20,
    deckId: "deck",
    layoutJson: JSON.stringify({
      machines: [
        { ...spot, id: "lamp" },
        { ...spot, id: "forge", technology: 2 },
      ],
    }),
  };
  const read = (state: object) =>
    machineScreens(
      [{ ...line, stateJson: JSON.stringify(state) }],
      "deck",
      0,
      undefined,
      "riftjack",
    );
  expect(machineScreens([line], "elsewhere", 0)).toEqual([]);
  expect(read({})).toMatchObject([
    {
      id: "station:machine:line#forge",
      theme: "riftjack",
      page: "machine",
      facingDeg: 90,
      widthM: 0.291,
      heightM: 0.097,
    },
  ]);
  const [x, y] = read({})[0]!.at;
  expect(x).toBeCloseTo(17.029);
  expect(y).toBeCloseTo(23.882);
  expect(read({ broken: ["forge"] })).toEqual([]);
  expect(read({ status: { forge: "damaged" } })).toEqual([]);
});
