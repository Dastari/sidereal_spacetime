import { drawText } from "./kit/display/text";
import type { GameUIActions } from "./index";
import type { PlayerControls } from "./input/controls";
import { drawButton } from "./kit/display/button";
import { onPicture } from "./kit/display/hud";
import {
  bindMarquee,
  drawMarquee,
  type MarqueePoint,
} from "./kit/overlays/marquee";
import { contains, grid, overlaps, type Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Mode = "tractor" | "drone" | "attack" | "select";
export interface PickupControls {
  enabled(): boolean;
  readonly selected: ReadonlySet<string>;
  readonly message: string;
  readonly running: boolean;
  points(box?: Rect, selected?: ReadonlySet<string>): MarqueePoint[];
  select(keys: string[]): void;
  order(method: "tractor" | "drone", keys?: string[]): void;
  cancel(): void;
}
export function boxMode(
  e: Pick<PointerEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">,
  armed?: Mode,
): Mode | undefined {
  if (
    e.metaKey ||
    Number(e.ctrlKey) + Number(e.altKey) + Number(e.shiftKey) > 1
  )
    return;
  return e.ctrlKey
    ? "attack"
    : e.altKey
      ? "drone"
      : e.shiftKey
        ? "tractor"
        : armed;
}

export function createPickupControls(
  ui: CanvasUI,
  controls: PlayerControls,
  actions: () => GameUIActions,
  available: () => boolean,
) {
  let armed: Mode | undefined,
    choosing = false,
    upperBox = false;
  const enabled = () => !!actions().pickups?.enabled() && available();
  const drag = bindMarquee(
    ui,
    enabled,
    (e) => {
      const mode = boxMode(e, armed);
      if (mode === "tractor" && e.shiftKey) {
        // The same Shift must not keep the afterburner held.
        controls.releaseForGesture("ShiftLeft");
        controls.releaseForGesture("ShiftRight");
      }
      return mode;
    },
    (mode, r) => {
      armed = undefined;
      choosing = false;
      const { pickups, attackBox, droneBox } = actions();
      if (!pickups) return;
      const k = ui.scale,
        box = { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k };
      if (mode === "attack") return attackBox?.(box);
      upperBox = r.y + r.h / 2 < ui.height / 2;
      const keys = pickups
        .points(box)
        .filter(
          (p) =>
            !ui.panels.some((panel) => contains(panel, p.x / k, p.y / k)) &&
            !ui.hits.some((hit) => contains(hit.rect, p.x / k, p.y / k)),
        )
        .map((p) => p.id);
      if (mode === "select") return pickups.select(keys);
      if (mode === "drone") droneBox?.(box);
      if (keys.length || mode !== "drone" || !droneBox)
        pickups.order(mode, keys);
    },
  );
  const back = () => {
    if (armed || choosing || drag.mode) {
      drag.cancel();
      armed = undefined;
      choosing = false;
      return true;
    }
    const p = actions().pickups;
    if (!p || (!p.running && !p.selected.size && !p.message)) return false;
    p.cancel();
    return true;
  };
  let marks: MarqueePoint[] = [];
  const revision = () => {
    const p = actions().pickups,
      box = drag.selection.box;
    if (!p || (!box && !p.selected.size) || !enabled()) {
      marks = [];
      return "";
    }
    const k = ui.scale;
    const points = p
      .points(undefined, box ? undefined : p.selected)
      .map((q) => ({ ...q, x: q.x / k, y: q.y / k }));
    marks = box
      ? drag.mode === "attack"
        ? []
        : drag.selection.within(points)
      : points;
    return [
      box?.x,
      box?.y,
      box?.w,
      box?.h,
      ...marks.map((p) => Math.round(p.x) + "," + Math.round(p.y)),
    ].join("|");
  };
  const draw = () => {
    const p = actions().pickups;
    if (!p || !enabled()) {
      drag.cancel();
      armed = undefined;
      choosing = false;
      return;
    }
    // A captured pointer cannot tap Cancel. Clear this overlay and its hits
    // while dragging so it does not hide contacts inside the rectangle.
    if (drag.selection.box) return;
    const count = p.selected.size,
      touch = !!ui.phone || controls.device === "touch";
    const selected = !!count && !p.running;
    const expanded = choosing || selected || armed || p.message || p.running;
    const w = Math.min(ui.width - 16, expanded ? 386 : touch ? 110 : 320),
      h = touch ? 42 : 30;
    const x = (ui.width - w) / 2;
    // Keep the touch controls clear of the pickups just marked. Anchor to
    // the released rectangle so a moving drone cannot move a button mid-tap.
    const below =
      touch && upperBox && (selected || p.running) && !choosing && !armed;
    const start = touch ? 64 : 52;
    let y = start;
    const bounds = { x, y, w, h: h + (expanded ? 21 : 0) };
    const candidates = below ? [ui.height - 140] : [];
    for (let next = start; next < ui.height * 0.43; next += 8)
      candidates.push(next);
    for (const next of candidates) {
      if (next < start) continue;
      if (
        !ui.hits.some((hit) => overlaps({ ...bounds, y: next }, hit.rect)) &&
        !ui.panels.some((panel) => overlaps({ ...bounds, y: next }, panel))
      ) {
        y = next;
        break;
      }
    }
    const line = (text: string) =>
      onPicture(ui, { x, y, w, h: 20 }, () =>
        drawText(ui, text, x + w / 2, y, {
          size: 13,
          width: w,
          align: "center",
        }),
      );
    const title = {
      tractor: "Tractor",
      drone: "Drones",
      select: "Select",
      attack: "Attack",
    };
    const dismiss = () => {
      back();
      ui.invalidate();
    };
    if (armed) {
      line(title[armed] + " · drag a box in space");
      drawButton(
        ui,
        "box-cancel",
        "Cancel",
        { x: x + w / 2 - 48, y: y + 21, w: 96, h },
        dismiss,
      );
    } else if (choosing) {
      line("Choose a box, then drag in space");
      const modes: Mode[] = ["select", "tractor", "drone"];
      if (actions().attackBox) modes.push("attack");
      const slots = grid(
        { x, y: y + 21, w, h },
        modes.length + 1,
        modes.length + 1,
        3,
      );
      modes.forEach((m, i) =>
        drawButton(
          ui,
          "box-" + m,
          title[m],
          slots[i]!,
          () => {
            armed = m;
            choosing = false;
          },
          { fontSize: 13 },
        ),
      );
      drawButton(ui, "box-cancel", "Cancel", slots.at(-1)!, dismiss, {
        fontSize: 13,
      });
    } else if (selected) {
      const rocks = [...p.selected].filter((key) =>
        key.startsWith("asteroid:"),
      ).length;
      const items = count - rocks;
      line(
        items +
          (items === 1 ? " pickup" : " pickups") +
          (rocks
            ? " · " +
              rocks +
              (rocks === 1 ? " rock" : " rocks") +
              " · mine separately"
            : ""),
      );
      const [a, b, c] = grid({ x, y: y + 21, w, h }, 3, 3, 4);
      drawButton(
        ui,
        "pickup-tractor",
        "Tractor",
        a!,
        () => p.order("tractor"),
        {
          hint: controls.hints("tractor-pickup")[0],
          disabled: rocks === count,
          fontSize: 14,
        },
      );
      drawButton(ui, "pickup-drone", "Salvage", b!, () => p.order("drone"), {
        hint: controls.hints("drone-pickup")[0],
        disabled: rocks === count,
        fontSize: 14,
      });
      drawButton(ui, "box-cancel", "Clear", c!, dismiss, { fontSize: 14 });
    } else {
      if (p.message || p.running) {
        line(p.message || count + " queued");
        y += 21;
      }
      const wide = !!p.message || p.running;
      const button = {
        x: wide ? x + w / 2 - 102 : x,
        y,
        w: touch ? 108 : 92,
        h,
      };
      drawButton(
        ui,
        "pickup-box",
        "Box select",
        button,
        () => {
          choosing = true;
        },
        { fontSize: 14 },
      );
      if (wide)
        drawButton(
          ui,
          "box-cancel",
          p.running ? "Stop queue" : "Dismiss",
          { ...button, x: button.x + button.w + 6, w: 106 },
          dismiss,
          { fontSize: 14 },
        );
      else if (!touch)
        onPicture(ui, { x: x + 98, y, w: w - 98, h }, () => {
          const key = (id: "tractor-pickup" | "drone-pickup") =>
            controls.hints(id).length ? controls.word(id) + " " : "";
          ui.text(
            key("tractor-pickup") +
              "Tractor · " +
              key("drone-pickup") +
              "Salvage",
            x + 100,
            y,
            13,
            palette.text,
            w - 100,
          );
          ui.text(
            "Drag  Shift tractor · Alt drones" +
              (actions().attackBox ? " · Ctrl attack" : ""),
            x + 100,
            y + 15,
            11,
            palette.muted,
            w - 100,
          );
        });
    }
  };
  return {
    draw,
    back,
    revision,
    paint: () => drawMarquee(ui, drag.selection.box, marks),
    dispose: drag.dispose,
  };
}
