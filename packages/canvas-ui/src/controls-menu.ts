import { drawSegmented, drawSwitch } from "./kit/choices/toggles";
import { drawSlider, sliderHeight } from "./kit/choices/sliders";
import { drawButton } from "./kit/display/button";
import { hintLabel } from "./kit/display/input-hint";
import { drawSectionHeading, drawText, textWidth } from "./kit/display/text";
import { drawKeybindField, drawKeyCaps } from "./kit/forms/settings";
import {
  ACTION_IDS,
  actionRow,
  type ActionGroup,
  type ActionId,
} from "./input/actions";
import {
  DEFAULT_CONTROL_SETTINGS,
  type ControlSettings,
  type InputDevice,
} from "./input/bindings";
import type { PlayerControls } from "./input/controls";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Row = Pick<Rect, "x" | "y" | "w">;
type Kind = "keys" | "pad";
const GROUPS: readonly ActionGroup[] = [
  "On foot",
  "Helm",
  "EVA",
  "Windows and view",
];
/** What has no row of its own: sticks, wheels and keys of the interface. */
const NOTES: Readonly<Record<InputDevice, readonly string[]>> = {
  keyboard: [
    "Hold the right mouse button to turn the view. The wheel zooms.",
    "In windows the arrow keys move to the next control, Enter presses it and Escape goes back. F6 moves the keyboard to the interface and back.",
    "F2 opens your ship with all its parts, F3 and F4 show render and network diagnostics.",
  ],
  gamepad: [
    "The left stick walks and flies. Pull it back to end cruise; any push ends the autopilot. The right stick aims a raised weapon, or turns the view and zooms.",
    "LB is a second set: hold it and press another button. With LB held the right stick zooms.",
    "Press the left stick once to sprint until you let it go.",
    "In windows the left stick or the D-pad moves, A presses, B goes back, X opens more choices, LB and RB step through everything and the right stick scrolls.",
  ],
  touch: [
    "Put a thumb on the left half to walk or fly. Push past the ring to sprint.",
    "Hold the large button to fire and drag it to aim.",
    "Drag anywhere else to turn the view. Pinch to zoom. Tap a thing to use it.",
  ],
};
const HEADING = 18;
const NOTE = 14;

/** The key guide and its settings in one place: every action with the key or
 * button it has now, which is also where the player changes it. */
export function createControlsMenu(ui: CanvasUI) {
  let shown: InputDevice | undefined;
  let answer: { readonly text: string; readonly refused?: boolean } | undefined;

  const bindingRow = (
    controls: PlayerControls,
    kind: Kind,
    id: ActionId,
    r: Row,
    row: number,
  ) => {
    const { bindings } = controls;
    const { label, fixed } = actionRow(id);
    const value = bindings.current(kind, id);
    const field = Math.min(210, r.w * 0.54);
    drawText(ui, label, r.x, r.y + (row - 15) / 2, {
      size: 15,
      width: r.w - field - 10,
    });
    const box = { x: r.x + r.w - field, y: r.y + 2, w: field };
    if (fixed) {
      drawKeyCaps(ui, box.x + 8, r.y + (row - 24) / 2, value, {
        room: field - 8,
      });
      return;
    }
    drawKeybindField(ui, `bind-${kind}-${id}`, box, {
      label,
      layout: "bare",
      gamepad: kind === "pad",
      layer: "Pad4",
      clearable: true,
      value: value || null,
      change(next) {
        const taken = next && bindings.conflict(kind, id, next);
        const before = value;
        if (!bindings.set(kind, id, next ?? ""))
          answer = {
            refused: true,
            text: `${label} cannot use that ${kind === "pad" ? "button" : "key"}. It is taken by the game.`,
          };
        else if (taken)
          answer = {
            text: before
              ? `${label} and ${actionRow(taken).label.toLowerCase()} changed places.`
              : `${label} took it. ${actionRow(taken).label} has nothing now.`,
          };
        else answer = undefined;
        ui.invalidate();
      },
      reset: bindings.changed(kind, id)
        ? () => {
            bindings.reset(kind, id);
            answer = undefined;
          }
        : undefined,
    });
  };

  const settings = (
    controls: PlayerControls,
    device: InputDevice,
    r: Row,
  ): number => {
    if (device === "keyboard") return 0;
    const { bindings } = controls;
    const s = bindings.settings;
    let y = r.y;
    const slider = (
      name: "moveDeadZone" | "aimDeadZone" | "turnSpeed" | "touchSize",
      label: string,
      min: number,
      max: number,
    ) => {
      const props = {
        label,
        value: s[name] * 100,
        min,
        max,
        step: 1,
        format: (v: number) => Math.round(v) + "%",
        change: (v: number) => bindings.configure({ [name]: v / 100 }),
      };
      const h = sliderHeight(ui, props);
      drawSlider(ui, name, { ...r, y, h }, props);
      y += h + 12;
    };
    const toggle = (
      name: "swapSticks" | "leftHanded",
      label: string,
      description: string,
    ) => {
      y += drawSwitch(
        ui,
        name,
        { x: r.x - 8, y, w: r.w + 16, h: 44 },
        {
          label,
          description,
          on: s[name],
          change: (on: boolean) => bindings.configure({ [name]: on }),
        },
      );
    };
    if (device === "gamepad") {
      slider("moveDeadZone", "Dead zone of the walking stick", 5, 50);
      slider("aimDeadZone", "Dead zone of the aiming stick", 5, 50);
      slider("turnSpeed", "Speed of turning the view", 25, 200);
      toggle(
        "swapSticks",
        "Swap the sticks",
        "Walk with the right stick, aim with the left.",
      );
    } else {
      drawText(ui, "Buttons on the screen", r.x, y, { size: 15, width: r.w });
      y += 24;
      drawSegmented(
        ui,
        "touch-buttons",
        { ...r, y, h: ui.phone ? 48 : 40 },
        {
          label: "Buttons on the screen",
          options: [
            { value: "auto", label: "When touched" },
            { value: "on", label: "Always" },
            { value: "off", label: "Never" },
          ],
          value: s.touchButtons,
          change: (value) =>
            bindings.configure({
              touchButtons: value as ControlSettings["touchButtons"],
            }),
        },
      );
      y += ui.phone ? 60 : 54;
      slider("touchSize", "Size of the stick and buttons", 80, 140);
      slider("turnSpeed", "Speed of turning the view", 25, 200);
      toggle(
        "leftHanded",
        "Left-handed",
        "The stick on the right, the buttons on the left.",
      );
    }
    return y + 10 - r.y;
  };

  /** Draws the page and returns its height. */
  return (r: Row, controls: PlayerControls) => {
    const { bindings } = controls;
    const device = shown ?? (ui.phone ? "touch" : controls.device);
    let y = r.y;
    drawSectionHeading(ui, { ...r, y, h: HEADING }, "Keys and buttons");
    y += HEADING + 12;
    drawSegmented(
      ui,
      "controls-device",
      { ...r, y, h: ui.phone ? 48 : 40 },
      {
        label: "Show the controls for",
        options: [
          { value: "keyboard", label: "Keyboard" },
          { value: "gamepad", label: "Gamepad" },
          { value: "touch", label: "Touch" },
        ],
        value: device,
        change: (value) => {
          shown = value as InputDevice;
          answer = undefined;
          ui.invalidate();
        },
      },
    );
    y += ui.phone ? 60 : 54;
    const key = (id: ActionId) => hintLabel(bindings.current("keys", id));
    const flying = `In EVA, hold ${key("forward")} to fly toward the pointer, ${key("back")} to back away or ${key("left")}/${key("right")} to strafe. Move the mouse to steer. Release to brake with the stabiliser on or drift with it off. At the helm, ${key("back")} ends cruise. ${key("forward")}, ${key("left")}, ${key("back")} or ${key("right")} ends the autopilot.`;
    const notes = NOTES[device];
    for (const note of device === "keyboard" ? [flying, ...notes] : notes) {
      for (const line of ui.wrap(note, r.w, NOTE, "body")) {
        drawText(ui, line.trimEnd(), r.x, y, {
          size: NOTE,
          face: "body",
          color: palette.muted,
        });
        y += 19;
      }
      y += 5;
    }
    y += 10;
    y += settings(controls, device, { ...r, y });
    const changed =
      Object.entries(DEFAULT_CONTROL_SETTINGS).some(
        ([name, value]) =>
          bindings.settings[name as keyof ControlSettings] !== value,
      ) ||
      ACTION_IDS.some(
        (id) => bindings.changed("keys", id) || bindings.changed("pad", id),
      );
    if (changed) {
      const label = "Reset all controls";
      drawButton(
        ui,
        "controls-reset",
        label,
        {
          x: r.x,
          y,
          w: Math.min(r.w, textWidth(ui, label, 15) + 56),
          h: ui.phone ? 48 : 40,
        },
        () => {
          bindings.reset();
          answer = undefined;
        },
        { icon: "refresh", fontSize: 15 },
      );
      y += ui.phone ? 56 : 52;
    }
    if (device === "touch") return y - r.y;

    if (answer) {
      for (const line of ui.wrap(answer.text, r.w, 14, "body")) {
        drawText(ui, line.trimEnd(), r.x, y, {
          size: 14,
          face: "body",
          color: answer.refused ? palette.gold : palette.blue,
        });
        y += 19;
      }
      y += 8;
    }
    const kind: Kind = device === "gamepad" ? "pad" : "keys";
    const columns = r.w >= 680 ? 2 : 1;
    const gap = 32;
    const w = (r.w - gap * (columns - 1)) / columns;
    const row = ui.pointerType === "touch" ? 50 : 42;
    const bottoms = Array.from({ length: columns }, () => y);
    GROUPS.forEach((group, i) => {
      const column = columns > 1 ? i % 2 : 0;
      const x = r.x + column * (w + gap);
      let at = bottoms[column];
      drawSectionHeading(ui, { x, y: at, w, h: HEADING }, group);
      at += HEADING + 8;
      for (const id of ACTION_IDS) {
        if (actionRow(id).group !== group) continue;
        // The stick does these.
        if (kind === "pad" && MOVES.has(id)) continue;
        bindingRow(controls, kind, id, { x, y: at, w }, row);
        at += row;
      }
      bottoms[column] = at + 18;
    });
    return Math.max(...bottoms) - r.y;
  };
}
const MOVES: ReadonlySet<ActionId> = new Set([
  "forward",
  "left",
  "back",
  "right",
  "fire-key",
]);
