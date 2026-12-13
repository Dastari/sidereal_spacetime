import { drawResourceMeter } from "./glass-controls";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Reserve = { current: number; max: number };
export type EvaReserves = {
  oxygenLitres: Reserve;
  batteryKJ: Reserve;
  propellantKg: Reserve;
};

type Meter = Parameters<typeof drawResourceMeter>[2];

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
    drawResourceMeter(ui, { ...rect, y: rect.y + i * h, h }, meter),
  );
}
