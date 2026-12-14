import { expect, it } from "vitest";
import { stationLayout } from "@sidereal/content/station-layout";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  samples,
  displayStock,
  accepts,
  type Fixture,
} from "@sidereal/content/station-display";
import {
  buildHandheldDisplayPolicy,
  classifySlotItemSize,
} from "@sidereal/sim/inventory-slot-policy";
import { stationInstance } from "./station-preview";
import { factionFinishes } from "./faction-finishes";
import { finishColour } from "./atlas-paint";
import manifest from "./prefab-ship/orbital-kit.json";
it("resolves every generated fitting against the same pinned orbital kit", () => {
  const pins = new Set(manifest.pieces.map((p) => p.id));
  for (const program of ["cargo", "gateway", "research", "resort"] as const) {
    const plan = stationLayout(program, 713);
    const ids = new Set(plan.pieces.map(stationInstance).map((p) => p.piece));
    expect([...ids].filter((id) => !pins.has(id))).toEqual([]);
    expect(ids.has("prop.props_bridge.wall_console_low")).toBe(true);
    expect(ids.has("dorsal.ramp")).toBe(true);
  }
});
it("maps station materials, loose crew items and ship pigments to the shared faction registry without repainting glass", () => {
  for (const { dye } of factionFinishes) {
    const finish = { dye, original: false, mapping: {} };
    expect(finishColour(finish, "primary")).toBe(dye.primary);
    expect(finishColour(finish, "slot:accent@orion")).toBe(dye.accent);
    expect(finishColour(finish, "glass_canopy")).toBeUndefined();
  }
});

it("matches every preview sample to the server display presets", () => {
  const preset = {
    case: "display-case",
    locker: "equipment-locker",
    cubby: "equipment-cubby",
  } as const;
  for (const fixture of Object.keys(preset) as Fixture[]) {
    const { policy } = buildHandheldDisplayPolicy(
      preset[fixture],
      samples.map((item) => item.definition),
    );
    expect(displayStock[fixture]).toHaveLength(policy.slots.length);
    for (const item of samples) {
      const size = classifySlotItemSize(inventoryDefinition(item.definition));
      expect(accepts(fixture, item)).toBe(
        policy.slots.every(
          (s) => s.sizeClass === "any" || s.sizeClass === size,
        ),
      );
      if (displayStock[fixture].includes(item.id))
        expect(accepts(fixture, item)).toBe(true);
    }
  }
});
