import { drawSectionHeading, drawText, textWidth } from "./kit/display/text";
import { drawKeyCaps } from "./kit/forms/settings";
import { bindingKeys } from "./kit/forms/parse";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { canvasFont } from "./typography";

type Row = Pick<Rect, "x" | "y" | "w">;
/** What every key does, by situation. Joined keys such as "KeyW+KeyS" are drawn
 * as separate caps. */
export const CONTROL_GROUPS: readonly {
  readonly title: string;
  readonly keys: readonly (readonly [string, string])[];
  readonly note?: string;
}[] = [
  {
    title: "On foot",
    keys: [
      ["KeyW+KeyA+KeyS+KeyD", "Walk"],
      ["Shift", "Sprint"],
      ["KeyC", "Crouch, or stand up. Aiming stands up too"],
      ["Space", "Climb over cover and low furniture. Faster in a sprint"],
      ["KeyE", "Use, cycle an airlock, take or leave a seat"],
      ["KeyX", "Sit on a bed, or lie down on a bench"],
      ["LMB", "Fire at the cursor"],
      ["KeyR", "Reload"],
      ["1–5", "Action bar"],
      ["6–8", "Learned skills"],
      ["Digit9+Digit0", "Quick slots"],
      ["KeyH", "Open or close the helmet visor"],
    ],
  },
  {
    title: "Helm",
    keys: [
      ["KeyW+KeyS", "Thrust"],
      ["KeyA+KeyD", "Turn"],
      ["Shift+KeyW", "Afterburner. Uses extra fuel and heats the engines"],
      ["KeyX", "Cruise. A and D still turn"],
      ["KeyQ", "Supercruise. A and D trim, Q drops out"],
      ["KeyP", "Autopilot to the waypoint"],
      ["1–6", "Select or clear a fire group"],
      ["LMB+Space", "Fire at the cursor"],
      ["KeyL", "Lock or release a missile target"],
      ["KeyR", "Reload the selected group from ship storage"],
      ["KeyT", "Return fire at recent attackers"],
      ["KeyG", "Run dark. Weapons and shields off, heat builds up"],
      ["KeyC+KeyB", "Learned helm skills"],
    ],
    note: "S ends cruise. W, A, S or D ends the autopilot.",
  },
  {
    title: "EVA",
    keys: [
      ["KeyW+KeyA+KeyS+KeyD", "Fly the way you press on the screen"],
      ["Shift+KeyA+KeyD", "Turn on the spot"],
      ["KeyX", "Stabilise"],
      ["KeyB", "Rescue beacon when stranded"],
    ],
    note: "Tethers are in Docking & rescue and magnetic boots in EVA suit, both on the Vessel tab.",
  },
  {
    title: "Windows and view",
    keys: [
      ["KeyU", "Character"],
      ["KeyI", "Inventory"],
      ["KeyM", "Tactical map. Right-click sets a waypoint"],
      ["KeyN", "Navigation"],
      ["KeyY", "Ship systems"],
      ["KeyF", "Factions and war"],
      ["KeyK", "Skills, level and points"],
      ["KeyJ", "Quests"],
      ["KeyV", "Combat mode"],
      ["Tab", "Deck or outside view, at the helm"],
      ["KeyZ", "Loot labels"],
      ["Right-drag", "Turn the view, on foot and in EVA"],
      ["KeyO", "Turn the view back. North up in EVA and on a station"],
      ["Wheel", "Zoom"],
      ["Escape", "Menu, or close a window"],
      ["F2", "Ship diagnostics"],
      ["F3+F4", "Render and network diagnostics"],
      ["F6", "Move keyboard focus to the interface"],
    ],
  },
];
const CAPS = CONTROL_GROUPS.map((group) =>
  group.keys.map(([binding]) => bindingKeys(binding)),
);
const ROW = 30;
const HEADING = 18;
const TEXT = 14;

/** The full key guide. Two columns when there is room. Rows outside `view`
 * are measured, not painted. Returns its height. */
export function drawControlsGuide(
  ui: CanvasUI,
  r: Row,
  view?: Pick<Rect, "y" | "h">,
) {
  const seen = (y: number, h: number) =>
    !view || (y < view.y + view.h && y + h > view.y);
  const columns = r.w >= 560 ? 2 : 1;
  const gap = 32;
  const w = (r.w - gap * (columns - 1)) / columns;
  const bottoms = Array.from({ length: columns }, () => r.y);
  CONTROL_GROUPS.forEach((group, i) => {
    // Reading order: down the first column, then the second.
    const column = columns > 1 && i > 1 ? 1 : 0;
    const x = r.x + column * (w + gap);
    let y = bottoms[column];
    if (y > r.y) y += 18;
    if (seen(y, HEADING))
      drawSectionHeading(ui, { x, y, w, h: HEADING }, group.title);
    y += HEADING + 12;
    const caps = Math.max(
      ...CAPS[i].map((keys) =>
        keys.reduce(
          (sum, key) =>
            sum + 5 + Math.max(24, ui.measureWidth(canvasFont(14), key) + 14),
          -5,
        ),
      ),
    );
    for (const [binding, action] of group.keys) {
      const left = caps + 14;
      const lines =
        textWidth(ui, action, TEXT) <= w - left
          ? [action]
          : ui.wrap(action, w - left, TEXT);
      const height = ROW + (lines.length - 1) * 18;
      if (seen(y, height)) {
        drawKeyCaps(ui, x, y, binding);
        lines.forEach((line, n) =>
          drawText(ui, line.trimEnd(), x + left, y + 5 + n * 18, {
            size: TEXT,
            color: palette.text,
            width: w - left,
          }),
        );
      }
      y += height;
    }
    if (group.note) {
      const lines = ui.wrap(group.note, w, 13, "body");
      lines.forEach((line, n) =>
        drawText(ui, line.trimEnd(), x, y + 4 + n * 18, {
          size: 13,
          face: "body",
          color: palette.muted,
        }),
      );
      y += lines.length * 18 + 6;
    }
    bottoms[column] = y;
  });
  return Math.max(...bottoms) - r.y;
}
