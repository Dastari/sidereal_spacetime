import {
  CREW_WARDROBE,
  WARDROBE_DEFINITION_PREFIX,
  evaSuitCheck,
} from "@sidereal/content/crew-wardrobe";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { drawResourceMeter } from "./glass-controls";
import type { InventoryState } from "./inventory";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Reserve = { current: number; max: number };
export type EvaReserves = {
  oxygenLitres: Reserve;
  batteryKJ: Reserve;
  propellantKg: Reserve;
};

type Meter = Parameters<typeof drawResourceMeter>[2];

// A locker can have many non-wardrobe items. Index the small rated subset
// once, leaving the current item revision and access checks on the live rows.
const ratedParts = new Map(
  CREW_WARDROBE.filter((item) => item.eva || item.pressureCoverage).map(
    (item) => [WARDROBE_DEFINITION_PREFIX + item.id, item],
  ),
);

/** Both sides of the join must be present in the current actor's reachable
 * projections. A distance or permission change need not bump inventory revision. */
export function hasNearbyEvaGear(state?: InventoryState) {
  if (!state?.containers.some((c) => c.scopedCargo)) return false;
  const worn = state.items
    .filter((i) => i.equipmentSlot)
    .map((i) => ({ slot: i.equipmentSlot, id: i.definitionId }));
  const { missing } = evaSuitCheck(worn);
  if (!missing.length) return false;
  const lockers = new Set(
    state.containers
      .filter(
        (c) =>
          c.scopedCargo &&
          c.kind === "grid" &&
          !c.placementId?.startsWith("ground:"),
      )
      .map((c) => c.id),
  );
  return state.items.some((i) => {
    if (i.equipmentSlot || !lockers.has(i.containerId)) return false;
    const part = ratedParts.get(i.definitionId);
    if (!part || itemDefinitionOf(i)?.equipSlot !== part.slot) return false;
    if (part.eva && part.eva !== "boots" && missing.includes(part.eva))
      return true;
    // Modular rated clothing can supply part of the suit's pressure coverage.
    return (
      !!part.pressureCoverage &&
      missing.includes("suit") &&
      !worn.some(
        (w) => w.slot === part.slot && ratedParts.get(w.id)?.pressureCoverage,
      )
    );
  });
}

export function drawEvaLockerHint(ui: CanvasUI, r: Rect, open: () => void) {
  ui.button(
    "nearby-eva-gear",
    r.w >= 266 ? "C   EVA gear in reach · Gear tab" : "C   EVA gear in reach",
    {
      x: r.x + 12,
      y: r.y + r.h - 43,
      w: r.w - 24,
      h: 34,
    },
    open,
    {
      description:
        "Open Character, then choose Gear to equip nearby suit parts.",
    },
  );
}

export function evaMeters(
  reserves?: EvaReserves,
  health?: { health: number; maxHealth: number },
): Meter[] {
  function resource(
    label: string,
    icon: Meter["icon"],
    color: string,
    unit: string,
    level?: Reserve,
  ): Meter {
    const low = level && level.current <= level.max * 0.2;
    return {
      label: low ? label + " !" : label,
      icon,
      unit,
      color: low ? palette.red : color,
      current: level?.current,
      max: level?.max,
    };
  }
  return [
    {
      label: "Health",
      icon: "heart",
      color: palette.red,
      current: health && Math.max(0, Math.ceil(health.health)),
      max: health?.maxHealth,
    },
    resource("Oxygen", "oxygen", palette.blue, "L", reserves?.oxygenLitres),
    resource("Battery", "bolt", palette.gold, "kJ", reserves?.batteryKJ),
    resource(
      "Propellant",
      "flame",
      palette.green,
      "kg",
      reserves?.propellantKg,
    ),
  ];
}

export function drawEvaReserves(
  ui: CanvasUI,
  rect: Rect,
  reserves?: EvaReserves,
  health?: { health: number; maxHealth: number },
) {
  const h = rect.h / 4;
  evaMeters(reserves, health).forEach((meter, i) =>
    drawResourceMeter(ui, { ...rect, y: rect.y + i * h, h }, meter, {
      inlineLabelWidth: 80,
    }),
  );
}
