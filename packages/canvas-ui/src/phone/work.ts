import type { BuildLineState } from "../build-line";
import { drawStepper } from "../glass-controls";
import { drawButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import { drawText, nameText } from "../kit/display/text";
import { scrollState, scrollView } from "../kit/overlays/parts";
import { frame, room } from "../kit/phone/frame";
import { flex, type Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";

type Page = "place" | "tools" | "review";
const pages = new WeakMap<
  () => BuildLineState,
  { page: Page; scroll: ReturnType<typeof scrollState> }
>();

/** Leave the room open to touch only while placing a piece. */
export function buildPage(
  ui: CanvasUI,
  read: () => BuildLineState,
  close: () => void,
) {
  const nav = pages.get(read) ?? { page: "place", scroll: scrollState() };
  pages.set(read, nav);
  const s = read(),
    { pending, order } = s;
  const go = (page: Page) => {
    nav.page = page;
    nav.scroll = scrollState();
    ui.invalidate();
  };
  const tool = s.tools.find((t) => t.id === s.selected);
  const color =
    s.tone === "problem"
      ? palette.gold
      : s.tone === "ok"
        ? palette.green
        : palette.text;
  const tools = () => go("tools");
  if (nav.page === "place" && !order) {
    const { x, y, w, h } = room(ui);
    const row = { x, y, w, h: 48 };
    const [pick, exit] = flex(row, [2, 1], 8);
    drawButton(
      ui,
      "build-tools",
      tool ? nameText(tool.name) : "Tools",
      pick!,
      tools,
      { icon: tool?.icon, trailingIcon: "chevron-down", disabled: pending },
    );
    drawButton(ui, "build-close", "Leave", exit!, close, { disabled: pending });
    const bottom = y + h - 48;
    const status = { x, y: bottom - 46, w, h: 38 };
    drawPlate(ui, status, { accent: color });
    drawText(ui, s.status || s.note, x + 10, status.y + 9, {
      size: 15,
      width: w - 20,
      color,
    });
    const [turn, level, clear, review] = flex(
      { ...row, y: bottom },
      [1, 1, 1, 1.2],
      8,
    );
    const option = { fontSize: 14, disabled: pending };
    drawButton(ui, "build-turn", "Turn", turn!, s.turn, option);
    drawButton(
      ui,
      "build-level",
      s.level.short ?? s.level.name,
      level!,
      s.level.next,
      { ...option, description: s.level.text },
    );
    drawButton(ui, "build-clear", "Clear", clear!, s.clear, {
      ...option,
      disabled: pending || !s.planned,
    });
    drawButton(ui, "build-review", "Review", review!, () => go("review"), {
      ...option,
      variant: "primary",
    });
    return;
  }
  ui.allowScenePointer = false;
  ui.sceneKeyCodes = undefined;
  const picking = nav.page === "tools";
  const area = frame(
    ui,
    {
      id: "build",
      title: picking ? "Tools" : order ? "Crane job" : "Review plan",
      closeDisabled: pending,
      headerAction:
        order && !picking
          ? {
              id: "build-tools",
              label: "Tools",
              onActivate: tools,
              disabled: pending,
            }
          : undefined,
    },
    order && !picking ? close : () => go("place"),
  );
  scrollView(ui, "build-options", area, nav.scroll, (r) => {
    let y = r.y;
    const row = (): Rect => {
      const top = y;
      y += 56;
      return { ...r, y: top, h: 48 };
    };
    const text = (value: string | undefined, c = palette.muted) => {
      if (!value) return;
      for (const line of ui.wrap(value, r.w, 16, "body")) {
        drawText(ui, line, r.x, y, { size: 16, face: "body", color: c });
        y += 22;
      }
      y += 8;
    };
    if (picking) {
      let group: string | undefined;
      for (const t of s.tools) {
        if (t.group !== group) text((group = t.group), palette.blue);
        drawButton(
          ui,
          "build-tool-" + t.id,
          nameText(t.name),
          row(),
          () => {
            if (read().pending) return;
            s.choose(t.id);
            go("place");
          },
          {
            selected: t.id === s.selected,
            align: "start",
            icon: t.icon,
            disabled: pending,
          },
        );
        text(t.text);
        text(t.detail);
      }
    } else {
      text(pending ? "Sending…" : s.status, color);
      if (order) {
        const disabled = pending || order.disabled;
        for (const [key, title] of [
          ["crane", "Crane"],
          ["from", "Pick up from"],
          ["to", "Deliver to"],
        ] as const) {
          const choice = order[key];
          text(title, palette.blue);
          if (!choice.options.length)
            text(
              key === "crane"
                ? "No crane here"
                : key === "to" && !order.from.value
                  ? "Choose a pickup first"
                  : "No matching containers",
            );
          for (const o of choice.options)
            drawButton(
              ui,
              "job-" + key + "-" + o.value,
              nameText(o.label),
              row(),
              () => choice.change(o.value),
              {
                align: "start",
                selected: o.value === choice.value,
                disabled:
                  pending ||
                  (key !== "crane" && disabled) ||
                  (key === "to" && !order.from.value),
              },
            );
        }
        text("Keep at pickup · units of each product");
        drawStepper(
          ui,
          "job-keep",
          row(),
          order.keep,
          0,
          4294967295,
          order.setKeep,
          {
            label: "Keep at pickup",
            disabled,
            input: {
              value: String(order.keep),
              maxLength: 10,
              change: (v) => {
                if (/^\d*$/.test(v))
                  order.setKeep(Math.min(4294967295, Number(v)));
              },
            },
          },
        );
        const [on, off] = flex(row(), [1, 1], 8);
        drawButton(ui, "job-on", "On", on!, () => order.setOn(true), {
          selected: order.on,
          disabled,
        });
        drawButton(ui, "job-paused", "Paused", off!, () => order.setOn(false), {
          selected: !order.on,
          disabled: disabled || !order.canPause,
        });
        drawButton(ui, "job-apply", "Apply", row(), order.apply, {
          variant: "primary",
          disabled: disabled || !order.canApply,
        });
      } else {
        text(tool?.name && nameText(tool.name), palette.blue);
        text(tool?.text);
        text(tool?.hint);
        text(s.level.text);
        text(s.note);
        text(s.price, s.short ? palette.gold : palette.text);
        text(s.metal);
        drawButton(
          ui,
          "build-commit",
          "Build",
          row(),
          () => {
            const now = read();
            if (!now.pending && now.canBuild && now.plan === s.plan) {
              now.build();
              go("place");
            }
          },
          { variant: "primary", disabled: pending || !s.canBuild },
        );
      }
    }
    return y - r.y;
  });
}
