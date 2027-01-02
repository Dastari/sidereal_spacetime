/** The picture of a room on the station map: the same subject as on the signs of the station. */
import {
  isMedicalLetter,
  MEDICAL_MARK,
  MEDICAL_MARK_SHARE,
  MEDICAL_MINT,
} from "@sidereal/content/station-medical-mark";
import type { StationRoom } from "@sidereal/content/station-plan";
import { roomIcon, type SignIcon } from "@sidereal/content/station-sign-icons";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { chamfer } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

const KIT: Readonly<Record<SignIcon, KitIcon>> = {
  shield: "shield",
  crate: "crate",
  target: "target-lock",
  bed: "bed",
  cup: "cup",
  bowl: "bowl",
  glass: "glass",
  tree: "sun",
  book: "book",
  gear: "gear",
  recycle: "recycle",
  eye: "eye",
  people: "users",
  info: "info",
  medical: "medkit",
  case: "suit",
  ship: "ship",
  key: "key",
  drone: "drone",
  pistol: "pistol",
  helmet: "helmet",
  bag: "store",
  engine: "thruster",
  bolt: "bolt",
  turret: "turret",
  paint: "brush",
  wrench: "wrench",
  belt: "container",
  lift: "chevrons-up-down",
  lock: "lock",
};
export const roomSymbol = (room: Pick<StationRoom, "name">): KitIcon =>
  KIT[roomIcon(room)];

const INK = "#0b1018";
/** The mark of Medical, as on every sign of it. */
export function drawMedicalMark(ui: CanvasUI, r: Rect) {
  const c = ui.ctx,
    half = (r.w * MEDICAL_MARK_SHARE) / 2;
  c.fillStyle = MEDICAL_MINT;
  c.beginPath();
  for (const shape of MEDICAL_MARK) {
    for (const [i, [x, y]] of shape.entries()) {
      const p = [r.x + r.w / 2 + x * half, r.y + r.h / 2 - y * half] as const;
      if (i) c.lineTo(...p);
      else c.moveTo(...p);
    }
    c.closePath();
  }
  c.fill();
}
/** A tile in the colour of the area with the picture in it. */
export function drawRoomTile(
  ui: CanvasUI,
  r: Rect,
  room: Pick<StationRoom, "name">,
  area: { letter: string; color: string },
) {
  const medical = isMedicalLetter(area.letter);
  ui.ctx.fillStyle = medical ? INK : area.color;
  chamfer(ui, r, Math.max(3, r.w * 0.14));
  ui.ctx.fill();
  if (medical) return drawMedicalMark(ui, r);
  const s = Math.round(r.w * 0.72);
  drawIcon(
    ui,
    { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s },
    roomSymbol(room),
    { color: INK },
  );
}
/** The colour of a room on every map. None: a place that has no area of its own. */
export function roomColor(
  room: Pick<StationRoom, "secret" | "area" | "access" | "district">,
  district: (id: string) => string | undefined,
): string | undefined {
  if (room.secret) return undefined;
  if (room.area === "restricted") return palette.red;
  if (room.area === "private") return palette.gold;
  return room.access === "public" ? district(room.district) : undefined;
}
