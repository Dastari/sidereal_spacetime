import type { GameUIState, GameUIActions, ObjectTipState } from "../index";
import { drawHangarPanel } from "../hangar-panel";
import {
  drawStationLiftPanel,
  drawStationStaffButton,
  stationStaffLabel,
} from "../station-lift";
import type { Message } from "../message-line";
import type { Play } from "./play";
import { drawButton } from "../kit/display/button";
import { frame, room } from "../kit/phone/frame";
import { thumbWords } from "../kit/phone/thumb";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import {
  actionLabel,
  actionSpoken,
  drawText,
  nameText,
} from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import type { Rect } from "../layout";
import { GOAL_LEAST } from "./goal";
import { lockHelp, lockStatusWords, lockWord } from "../lock-panel";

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
        "Grade " + lock.grade + " · " + lockStatusWords(lock.status),
        signal ? palette.green : palette.gold,
      );
      const cols = w >= 510 ? 3 : w >= 306 ? 2 : 1,
        width = (w + 8) / cols - 8;
      lock.actions.forEach((action, i) => {
        const word = lockWord(action);
        drawButton(
          ui,
          "lock-" + lock.target + "-" + action,
          nameText(word),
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
            a11y: { label: word },
          },
        );
      });
      y += Math.ceil(lock.actions.length / cols) * 56;
      for (const line of lockHelp(lock)) note(line);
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
          actionLabel(row, tip.name),
          { x, y, w, h: 48 },
          () => {
            open(ui, "");
            m.objectAction?.(row.id);
          },
          {
            disabled: s.pending || !row.allowed,
            fontSize: 16,
            a11y: { label: actionSpoken(row) },
          },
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
  // Sideways it stands in the row of the readings, so a message has the whole width under it.
  const width = Math.min(164, a.w - (tall ? 102 : 386));
  thumbWords(
    ui,
    "phone-access",
    choice[1],
    tall
      ? { x: a.x + a.w - width, y: a.y + 58, w: width, h: 48 }
      : { x: a.x + 262, y: a.y, w: width, h: 48 },
    () => open(ui, choice[0]),
    { lit: true },
  );
}
/** Once is enough: whoever plays upright knows it then. */
const SIDEWAYS: Message = {
  ...{ id: "sideways", icon: "rotate-cw", rank: 0 },
  ...{ text: "Turn sideways for more room", seconds: 6, knownS: Infinity },
};
/** What the game has to say, and while it is silent the state of the ship or the name of the place. */
export function warnings(
  ui: CanvasUI,
  s: GameUIState,
  say: Play["say"],
  area: Rect,
  /** What stands there while there is nothing to say, and where, if not in the same place. */
  quiet: {
    readonly text?: string;
    readonly at?: Rect;
    /** Something must be seen at once: no advice now. */
    readonly alarm?: boolean;
  } = {
    text: s.zones?.join(" / "),
  },
  goal?: Play["goal"],
) {
  const security = s.lockPanel?.target === "notice" ? s.lockPanel : undefined,
    said = say(area, [
      ...(security ? [security] : []).map(({ label, status }): Message => ({
        ...{ id: "lock:" + label, icon: "lock", tone: "warning" },
        ...{ title: label, text: status },
      })),
      ...(ui.height > ui.width && !quiet.alarm ? [SIDEWAYS] : []),
    ]),
    at = quiet.at ?? area;
  if (said) return;
  if (quiet.text)
    drawText(ui, quiet.text, at.x, at.y, {
      ...{ size: 16, width: at.w, color: palette.gold },
    });
  const down = quiet.text && !quiet.at ? 24 : 0;
  if (area.h - down >= GOAL_LEAST)
    goal?.({ ...area, y: area.y + down, h: area.h - down });
}
