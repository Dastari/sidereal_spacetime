import type { ChoiceOption } from "./options";
import { chamfer, type ChoiceIcon, fade } from "./paint";

export type EmblemShape = "chevrons" | "sun" | "claw" | "cog" | "crystal";
/** A faction badge for option rows: a chamfered plate in the faction's colour. The
 * shape differs as well, so factions are not told apart by colour alone. */
export function factionIcon(shape: EmblemShape, color: string): ChoiceIcon {
  return (ui, r) => {
    const c = ui.ctx;
    const s = Math.min(r.w, r.h) / 16;
    c.save();
    c.translate(r.x + (r.w - 16 * s) / 2, r.y + (r.h - 16 * s) / 2);
    c.scale(s, s);
    chamfer(c, { x: 0.5, y: 0.5, w: 15, h: 15 }, 4);
    c.fillStyle = fade(color, 0.28);
    c.fill();
    c.strokeStyle = c.fillStyle = color;
    c.lineWidth = 1;
    c.stroke();
    c.lineWidth = 1.6;
    c.beginPath();
    if (shape === "chevrons")
      for (const y of [4.5, 8]) {
        c.moveTo(4, y + 3);
        c.lineTo(8, y);
        c.lineTo(12, y + 3);
      }
    else if (shape === "sun") {
      c.arc(8, 8, 2.2, 0, Math.PI * 2);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        c.moveTo(8 + Math.cos(a) * 3.8, 8 + Math.sin(a) * 3.8);
        c.lineTo(8 + Math.cos(a) * 5.6, 8 + Math.sin(a) * 5.6);
      }
    } else if (shape === "claw")
      for (const x of [4.5, 7.5, 10.5]) {
        c.moveTo(x + 1.5, 3.5);
        c.lineTo(x - 0.5, 12.5);
      }
    else if (shape === "cog") {
      c.arc(8, 8, 3, 0, Math.PI * 2);
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        c.moveTo(8 + Math.cos(a) * 3.4, 8 + Math.sin(a) * 3.4);
        c.lineTo(8 + Math.cos(a) * 5.2, 8 + Math.sin(a) * 5.2);
      }
    } else {
      c.moveTo(8, 2.8);
      c.lineTo(12, 7);
      c.lineTo(8, 13.2);
      c.lineTo(4, 7);
      c.closePath();
      c.moveTo(4, 7);
      c.lineTo(12, 7);
    }
    c.stroke();
    c.restore();
  };
}

export interface StationClock {
  readonly id: string;
  readonly name: string;
  readonly system: string;
  /** Minutes ahead of universal time. */
  readonly offset: number;
}
export const offsetText = (minutes: number) => {
  const m = Math.abs(minutes);
  return `UTC${minutes < 0 ? "−" : "+"}${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
/** Station clocks as select options that show the time there now. Build this once a
 * minute, not once a frame. */
export function stationClockOptions(
  clocks: readonly StationClock[],
  now: number,
): readonly ChoiceOption[] {
  return clocks.map((k) => {
    const local = new Date(now + k.offset * 60_000).toISOString();
    return {
      value: k.id,
      label: k.name,
      description: `${k.system}  ·  ${offsetText(k.offset)}`,
      detail: local.slice(11, 16),
      keywords: offsetText(k.offset),
    };
  });
}
