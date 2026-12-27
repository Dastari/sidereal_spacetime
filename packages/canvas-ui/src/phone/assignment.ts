import type { GameUIState } from "../index";
import { drawButton } from "../kit/display/button";
import { drawText, nameText } from "../kit/display/text";
import { drawPlate } from "../kit/display/hud";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { room } from "../kit/phone/frame";
import { palette, type CanvasUI } from "../toolkit";

/** An unassigned player can still have somewhere to walk. */
export function waitingForShip(s: GameUIState) {
  return (
    !!s.awaitingShip &&
    s.hasActor &&
    s.connected &&
    s.status === "ready" &&
    !s.interior &&
    !s.stationAboard &&
    !s.eva &&
    !s.seated &&
    !s.resting &&
    !s.rescue &&
    !s.offer &&
    !s.airlock &&
    !s.suitWarning &&
    s.vitals?.state !== "dead" &&
    s.vitals?.state !== "downed"
  );
}
export function assignmentPage(
  ui: CanvasUI,
  s: GameUIState,
  menu: () => void,
  chat?: () => void,
) {
  const a = room(ui),
    w = Math.min(480, a.w),
    x = a.x + (a.w - w) / 2;
  const h = Math.min(a.h, 318),
    y = a.y + (a.h - h) / 2;
  drawText(ui, nameText(s.actorName), x, y + 4, {
    size: 20,
    width: w,
    color: palette.blue,
  });
  const card = { x, y: y + 40, w, h: h - 96 };
  drawPlate(ui, card);
  scrollView(
    ui,
    "assignment-notes",
    { x: x + 14, y: card.y + 14, w: w - 28, h: card.h - 28 },
    local(ui, "assignment", scrollState),
    (r) => {
      let top = r.y;
      const line = (value: string, size: number, color: string) => {
        for (const part of ui.wrap(value, r.w, size, "body")) {
          drawText(ui, part, r.x, top, { size, face: "body", color });
          top += size + 6;
        }
        top += 8;
      };
      line(s.contextNotice?.title ?? s.shipName, 20, palette.gold);
      for (const value of s.contextNotice?.lines ?? [])
        line(value, 16, palette.text);
      if (s.error) line(s.error, 16, palette.red);
      return top - r.y;
    },
  );
  const buttons = { x, y: y + h - 48, w: chat ? (w - 8) / 2 : w, h: 48 };
  if (chat) drawButton(ui, "open-chat", "Chat", buttons, chat);
  drawButton(ui, "menu", "Menu", { ...buttons, x: x + w - buttons.w }, menu, {
    variant: "primary",
    icon: "menu",
  });
}
