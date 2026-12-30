import { uiTheme } from "@sidereal/ui/theme";
import { evaPieceHelps, evaSuitCheck } from "@sidereal/content/crew-wardrobe";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { HudIconKind } from "./hud-icons";
import type { InventoryState } from "./inventory";
import { drawButton } from "./kit/display/button";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Reserve = { current: number; max: number };
export type EvaReserves = {
  oxygenLitres: Reserve;
  batteryKJ: Reserve;
  propellantKg: Reserve;
};

/** The seconds of held breath to show, and when that number changes: the server's row stays the same
 * while the breath runs. Nothing once it is over. */
export function breathCount(
  { due, breathS = 5 }: { due: bigint; breathS?: number },
  nowMs: number,
) {
  const left = (Number(due) / 1000 - nowMs) / 1000,
    over = 0.25;
  if (left <= over) return undefined;
  const next = Math.max(over, Math.ceil(left) - 1);
  return {
    seconds: Math.min(breathS, Math.ceil(left)),
    nextMs: Math.ceil((left - next) * 1000) + 1,
  };
}

/** A reading without a current value or a maximum is not known. */
type Meter = {
  label: string;
  color: string;
  icon: HudIconKind;
  unit?: string;
  current?: number;
  max?: number;
};

/** The storage in reach that holds a missing part of the suit. Both sides of the
 * join must be present in the current actor's reachable projections. A distance or
 * permission change need not bump inventory revision. */
export function nearbyEvaGear(state?: InventoryState): string | undefined {
  if (!state?.containers.some((c) => c.scopedCargo)) return undefined;
  const worn = state.items
    .filter((i) => i.equipmentSlot)
    .map((i) => ({ slot: i.equipmentSlot, id: i.definitionId }));
  const { missing } = evaSuitCheck(worn);
  if (!missing.length) return undefined;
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
  return state.items.find(
    (i) =>
      !i.equipmentSlot &&
      lockers.has(i.containerId) &&
      !!itemDefinitionOf(i)?.equipSlot &&
      evaPieceHelps(i.definitionId, worn),
  )?.containerId;
}

export function drawEvaLockerHint(ui: CanvasUI, r: Rect, open: () => void) {
  drawButton(
    ui,
    "nearby-eva-gear",
    r.w >= 250 ? "Space suit parts here · Open" : "Space suit here",
    r,
    open,
    { a11y: { description: "Open the storage with the missing suit parts." } },
  );
}

const { signalGreen, warning, signalRed } = uiTheme.colors;
/** How much is left of a body, a hull or a shield, wherever it is shown: calm, gold from a half, red
 * from a quarter. Gold always means: watch out. */
export const healthColor = (part?: number, well: string = signalGreen) =>
  part === undefined || part > 0.5 ? well : part > 0.25 ? warning : signalRed;

/** Rounded player health as shown on desktop and phone HUDs: worn items can
 * add part of a point, so never write more health than the limit. */
export function roundedHealth(health?: {
  health: number;
  maxHealth: number;
}): { current: number; max: number } | undefined {
  if (!health) return undefined;
  const max = Math.round(health.maxHealth);
  return {
    current: Math.min(max, Math.max(0, Math.ceil(health.health))),
    max,
  };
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
  const life = roundedHealth(health);
  return [
    {
      label: "Health",
      icon: "heart",
      color: healthColor(health && health.health / health.maxHealth),
      current: life?.current,
      max: life?.max,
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
