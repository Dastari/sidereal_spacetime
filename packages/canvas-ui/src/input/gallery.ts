/** Samples for moving the focus and for the controls page. */
import { createControlsMenu } from "../controls-menu";
import { drawButton } from "../kit/display/button";
import { drawIcon } from "../kit/display/icon";
import { drawText } from "../kit/display/text";
import { drawSlider, sliderHeight } from "../kit/choices/sliders";
import { drawSpecimens, type KitPage } from "../kit/gallery-page";
import { palette, type CanvasUI } from "../toolkit";
import { actionRow, type ActionId, type Situation } from "./actions";
import { createBindings } from "./bindings";
import { createPlayerControls } from "./controls";
import { touchLayout } from "./touch-controls";

const focus: KitPage = {
  id: "focus",
  title: "Moving the focus",
  create(ui) {
    let pressed = "Nothing yet",
      level = 40;
    return ({ area }) => {
      const button = (
        id: string,
        label: string,
        rect: Parameters<typeof drawButton>[3],
        disabled = false,
      ) =>
        drawButton(ui, `focus-${id}`, label, rect, () => (pressed = label), {
          disabled,
        });
      return drawSpecimens(ui, area, [
        {
          label:
            "Arrow keys, D-pad and left stick go to the control that lies that way",
          height: 250,
          wide: true,
          draw: (r) => {
            const w = Math.min(130, (r.w - 24) / 3);
            const at = (column: number, y: number, span = 1) => ({
              x: r.x + column * (w + 12),
              y: r.y + y,
              w: w * span + 12 * (span - 1),
              h: 38,
            });
            button("a", "First", at(0, 0));
            button("b", "Second", at(1, 0));
            button("c", "Third", at(2, 0));
            button("d", "Wide", at(0, 52, 2));
            button("e", "Locked", at(2, 52), true);
            button("f", "Alone", at(2, 104));
            const slider = {
              label: "Left and right set a slider, up and down leave it",
              value: level,
              min: 0,
              max: 100,
              step: 5,
              format: (v: number) => `${v}%`,
              change: (v: number) => (level = v),
            };
            drawSlider(
              ui,
              "focus-level",
              {
                ...at(0, 158, 3),
                h: sliderHeight(ui, slider),
              },
              slider,
            );
            drawText(ui, `Pressed: ${pressed}`, r.x, r.y + 226, {
              size: 14,
              color: palette.muted,
              width: r.w,
            });
          },
        },
      ]);
    };
  },
};

const controlsPage: KitPage = {
  id: "controls",
  title: "Keys and buttons",
  create(ui) {
    // Kept here only: a sample must not change the player's own keys.
    const controls = createPlayerControls(createBindings());
    controls.bindings.subscribe(() => ui.invalidate());
    const menu = createControlsMenu(ui);
    return ({ area }) => menu(area, controls);
  },
};

const thumbs = (
  ui: CanvasUI,
  r: { x: number; y: number; w: number; h: number },
  situation: Situation,
  leftHanded: boolean,
) => {
  const { stick, buttons } = touchLayout(
    r,
    { situation, aiming: true, hidden: new Set<ActionId>() },
    { leftHanded, touchSize: 1 },
  );
  const c = ui.ctx;
  c.save();
  c.strokeStyle = palette.line;
  c.strokeRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = palette.blue;
  for (const disc of [stick, ...buttons]) {
    c.beginPath();
    c.arc(disc.x, disc.y, disc.r, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();
  for (const { id, x, y, r: size } of buttons)
    drawIcon(
      ui,
      { x: x - size / 2, y: y - size / 2, w: size, h: size },
      actionRow(id).touch!.icon,
      { color: palette.text },
    );
};
const touch: KitPage = {
  id: "touch",
  title: "Touch controls",
  create:
    (ui) =>
    ({ area }) =>
      drawSpecimens(
        ui,
        area,
        (
          [
            ["On foot, weapon up", "foot", false],
            ["At the helm", "helm", false],
            ["In space, left-handed", "eva", true],
          ] as const
        ).map(([label, situation, left]) => ({
          label,
          height: 220,
          draw: (r) => thumbs(ui, { ...r, h: 212 }, situation, left),
        })),
        340,
      ),
};

export const pages: readonly KitPage[] = [focus, controlsPage, touch];
