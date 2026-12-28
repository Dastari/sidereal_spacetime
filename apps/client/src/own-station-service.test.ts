import { it, expect } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  LINE_DESIGNS,
  type LineDesign,
} from "@sidereal/sim/factory-line-designs";
import {
  coreStock,
  coreWorkshop,
  coreInstructions,
} from "./own-station-service";
import { sharedCatalog } from "@sidereal/content/manufacturing";
it("lists the actual station core inputs and where to place the packed core", () => {
  const products = sharedCatalog();
  const rows = coreInstructions(undefined, {});
  const bill = Object.entries(
    products.get("item:station-core")!.recipe!.inputs,
  );
  expect(bill).toHaveLength(6);
  for (const [id, n] of bill)
    expect(rows).toContainEqual(
      expect.objectContaining({
        kind: "entry",
        title: products.get(id)!.name,
        icon: expect.any(Function),
        meta: "0 / " + n.toLocaleString("en-AU"),
        level: 0,
      }),
    );
  expect(rows.at(-1)).toMatchObject({
    text: expect.stringContaining("Place station core"),
  });
});

it("names the nearest visible public core workshop from its station plan", () => {
  const ship = { systemId: "here", x: 1, y: 10 };
  const host = {
    ...ship,
    x: 20,
    name: "Near",
    planId: plan.id,
    planRevision: plan.revision,
  };
  const bench = LINE_DESIGNS.find((d) => d.id === "keystone-iron")!;
  const heavy: LineDesign = {
    ...bench,
    public: true,
    layout: {
      ...bench.layout,
      machines: [{ ...bench.layout.machines[0]!, facility: "fabricator_lg" }],
    },
  };
  const visible = [
    { ...host, x: 70, name: "Far" },
    host,
    { ...host, x: 2, systemId: "elsewhere" },
    { ...host, x: 3, planId: "unknown" },
  ];
  expect(
    coreWorkshop(ship, visible, [
      { ...heavy, public: undefined },
      { ...bench, public: true },
    ]),
  ).toBeUndefined();
  expect(coreWorkshop(ship, [], [heavy])).toBeUndefined();
  const workshop = coreWorkshop(ship, visible, [heavy]);
  expect(workshop).toBe("Near, Factory floor, deck 1");
  expect(coreInstructions(workshop)[1]).toMatchObject({
    text: "Heavy fabricator · Near, Factory floor, deck 1",
  });
  expect(coreInstructions()[0]).toMatchObject({
    text: "Cargo grid on this deck",
  });
  expect(coreInstructions()[1]).toMatchObject({
    text: "Made at a heavy fabricator.",
  });
  expect(coreInstructions().at(-1)).toMatchObject({
    text: expect.stringContaining("large crate empty"),
  });
});

it("counts the parts on this ship across cargo crates, excluding factory bins and sealed freight", () => {
  const box = { shipId: "here", sealed: false };
  const stock = coreStock(
    "here",
    [
      { ...box, id: "a" },
      { ...box, id: "b" },
      { ...box, id: "c", sealed: true },
      { ...box, id: "d", shipId: "other" },
    ],
    ["a", "b", "c", "d", "bin"].map((containerId) => ({
      containerId,
      goodsJson: JSON.stringify({ "alloy-sheet": 17, servo: 100 }),
    })),
  );
  expect(stock).toEqual({ "alloy-sheet": 34, servo: 200 });
  const rows = coreInstructions(undefined, stock);
  expect(rows).toContainEqual(
    expect.objectContaining({
      id: "core-alloy-sheet",
      meta: "34 / 900",
      detail: "866 more needed",
    }),
  );
  expect(rows).toContainEqual(
    expect.objectContaining({
      id: "core-servo",
      meta: "200 / 150",
      detail: "Ready",
      level: 1,
    }),
  );
  expect(coreInstructions()).toContainEqual(
    expect.objectContaining({ id: "core-servo", detail: "Checking cargo…" }),
  );
});
