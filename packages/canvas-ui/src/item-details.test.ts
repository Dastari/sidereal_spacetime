import { describe, expect, it, vi } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { ITEM_CARD_WIDTH, itemCard, itemDetails } from "./item-details";
import { CanvasUI } from "./toolkit";
import { iconAngle } from "./inventory";

describe("item details from definition data", () => {
  it("takes the category and role from the item, not an id list", () => {
    expect(itemDetails(inventoryDefinition("shotgun"))).toMatchObject({
      category: "Weapons",
      label: "Weapon · Close range",
      usable: true,
    });
    expect(itemDetails(inventoryDefinition("plasma-cutter"))).toMatchObject({
      category: "Tools",
      label: "Tool · Melee · utility",
      usable: false,
    });
    expect(itemDetails(inventoryDefinition("medgun"))).toMatchObject({
      category: "Supplies",
      label: "Medical · Healing",
    });
    expect(itemDetails(inventoryDefinition("data-pad")).category).toBe("Tools");
    expect(itemDetails(inventoryDefinition("power-cell")).category).toBe(
      "Supplies",
    );
    expect(itemDetails(inventoryDefinition("field-pack")).category).toBe(
      "Storage",
    );
  });

  it.each([
    ["medkit", "Up to +50 health"],
    ["power-cell", "Up to +60 energy"],
  ])("shows the registered use for %s", (id, value) => {
    const d = inventoryDefinition(id);
    const info = itemDetails(d);
    expect(info.usable).toBe(true);
    expect(info.stats[0]).toMatchObject({ label: "Use", value });
  });

  it("states the medkit's time and wait before the first use", () => {
    const { stats } = itemDetails(inventoryDefinition("medkit"));
    expect(stats.map((s) => [s.label, s.value])).toEqual(
      expect.arrayContaining([
        ["Time to use", "2 s"],
        ["Wait after use", "20 s"],
      ]),
    );
  });

  it("shows provisional server stats for weapons and 'not yet usable' for tools", () => {
    const shotgun = itemDetails(inventoryDefinition("shotgun")).stats;
    expect(shotgun.find((s) => s.label === "Damage")?.value).toBe("8 × 7");
    expect(shotgun.find((s) => s.label === "Range")?.value).toBe("18 m");
    expect(shotgun.find((s) => s.label === "Reload")?.value).toBe("2.4 s");
    const grenade = itemDetails(inventoryDefinition("grenade")).stats;
    expect(grenade.find((s) => s.label === "Blast radius")?.value).toBe(
      "3.5 m",
    );
    const welder = itemDetails(inventoryDefinition("welder")).stats;
    expect(welder[0]).toMatchObject({ label: "Use", value: "Not yet usable" });
  });

  it("turns grid icons a quarter only when the placement's long side is the other axis", () => {
    const rifle = inventoryDefinition("rifle"); // 4 x 2 footprint, landscape icon
    expect(iconAngle(rifle, { w: 160, h: 80 }, 384, 192)).toBe(0);
    expect(iconAngle(rifle, { w: 80, h: 160 }, 384, 192)).toBe(-Math.PI / 2);
    // legacy portrait footprints (2 x 4 carbine) show the r001 art muzzle-up
    const carbine = inventoryDefinition("carbine");
    expect(iconAngle(carbine, { w: 80, h: 160 }, 384, 192)).toBe(-Math.PI / 2);
    // square icons never turn
    expect(
      iconAngle(inventoryDefinition("medkit"), { w: 80, h: 160 }, 192, 192),
    ).toBe(0);
    // legacy catalogue icons without r001 art keep their diagonal rifle look
    expect(
      iconAngle({ pose: "rifle" }, { w: 80, h: 200 }, 256, 256),
    ).toBeCloseTo(-1.35);
  });
});

it("describes the starter clothing as clothing, without protection", () => {
  for (const id of ["wardrobe-basic-jumpsuit", "wardrobe-basic-deck-boots"]) {
    const details = itemDetails(inventoryDefinition(id));
    expect(details.description).toMatch(/No armour|no armour/);
    expect(details.stats.map((stat) => stat.label)).toEqual([
      "Equipment slot",
      "Footprint",
    ]);
  }
});

it("reports actual EVA gear properties and omits seeded combat and economic values", () => {
  const helmet = itemDetails(inventoryDefinition("wardrobe-suit-helmet"));
  expect(helmet.description).toContain("opens and closes with H");
  expect(helmet.stats.map(({ label, value }) => [label, value])).toEqual([
    ["Equipment slot", "helmet"],
    ["Footprint", "2 × 2"],
  ]);
  expect(helmet).not.toHaveProperty("price");
  const pack = itemDetails(inventoryDefinition("wardrobe-suit-pack"));
  expect(pack.stats).toContainEqual(
    expect.objectContaining({ label: "Payload", value: "24 kg" }),
  );
});

it("shows magazine, battery and armour stats from the game catalogue", () => {
  const details = (id: string) => itemDetails(inventoryDefinition(id));
  expect(details("compact-pistol").stats).toContainEqual(
    expect.objectContaining({ label: "Magazine", value: "12 rounds" }),
  );
  expect(details("beam-rifle").stats).toContainEqual(
    expect.objectContaining({ label: "Battery cost" }),
  );
  expect(
    details("rifle").stats.some((stat) => stat.label === "Armour bypass"),
  ).toBe(true);
  expect(details("ammo-mag-sidearm").description).toMatch(/sealed refill/);
});

it("describes arsenal clothing and armour by what it does", () => {
  const details = (id: string) => itemDetails(inventoryDefinition(id));
  expect(details("wardrobe-uniform-garrison-rare").description).toMatch(
    /no armour or pressure rating/,
  );
  expect(details("wardrobe-armor-chest-picket-rare").description).toMatch(
    /^Light armour/,
  );
  expect(details("wardrobe-armor-helmet-cordon-common").description).toContain(
    "opens and closes with H",
  );
});

describe("item card", () => {
  const painted = (
    options: Partial<Parameters<typeof itemCard>[3]>,
    room?: number,
  ) => {
    const ctx = new Proxy(
      {
        createLinearGradient: () => ({ addColorStop: () => {} }),
        measureText: (value: string) => ({ width: value.length * 7 }),
      },
      { get: (t, k) => (k in t ? t[k as keyof typeof t] : () => {}) },
    );
    const text = vi.fn();
    const ui = Object.assign(Object.create(CanvasUI.prototype) as CanvasUI, {
      ctx: ctx as unknown as CanvasRenderingContext2D,
      text,
      panels: [],
    });
    const card = itemCard(
      ui,
      inventoryDefinition("medkit"),
      ITEM_CARD_WIDTH,
      { icon: () => {}, ...options },
      room,
    );
    card.draw({ x: 0, y: 0, w: ITEM_CARD_WIDTH, h: card.height });
    return {
      height: card.height,
      lines: text.mock.calls.map(([line]) => String(line)),
    };
  };
  it("shows only what the server sends, with room kept for a level and effects", () => {
    const now = painted({});
    expect(now.lines.join(" ")).not.toMatch(/level|rare|common|epic/i);
    const later = painted({
      level: "Item level 12",
      effects: ["Heals 10% faster"],
    });
    expect(later.lines).toContain("Item level 12");
    expect(later.lines).toContain("Heals 10% faster");
    expect(later.height).toBeGreaterThan(now.height);
  });
  it("gives the mass of the whole stack and shortens the text to fit", () => {
    const stack = painted({ quantity: 4 });
    expect(stack.lines).toContain("Stack mass");
    const short = painted({}, 200);
    expect(short.height).toBeLessThan(painted({}).height);
  });
});
