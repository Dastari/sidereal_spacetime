import { describe, expect, it } from "vitest";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import {
  buildHandheldDisplayPolicy,
  buildSuitLockerPolicy,
  parseContainerSlotPolicy,
  planSlotPolicyStock,
  validateContainerAgainstSlotPolicy,
  validateContainerSlotPolicy,
} from "./inventory-slot-policy";
import { definitionResolver, type GridItem } from "./inventory";

const resolveAll = definitionResolver(INVENTORY_DEFINITIONS);

describe("inventory-slot-policy (#244 Phase 1)", () => {
  it("builds valid #244 display-case (3), equipment-locker (4), and equipment-cubby (9) presets", () => {
    const displayCase = buildHandheldDisplayPolicy("display-case");
    expect(displayCase.policy.slots).toHaveLength(3);
    expect(displayCase.policy.maxItemsPerSlot).toBe(1);
    expect(() =>
      validateContainerSlotPolicy(displayCase.policy, displayCase),
    ).not.toThrow();

    const locker = buildHandheldDisplayPolicy("equipment-locker");
    expect(locker.policy.slots).toHaveLength(4);
    expect(
      locker.policy.slots.every((s) => s.allowedTags![0] === "size.long"),
    ).toBe(true);
    expect(() =>
      validateContainerSlotPolicy(locker.policy, locker),
    ).not.toThrow();

    const cubby = buildHandheldDisplayPolicy("equipment-cubby");
    expect(cubby.policy.slots).toHaveLength(9);
    expect(
      cubby.policy.slots.every((s) => s.allowedTags![0] === "size.compact"),
    ).toBe(true);
    expect(() =>
      validateContainerSlotPolicy(cubby.policy, cubby),
    ).not.toThrow();

    // Round-trip JSON parsing succeeds and rejects corrupt bounds
    expect(
      parseContainerSlotPolicy(JSON.stringify(cubby.policy), cubby).slots,
    ).toHaveLength(9);
    expect(() =>
      parseContainerSlotPolicy(JSON.stringify(cubby.policy), {
        width: 4,
        height: 4,
      }),
    ).toThrow();
  });

  it("plans display-case with mixed long and compact handhelds up to 3 slots and rejects 4th or non-handheld", () => {
    const preset = buildHandheldDisplayPolicy("display-case");
    const ok = planSlotPolicyStock(
      preset,
      preset.policy,
      [],
      [
        inventoryDefinition("rifle"),
        inventoryDefinition("medgun"),
        inventoryDefinition("scanner"),
      ],
      resolveAll,
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.placements.map((p) => [p.slotId, p.definitionId])).toEqual([
      ["slot-0", "rifle"],
      ["slot-1", "medgun"],
      ["slot-2", "scanner"],
    ]);

    // 4th item exceeds 3-slot capacity
    const overflow = planSlotPolicyStock(
      preset,
      preset.policy,
      [],
      [
        inventoryDefinition("rifle"),
        inventoryDefinition("medgun"),
        inventoryDefinition("scanner"),
        inventoryDefinition("grenade"),
      ],
      resolveAll,
    );
    expect(overflow).toMatchObject({ ok: false, code: "slot-capacity" });

    // Non-handheld armour / backpack / reservoir rejected
    for (const badId of [
      "wardrobe-suit-helmet",
      "field-pack",
      "resource-canister",
    ]) {
      const bad = planSlotPolicyStock(
        preset,
        preset.policy,
        [],
        [inventoryDefinition(badId)],
        resolveAll,
      );
      expect(bad).toMatchObject({ ok: false, code: "slot-incompatible" });
    }
  });

  it("enforces long-only in 4-slot locker and compact-only in 9-slot cubby", () => {
    const locker = buildHandheldDisplayPolicy("equipment-locker");
    const lockerOk = planSlotPolicyStock(
      locker,
      locker.policy,
      [],
      [
        inventoryDefinition("rifle"),
        inventoryDefinition("shotgun"),
        inventoryDefinition("beam-rifle"),
        inventoryDefinition("rail-rifle"),
      ],
      resolveAll,
    );
    expect(lockerOk.ok).toBe(true);
    expect(
      planSlotPolicyStock(
        locker,
        locker.policy,
        [],
        [inventoryDefinition("medkit")],
        resolveAll,
      ),
    ).toMatchObject({ ok: false, code: "slot-incompatible" });

    const cubby = buildHandheldDisplayPolicy("equipment-cubby");
    const nineCompacts = [
      "stun-gun",
      "medgun",
      "medkit",
      "repair-tool",
      "welder",
      "multi-tool",
      "scanner",
      "flashlight",
      "grenade",
    ].map(inventoryDefinition);
    const cubbyOk = planSlotPolicyStock(
      cubby,
      cubby.policy,
      [],
      nineCompacts,
      resolveAll,
    );
    expect(cubbyOk.ok).toBe(true);
    expect(
      planSlotPolicyStock(
        cubby,
        cubby.policy,
        [],
        [...nineCompacts, inventoryDefinition("drone")],
        resolveAll,
      ),
    ).toMatchObject({ ok: false, code: "slot-capacity" });
    expect(
      planSlotPolicyStock(
        cubby,
        cubby.policy,
        [],
        [inventoryDefinition("rifle")],
        resolveAll,
      ),
    ).toMatchObject({ ok: false, code: "slot-incompatible" });
  });

  it("rejects two items in one slot, duplicate UUIDs, straddling placements, and quantity > 1", () => {
    const preset = buildHandheldDisplayPolicy("display-case");

    // Two 1x1 grenades inside the same 4x2 slot-0 -> rejected (max 1 UUID per slot)
    const twoInOneSlot: GridItem[] = [
      {
        id: "uuid-1",
        definitionId: "grenade",
        containerId: "case-1",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
      },
      {
        id: "uuid-2",
        definitionId: "drone",
        containerId: "case-1",
        equipmentSlot: "",
        x: 1,
        y: 0,
        rotated: false,
      },
    ];
    expect(
      validateContainerAgainstSlotPolicy(
        preset,
        preset.policy,
        twoInOneSlot,
        resolveAll,
      ),
    ).toMatchObject({ ok: false, code: "slot-capacity" });

    // Duplicate item UUID -> rejected
    const duplicateUuid: GridItem[] = [
      { ...twoInOneSlot[0] },
      { ...twoInOneSlot[0], y: 2 },
    ];
    expect(
      validateContainerAgainstSlotPolicy(
        preset,
        preset.policy,
        duplicateUuid,
        resolveAll,
      ),
    ).toMatchObject({ ok: false, code: "slot-capacity" });

    // Item straddling slot-0 (y=0..2) and slot-1 (y=2..4) -> rejected
    const straddling: GridItem[] = [
      {
        id: "uuid-3",
        definitionId: "scanner", // 1x2 at y=1 -> spans y=1..3
        containerId: "case-1",
        equipmentSlot: "",
        x: 0,
        y: 1,
        rotated: false,
      },
    ];
    expect(
      validateContainerAgainstSlotPolicy(
        preset,
        preset.policy,
        straddling,
        resolveAll,
      ),
    ).toMatchObject({ ok: false, code: "slot-capacity" });

    // Quantity > 1 -> rejected
    const stacked: GridItem[] = [{ ...twoInOneSlot[0], quantity: 2 }];
    expect(
      validateContainerAgainstSlotPolicy(
        preset,
        preset.policy,
        stacked,
        resolveAll,
      ),
    ).toMatchObject({ ok: false, code: "slot-capacity" });
  });
});

describe("suit lockers", () => {
  const { width, height, policy } = buildSuitLockerPolicy("suit-locker-glass");
  const definition = (id: string) =>
    INVENTORY_DEFINITIONS.find((d) => d.id === id)!;

  it("gives a locker stored before the neck slot its place, and moves no other", () => {
    const old = { ...policy, slots: policy.slots.slice(0, 10) };
    expect(old.slots.some((s) => s.slotId === "neck")).toBe(false);
    const read = parseContainerSlotPolicy(JSON.stringify(old), {
      width,
      height,
    });
    expect(read).toEqual(JSON.parse(JSON.stringify(policy)));
    expect(read.slots.slice(0, 10)).toEqual(old.slots);
    // Reading one that has it changes nothing.
    expect(
      parseContainerSlotPolicy(JSON.stringify(read), { width, height }),
    ).toEqual(read);
  });

  it("keeps a hat and a scarf side by side", () => {
    const plan = planSlotPolicyStock(
      { width, height },
      policy,
      [],
      [
        definition("wardrobe-wear-scarf-layover-common"),
        definition("wardrobe-wear-hat-layover-common"),
      ],
      resolveAll,
    );
    expect(plan.ok && plan.placements.map((p) => p.slotId)).toEqual([
      "neck",
      "helmet",
    ]);
  });
});

describe("filters stored before there were tags", () => {
  const box = { width: 4, height: 2 };
  const read = (filter: object, policy: object = {}) =>
    parseContainerSlotPolicy(
      JSON.stringify({
        schema: "sidereal.container-slot-policy.v1",
        fixtureKind: "old",
        maxItemsPerSlot: 1,
        maxQuantityPerSlot: 1,
        ...policy,
        slots: [{ slotId: "a", x: 0, y: 0, ...box, ...filter }],
      }),
      box,
    );

  it("read as the tags that take the same things", () => {
    expect(
      read({ allowedKinds: ["long-gun", "heavy"] }).slots[0]!.allowedTags,
    ).toEqual(["weapon.long-gun", "weapon.heavy"]);
    expect(
      read({ allowedEquipSlots: ["helmet"] }).slots[0]!.allowedTags,
    ).toEqual(["worn.helmet"]);
    const old = read(
      { sizeClass: "long" },
      { allowedDefinitionIds: ["rifle", "medkit"] },
    );
    expect(old.allowedTags).toEqual(["weapon", "tool", "medical"]);
    expect(old.slots[0]).toEqual({
      ...{ slotId: "a", x: 0, y: 0, ...box },
      allowedTags: ["size.long"],
    });
  });
  it("are refused, not opened, when a word in them is unknown", () => {
    expect(() => read({ allowedKinds: ["cannon"] })).toThrow(/allowedTags/);
    expect(() => read({ allowedTags: ["weapon.cannon"] })).toThrow(
      /allowedTags/,
    );
  });
});
