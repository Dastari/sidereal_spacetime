import { uiTheme } from "@sidereal/ui/theme";
import { drawShade, onPicture } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { drawRingGauge, type RingFace } from "./kit/display/ring-gauge";
import { alpha, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import {
  facing,
  shipMeters,
  velocity,
  type HudStatus,
  type ShipHudState,
} from "./ship-hud";
import { shipSpeed } from "./helm-strip";
import { palette, type CanvasUI } from "./toolkit";
import { SHIP_RING } from "./you";

/** The own ship beside its pilot, as their own health is: its hull is the ring, its shield the eight
 * faces around it, its speed stands in the middle. How it looks is this file alone. */
const { colors } = uiTheme,
  RING = SHIP_RING.h,
  GAP = 10,
  ROWS = SHIP_RING.w - RING - GAP,
  ROW = 25;

/** The eight faces of a shield, from the bow on over port. */
export const shieldFaces = (
  shields: ShipHudState["shields"],
): readonly RingFace[] | undefined =>
  shields?.length
    ? Array.from({ length: 8 }, (_, sector) => {
        const face = shields.find((s) => s.sector === sector);
        return {
          off: !!face && !face.powered,
          part:
            face && face.capacityHp > 0
              ? Math.max(0, Math.min(1, face.chargeHp / face.capacityHp))
              : undefined,
        };
      })
    : undefined;

export function drawShipRing(
  ui: CanvasUI,
  r: Rect,
  state: HudStatus,
  ship: ShipHudState,
): Rect {
  const exact = ui.passiveHover(r),
    meters = shipMeters(ship, state.mass),
    hull = ship.crewReadings ? undefined : meters[0],
    rest = hull ? meters.slice(1) : meters,
    at = { x: r.x, y: r.y, w: RING, h: RING },
    known = Number.isFinite(hull?.fraction),
    whole = known && hull!.fraction! >= 0.99,
    rows = [
      { icon: "compass" as const, value: facing(state.heading) },
      // Whole it says nothing: the ring does.
      ...(!hull || (whole && !exact) ? [] : [hull]),
      ...rest,
    ],
    rowH = Math.min(ROW, Math.floor(r.h / rows.length)),
    x = at.x + RING + GAP,
    top = r.y + (r.h - rows.length * rowH) / 2,
    // The exact values are longer. Nothing stands so close beside it while they are read.
    w = exact ? 178 : ROWS,
    words = ship.crewReadings
      ? ""
      : ship.flight !== "Core powered"
        ? ship.flight === "Flight telemetry unavailable"
          ? "No flight data"
          : ship.flight
        : state.mode !== "Helm"
          ? state.mode
          : "";
  drawShade(ui, { x, y: top, w: ROWS, h: rows.length * rowH }, 0.74);
  drawShade(ui, at, 0.7);
  const {
      x: mx,
      y: my,
      radius,
    } = drawRingGauge(ui, at, {
      ...{ part: known ? hull!.fraction : undefined, sign: "hull" },
      color: hull?.color ?? palette.muted,
      faces: shieldFaces(ship.shields),
    }),
    speed =
      ship.transitSpeed !== undefined
        ? shipSpeed(ship.transitSpeed)
        : velocity(state.speed),
    [number = speed, unit = ""] = speed.split(" ");
  drawText(ui, number, mx, my - 20, {
    ...{ size: 28, align: "center", width: 2 * radius - 8, least: 18 },
  });
  drawText(ui, unit, mx, my + 10, {
    ...{ size: 14, align: "center", color: palette.muted },
  });
  onPicture(ui, undefined, () => {
    rows.forEach((row, i) => {
      const y = top + i * rowH,
        meter = "label" in row ? row : undefined,
        tone = meter?.color,
        trouble =
          tone === colors.signalRed ||
          tone === palette.red ||
          tone === palette.gold,
        color = trouble ? tone! : palette.muted,
        fraction = exact ? undefined : meter?.fraction,
        low = meter?.icon === "power-cell" && meter.summary?.endsWith(" Low");
      drawIcon(ui, { x, y: y + 3, w: 18, h: 18 }, row.icon, { color });
      drawText(
        ui,
        exact && meter?.icon === "power-cell"
          ? "Capacitors · " + meter.value
          : exact || !meter
            ? row.value
            : (meter.summary ?? meter.value),
        x + 26,
        y + 3,
        {
          ...{ size: 17, least: 12, color: trouble ? tone : palette.text },
          width: fraction === undefined ? w - 26 : low ? 68 : 50,
        },
      );
      if (fraction === undefined || !Number.isFinite(fraction)) return;
      const c = ui.ctx,
        left = x + (low ? 96 : 78),
        long = x + ROWS - left;
      c.fillStyle = alpha(uiTheme.surface.scrim, 0.7);
      c.fillRect(left - 1, y + 10, long + 2, 5);
      c.fillStyle = alpha(palette.text, 0.24);
      c.fillRect(left, y + 11, long, 3);
      c.fillStyle = trouble ? tone! : palette.blue;
      c.fillRect(left, y + 11, long * fraction, 3);
    });
  });
  if (!words) return exact ? { ...r, w: x + w - r.x } : r;
  const over = { x: r.x + 6, y: r.y - 26, w: 232, h: 22 };
  onPicture(
    ui,
    over,
    () =>
      drawText(ui, words, over.x, over.y + 2, {
        ...{ size: 16, width: over.w, least: 12 },
        color: ship.flight === "Core powered" ? palette.muted : palette.gold,
      }),
    0.5,
  );
  return { ...r, y: over.y, h: r.h + 26, w: exact ? x + w - r.x : r.w };
}
