import { expect, test } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  buildHandheldDisplayPolicy,
  buildSuitLockerPolicy,
  buildWeaponRackPolicy,
  checkDefinitionCompatibleWithSlot,
  parseContainerSlotPolicy,
  planSlotPolicyStock,
} from "@sidereal/sim/inventory-slot-policy";
import { bayName, bayRefusal, bayView, layoutBays } from "./inventory-bays";
import type { Rect } from "./layout";

const three = buildWeaponRackPolicy(
    [["weapon.long-gun", "weapon.long-gun", "weapon.long-gun"]],
    true,
  ),
  wall = buildWeaponRackPolicy([
    ["weapon.long-gun", "weapon.long-gun"],
    ["weapon.long-gun", "weapon.heavy"],
    ["weapon.sidearm", "weapon.sidearm"],
  ]),
  stand = buildSuitLockerPolicy("suit-mannequin");
const apart = (a: Rect, b: Rect) =>
  a.x + a.w <= b.x + 0.01 ||
  b.x + b.w <= a.x + 0.01 ||
  a.y + a.h <= b.y + 0.01 ||
  b.y + b.h <= a.y + 0.01;

test("a rack takes the kind each place is made for, and says why not", () => {
  const { policy } = wall,
    [gun, , , heavy, pistol] = policy.slots,
    ok = (slot: typeof gun, id: string) =>
      checkDefinitionCompatibleWithSlot(policy, slot!, inventoryDefinition(id)!)
        .ok;
  expect(ok(gun, "rifle")).toBe(true);
  expect(ok(gun, "heavy-gun")).toBe(false);
  expect(ok(gun, "medkit")).toBe(false);
  expect(ok(heavy, "heavy-gun")).toBe(true);
  expect(ok(pistol, "compact-pistol")).toBe(true);
  expect(ok(pistol, "rifle")).toBe(false);
  expect(bayRefusal(gun!, false)).toBe("Long guns only");
  expect(bayRefusal(gun!, true)).toBe("Something hangs here already");
  expect(bayRefusal(stand.policy.slots[0]!, false)).toBe(
    "Helmets and hats only",
  );
  const openBay = { slotId: "open", x: 0, y: 0, width: 2, height: 2 };
  expect(bayRefusal(openBay, false, { reservoir: true })).toBe(
    "No tanks or bottles here",
  );
  expect(bayRefusal(openBay, false, { storage: { width: 2, height: 2 } })).toBe(
    "No bags or crates here",
  );
  expect(bayRefusal(openBay, false)).toBe("Does not fit");
});

test("a rack survives being stored, and refuses a kind nobody knows", () => {
  expect(parseContainerSlotPolicy(JSON.stringify(wall.policy), wall)).toEqual(
    wall.policy,
  );
  const broken = structuredClone(wall.policy) as unknown as {
    slots: { allowedTags: string[] }[];
  };
  broken.slots[0]!.allowedTags = ["cannon"];
  expect(() => parseContainerSlotPolicy(JSON.stringify(broken), wall)).toThrow(
    /allowedTags/,
  );
});

test("guns stand on end in an upright rack", () => {
  expect(three).toMatchObject({ width: 6, height: 4 });
  const plan = planSlotPolicyStock(
    three,
    three.policy,
    [],
    ["rifle", "carbine", "shotgun"].map((id) => inventoryDefinition(id)!),
    () => undefined,
  );
  expect(plan).toMatchObject({
    ok: true,
    placements: [
      { x: 0, rotated: true },
      { x: 2, rotated: false },
      { x: 4, rotated: true },
    ],
  });
});

test("racks and stands have their own view, other fittings keep theirs", () => {
  expect(bayView(three.policy)).toBe("rack");
  expect(bayView(stand.policy)).toBe("stand");
  expect(
    bayView(buildHandheldDisplayPolicy("display-case").policy),
  ).toBeUndefined();
  expect(bayView(null)).toBeUndefined();
});

test("every place lies inside the pane, apart from the others, in both views", () => {
  for (const { policy } of [three, wall, stand])
    for (const width of [230, 300, 430, 620]) {
      const { bays, height } = layoutBays(policy, bayView(policy)!, width, 48);
      expect(bays).toHaveLength(policy.slots.length);
      bays.forEach(({ box, art }, i) => {
        for (const r of [box, art]) {
          expect(r.x).toBeGreaterThanOrEqual(-0.01);
          expect(r.x + r.w).toBeLessThanOrEqual(width + 0.01);
          expect(r.y + r.h).toBeLessThanOrEqual(height + 0.01);
        }
        for (const other of bays.slice(i + 1))
          expect(apart(box, other.box)).toBe(true);
      });
    }
});

test("places keep the order they have on the rack, at backpack size", () => {
  const { bays } = layoutBays(three.policy, "rack", 430, 48);
  expect(bays[0]!.art).toMatchObject({ w: 96, h: 192 });
  expect(bays[0]!.box.x).toBeLessThan(bays[1]!.box.x);
  expect(bays[1]!.box.x).toBeLessThan(bays[2]!.box.x);
  expect(new Set(bays.map((b) => b.box.y)).size).toBe(1);
  expect(bayName(wall.policy.slots[3]!)).toBe("Heavy weapon");
  expect(bayName(stand.policy.slots.find((s) => s.slotId === "back")!)).toBe(
    "Backpack",
  );
});
