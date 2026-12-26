import { expect, it } from "vitest";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import {
  inTrouble,
  readControl,
  sortControl,
  type ControlLine,
  type ControlPart,
} from "./component-control";

const CATALOG = KEYSTONE_SERVICES.catalog;
const part = (
  id: string,
  component: string,
  rest: Partial<ControlPart> = {},
): ControlPart => ({ id, component, name: id, on: true, ...rest });
const line = (
  channel: ControlLine["channel"],
  from: string,
  to: string,
  cut = false,
): ControlLine => ({ id: `${channel}:${from}:${to}`, channel, from, to, cut });
const parts = [
  part("reactor", "reactor.md", { running: true }),
  part("tank", "fuel-tank.md"),
  part("pump", "coolant-pump.md", { supply: 1 }),
  part("shield", "shield-generator.md", { supply: 1 }),
];
const lines = [
  line("power", "reactor", "board"),
  line("power", "board", "shield"),
  line("power", "board", "pump"),
  line("fluid", "tank", "reactor"),
  line("fluid", "pump", "shield"),
];
const read = (p = parts, l = lines) =>
  new Map(readControl(CATALOG, p, l).map((r) => [r.id, r]));
const change = (id: string, rest: Partial<ControlPart>) =>
  parts.map((p) => (p.id === id ? { ...p, ...rest } : p));

it("finds nothing wrong where everything runs", () => {
  for (const r of read().values())
    expect([r.id, r.missing, r.tone]).toEqual([r.id, [], "good"]);
});
it("follows the lines to what is to blame", () => {
  // The line behind the board is cut: the shield says so, the pump does not.
  const cut = read(
    change("shield", { supply: 0 }),
    lines.map((l) => (l.id === "power:board:shield" ? { ...l, cut: true } : l)),
  );
  expect(cut.get("shield")).toMatchObject({
    tone: "danger",
    state: "No power",
    missing: ["Its power line is cut"],
  });
  expect(cut.get("pump")!.missing).toEqual([]);
  // The reactor is off: whole lines, but nothing comes over them.
  expect(read(change("reactor", { on: false })).get("shield")!.missing).toEqual(
    ["No power arrives on its power line"],
  );
  expect(
    read(change("tank", { destroyed: true })).get("reactor"),
  ).toMatchObject({ missing: ["No fuel arrives on its fuel pipe"] });
});
it("asks for a line once the lines are laid by hand", () => {
  const without = lines.filter((l) => l.id !== "power:board:pump"),
    pump = (complete: boolean) =>
      readControl(CATALOG, parts, without, complete).find(
        ({ id }) => id === "pump",
      )!.missing;
  expect(pump(true)).toEqual(["No power line reaches it"]);
  expect(pump(false)).toEqual([]);
});
it("does not ask for lines that a ship's plan never drew", () => {
  expect(read(parts, []).get("shield")!.missing).toEqual([]);
  expect(
    read(change("shield", { supply: 0.4 }), []).get("shield"),
  ).toMatchObject({
    state: "Gets 40% of its power",
    missing: [expect.stringMatching(/too little power .* Switch/)],
  });
});
it("reads a store and puts trouble first", () => {
  const rows = readControl(
    CATALOG,
    [
      part("battery", "battery.md", { energyJ: 30 * 3.6e6, rateW: -5000 }),
      part("solar", "solar-array.md", { running: true }),
      part("gun", "autocannon.sm", { on: false, supply: 0 }),
      part("dead", "life-support.sm", { destroyed: true }),
    ],
    [],
  );
  expect(rows[0]).toMatchObject({
    charge: 0.5,
    state: "50% charged, giving power",
  });
  expect(rows[1]).toMatchObject({
    state: "Runs",
    figures: expect.arrayContaining([{ label: "Gives up to", value: "35 kW" }]),
  });
  expect(sortControl(rows).map(({ id }) => id)).toEqual([
    "dead",
    "battery",
    "solar",
    "gun",
  ]);
  expect(rows.filter(inTrouble).map(({ id }) => id)).toEqual(["dead"]);
});
