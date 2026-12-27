import type { GameUIState, GameUIActions, ObjectTipState } from "../index";
import { drawHangarPanel } from "../hangar-panel";
import {
  drawStationLiftPanel,
  drawStationStaffButton,
  stationStaffLabel,
} from "../station-lift";
import {
  dismissWay,
  drawWayChip,
  WAY_LINE,
  wayChipWidth,
  wayShown,
} from "../way-notice";
import { drawButton } from "../kit/display/button";
import { frame, room } from "../kit/phone/frame";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import { drawText, nameText } from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import type { Rect } from "../layout";

const panel = (ui: CanvasUI) =>
  local(ui, "station-access", () => ({ open: "", scroll: scrollState() }));
function offered(s: GameUIState, tip?: ObjectTipState) {
  if (s.lockPanel?.grade)
    return ["lock-" + s.lockPanel.target, s.lockPanel.label];
  if (s.stationLift) return ["lift-" + s.stationLift.liftId, "Lift"];
  if (s.stationHangar)
    return [
      "hangar-" + s.stationHangar.hangars.map((h) => h.shipId).join(","),
      "Hangar",
    ];
  if (s.stationStaff)
    return ["staff-" + s.stationStaff.id, stationStaffLabel(s.stationStaff)];
  if (!s.seated && tip && tip.rows.length > 1)
    return ["near-" + (tip.id ?? tip.name), "Actions"];
}
function open(ui: CanvasUI, id: string) {
  const p = panel(ui);
  if (p.open === id) return;
  p.open = id;
  p.scroll.offset = 0;
  ui.invalidate();
}
export function accessOpen(ui: CanvasUI, s: GameUIState) {
  if (
    !s.hasActor ||
    !s.connected ||
    s.status !== "ready" ||
    s.vitals?.state === "dead" ||
    s.vitals?.state === "downed"
  ) {
    open(ui, "");
    return false;
  }
  const current = panel(ui).open;
  if (s.lockPanel?.grade) return true;
  if (current && !current.startsWith("near-") && offered(s)?.[0] !== current)
    open(ui, "");
  return !!panel(ui).open;
}
export function backAccess(ui: CanvasUI) {
  if (!panel(ui).open) return false;
  open(ui, "");
  return true;
}
export function accessPage(
  ui: CanvasUI,
  s: GameUIState,
  m: GameUIActions,
  tip?: ObjectTipState,
) {
  const choice = offered(s, tip),
    lock = s.lockPanel?.grade ? s.lockPanel : undefined;
  if (!choice || (!lock && panel(ui).open !== choice[0])) {
    open(ui, "");
    return;
  }
  const [id, title] = choice;
  if (lock && panel(ui).open) open(ui, "");
  const back = () =>
    lock ? m.operateLock?.(lock.target, "Dismiss") : open(ui, "");
  const r = frame(ui, { id: "access", title }, back);
  const nav = panel(ui);
  scrollView(ui, "station-controls", r, nav.scroll, (area) => {
    const { x, w } = area;
    let y = area.y;
    const note = (text: string, color = palette.muted) => {
      const h = ui.wrap(text, w, 16, "body").length * 23;
      ui.paragraph(text, { x, y, w, h }, 16, color);
      y += h + 10;
    };
    if (s.error) note(s.error, palette.red);
    if (lock) {
      const signal = lock.status.startsWith("NOW");
      note(
        "Grade " + lock.grade + " · " + lock.status,
        signal ? palette.green : palette.gold,
      );
      const cols = w >= 510 ? 3 : w >= 306 ? 2 : 1,
        width = (w + 8) / cols - 8;
      lock.actions.forEach((action, i) => {
        drawButton(
          ui,
          "lock-" + lock.target + "-" + action,
          action,
          {
            x: x + (i % cols) * (width + 8),
            y: y + Math.floor(i / cols) * 56,
            w: width,
            h: 48,
          },
          () => m.operateLock?.(lock.target, action),
          {
            selected: action === "Pulse" && signal,
            disabled: s.pending,
            fontSize: 16,
          },
        );
      });
      y += Math.ceil(lock.actions.length / cols) * 56;
    } else if (s.stationLift) {
      const lift = s.stationLift;
      y += drawStationLiftPanel(ui, { ...area, y }, lift, (d) =>
        m.chooseLiftDeck?.(lift.liftId, d),
      ).h;
    } else if (s.stationHangar) {
      y += drawHangarPanel(ui, { ...area, y }, s.stationHangar, {
        choose: (ship) => m.chooseHangar?.(ship),
        letIn: (ship, person, allow) => m.letIntoHangar?.(ship, person, allow),
      }).h;
    } else if (s.stationStaff) {
      drawStationStaffButton(
        ui,
        { x, y, w, h: 48 },
        s.stationStaff,
        (control, shut) => m.setStationLock?.(control, shut),
      );
      y += 56;
    } else if (tip && id.startsWith("near-")) {
      note(nameText(tip.name), palette.blue);
      if (tip.note) note(tip.note);
      for (const row of tip.rows) {
        drawButton(
          ui,
          "near-" + row.id,
          row.label,
          { x, y, w, h: 48 },
          () => {
            open(ui, "");
            m.objectAction?.(row.id);
          },
          { disabled: s.pending || !row.allowed, fontSize: 16 },
        );
        y += 56;
        if (!row.allowed && row.why) note(row.why);
      }
    }
    return y - area.y;
  });
}
/** A nearby lift or hangar stays optional so the player can walk away. */
export function accessPrompt(
  ui: CanvasUI,
  s: GameUIState,
  tip?: ObjectTipState,
) {
  const choice = offered(s, tip);
  if (!choice) return;
  const a = room(ui),
    tall = a.h > a.w;
  const width = Math.min(164, a.w - 102);
  drawButton(
    ui,
    "phone-access",
    choice[1],
    { x: a.x + a.w - width, y: a.y + (tall ? 94 : 58), w: width, h: 48 },
    () => open(ui, choice[0]),
    { fontSize: 16 },
  );
}
export function warnings(
  ui: CanvasUI,
  s: GameUIState,
  m: GameUIActions,
  area: Rect,
  fallback?: string,
) {
  const shout = m.warning?.();
  const notice = s.stationNotice,
    way = wayShown(ui, notice),
    station = way?.form === "line" ? way : undefined;
  if (way?.form === "chip" && notice) {
    // Folded: a sign at the end of the row, and a tap sends it away.
    const w = Math.min(area.w / 2, wayChipWidth(ui, way));
    drawWayChip(
      ui,
      { x: area.x + area.w - w, y: area.y - 4, w, h: 48 },
      way,
      notice,
    );
    area = { ...area, w: area.w - w - 8 };
  }
  const security = s.lockPanel?.target === "notice" ? s.lockPanel : undefined;
  const title = shout
    ? nameText(shout.who) +
      (shout.leftMs === undefined
        ? ""
        : " · " + Math.ceil(shout.leftMs / 1000) + " s")
    : (security?.label ??
      station?.title ??
      fallback ??
      s.contextNotice?.title ??
      s.zones?.join(" / "));
  if (!title) return;
  // Before the texts, which are only pictures. A tap sends it away.
  if (notice && station && !shout && !security)
    ui.hits.push({
      id: WAY_LINE,
      rect: { ...area, h: 44 },
      label: `${station.title}. ${station.advice}. Press to hide`,
      action: () => dismissWay(ui, notice),
    });
  const detail =
    shout?.text ??
    security?.status ??
    station?.text ??
    s.contextNotice?.lines.join(" ") ??
    s.zones?.join(" / ");
  drawText(ui, title, area.x, area.y, {
    size: 16,
    width: area.w,
    color:
      shout?.tone === "danger" || (!shout && !security && station?.danger)
        ? palette.red
        : palette.gold,
  });
  if (detail && detail !== title)
    ui.paragraph(
      detail,
      { ...area, y: area.y + 20, h: area.h - 20 },
      14,
      palette.text,
    );
}
