import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { openEvaSuitService, suitRows } from "./eva-suit-service";
import { serviceTestUi } from "@sidereal/canvas-ui/test-ui";
const equipment = {
  ready: true,
  boots: true,
  missing: [],
  names: [],
  sources: [],
  revision: 1n,
  pocketsId: "pockets",
};
const suit = {
  revision: 5n,
  oxygenLitres: 12,
  powerJ: 90000,
  propellantKg: 7.5,
  helmetSealed: true,
  sealIntegrity: 0.1,
  maglockActive: false,
  maglockRequested: true,
};
it("reports low reserves and a failed seal without offering helmet release outside", () => {
  const rows = suitRows(suit, true, false, () => {}, equipment);
  const meters = rows.flatMap((r) => (r.kind === "meters" ? r.meters : []));
  expect(
    meters.map((m) => [
      m.label,
      m.value! / m.max! <= (m.warnAt ?? m.dangerAt)!,
    ]),
  ).toEqual([
    ["Oxygen", true],
    ["Battery", false],
    ["Propellant", false],
    ["Seal integrity", true],
  ]);
  expect(rows.filter((r) => r.kind === "callout").map((r) => r.title)).toEqual([
    "No vacuum protection",
    "Seal compromised",
  ]);
  expect(rows.filter((r) => r.kind === "button" && !r.disabled)).toEqual([]);
});
it("can seal an open helmet during EVA and only services aboard", () => {
  const sent: string[] = [];
  for (const outside of [true, false]) {
    const rows = suitRows(
      { ...suit, helmetSealed: false },
      outside,
      false,
      (command) => sent.push(command),
      equipment,
    );
    for (const r of rows)
      if (r.kind === "button" && !r.disabled) r.run();
      else if (r.kind === "switch" && !r.disabled) r.change(!r.on);
  }
  expect(sent).toEqual(["seal", "seal", "boots", "service"]);
  expect(suit.helmetSealed).toBe(true);
  expect(
    suitRows(suit, false, true, () => {}, equipment).filter(
      (r) => (r.kind === "button" || r.kind === "switch") && !r.disabled,
    ),
  ).toEqual([]);
});

function setup() {
  const status = {
    ...suit,
    characterId: "pilot",
    sealIntegrity: 1,
    oxygenLitres: 100,
    powerJ: 180000,
  };
  const data = {
    ownCharacters: [{ id: "pilot" }],
    ownEvaBody: [] as { characterId: string }[],
    ownEvaSuit: [status],
    ownInventoryState: [{ revision: 1n, pocketsId: "pockets" }],
    ownInventoryItems: [
      {
        definitionId: "wardrobe-suit-body",
        equipmentSlot: "uniform",
        containerId: "",
      },
      {
        definitionId: "wardrobe-suit-helmet",
        equipmentSlot: "helmet",
        containerId: "",
      },
      {
        definitionId: "wardrobe-suit-pack",
        equipmentSlot: "back",
        containerId: "",
      },
      {
        definitionId: "wardrobe-suit-boots",
        equipmentSlot: "boots",
        containerId: "",
      },
    ],
    ownInventoryContainers: [{ id: "pockets", carried: true, name: "Pockets" }],
    ownReachableCargoItems: [
      { containerId: "locker", definitionId: "wardrobe-suit-pack" },
    ],
    ownReachableCargoSlotPolicies: [],
    ownReachableCargoContainers: [{ id: "locker", name: "EVA suit locker" }],
  };
  const reducers = { evaSetHelmetSeal: vi.fn(), evaToggleMaglock: vi.fn() };
  const connection = {
    isActive: true,
    reducers,
    db: Object.fromEntries(
      Object.entries(data).map(([name, rows]) => [
        name,
        { iter: () => rows.values() },
      ]),
    ),
  };
  const { display } = openEvaSuitService(
    connection as unknown as DbConnection,
    vi.fn(),
    vi.fn(),
  );
  function paint() {
    const buttons = new Map<string, () => void>();
    const messages: string[] = [];
    const ui = serviceTestUi({
      text(text: string) {
        messages.push(text);
      },
      button(
        id: string,
        _label: string,
        _rect: unknown,
        run: () => void,
        options: { disabled?: boolean },
      ) {
        if (!options.disabled) buttons.set(id, run);
      },
    });
    display.draw(ui);
    for (const hit of ui.hits)
      if (!hit.disabled && hit.id === "suit-boots")
        buttons.set(hit.id, () => hit.action?.());
    return { buttons, text: messages.join(" ") };
  }
  return { data, status, reducers, paint };
}

it("rechecks equipped slots and reachable gear when inventory changes under the open panel", () => {
  const { data, paint, reducers } = setup();
  const ready = paint();
  expect(ready.text).toContain("Vacuum protection active");
  expect(ready.text).toContain("Sealed HELMET");
  expect(ready.buttons.has("suit-boots")).toBe(true);
  data.ownInventoryState[0].revision++;
  data.ownInventoryItems[0].equipmentSlot = "hand";
  Object.assign(data.ownInventoryItems[1], {
    equipmentSlot: "",
    containerId: "pockets",
  });
  data.ownInventoryItems.splice(2);
  ready.buttons.get("suit-seal")!();
  expect(reducers.evaSetHelmetSeal).not.toHaveBeenCalled();
  const incomplete = paint();
  expect(incomplete.text).toContain("Suit status changed");
  expect(incomplete.text).toContain("No vacuum protection");
  expect(incomplete.text).toContain(
    "Equip pressure suit, helmet with a visor, EVA jetpack",
  );
  expect(incomplete.text).toContain("Carried inventory · EVA suit locker");
  expect(incomplete.text).not.toContain("Sealed HELMET");
  expect(incomplete.buttons.has("suit-seal")).toBe(false);
  expect(incomplete.buttons.has("suit-boots")).toBe(false);
  data.ownReachableCargoContainers.length = 0;
  expect(paint().text).not.toContain("EVA suit locker");
});

it("never infers protection or wearable commands from suit defaults without the inventory view", () => {
  const { data, paint } = setup();
  data.ownInventoryState.length = 0;
  const { text, buttons } = paint();
  expect(text).toContain("Protection unverified");
  expect(text).not.toContain("Sealed HELMET");
  expect(buttons.has("suit-seal")).toBe(false);
  expect(buttons.has("suit-boots")).toBe(false);
});

it("treats boots as optional and distinguishes an open helmet, failed life support and a depleted jetpack", () => {
  const { data, paint, status } = setup();
  data.ownInventoryItems.pop();
  status.propellantKg = 0;
  expect(paint().text).toContain("Vacuum protection active");
  expect(paint().buttons.has("suit-boots")).toBe(false);
  status.helmetSealed = false;
  data.ownEvaBody.push({ characterId: "pilot" });
  const open = paint();
  expect(open.text).toContain("No vacuum protection");
  expect(open.text).toContain("Open HELMET");
  expect(open.buttons.has("suit-seal")).toBe(true);
  status.helmetSealed = true;
  status.oxygenLitres = 0;
  expect(paint().text).toContain("Life support offline");
  status.oxygenLitres = 100;
  status.powerJ = 0;
  expect(paint().text).toContain("Life support offline");
  data.ownInventoryItems.length = 0;
  expect(paint().text).toContain("No vacuum protection");
});
