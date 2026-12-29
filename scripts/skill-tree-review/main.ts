/** Sheets for a choice: the skill tree in three directions, the card of a skill, the background
 * page (#3087). Drawn with the kit, no part of the game.
 *
 *   npx vite --config scripts/ui-kit-review/vite.config.ts --port 5480
 *   /scripts/skill-tree-review/index.html?sheet=star&who=veteran&skill=shield-patient */
import { withSkin } from "@sidereal/ui/theme";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { QUIET } from "../../packages/canvas-ui/src/screens/window-looks";
import { loadBuilds } from "../../packages/canvas-ui/src/control-builds";
import { entryGrid } from "../../packages/canvas-ui/src/entry-grid";
import { NEW, VETERAN } from "./model";
import { sheets } from "./sheets";

const q = new URL(location.href).searchParams;
const canvas = document.querySelector("canvas")!;
loadBuilds();
const ui = new CanvasUI(canvas, undefined, {
  label: "Skill tree sheets",
  scopedInput: true,
});
const cut = new Set<string>(),
  notes = new Set<string>();
const back = q.get("back") ? new Image() : undefined;
if (back) {
  back.onload = () => ui.invalidate();
  back.src = "/" + q.get("back");
}
// The ground of the character creation: the grid of the sign-in page.
const grid = ["cards", "line"].includes(q.get("sheet") ?? "")
  ? entryGrid(canvas)
  : undefined;
if (grid) canvas.style.position = "relative";
ui.draw = () => {
  (ui as { screen?: unknown }).screen = {
    least: 0,
    cut: (t: string) => cut.add(t),
  };
  const c = ui.ctx;
  grid?.draw(false, false);
  if (!grid) {
    c.fillStyle = "#020a1c";
    c.fillRect(0, 0, ui.width, ui.height);
  }
  if (back?.complete && back.naturalWidth) {
    c.drawImage(back, 0, 0, ui.width, ui.height);
    c.fillStyle = "rgba(1,8,24,.62)";
    c.fillRect(0, 0, ui.width, ui.height);
  }
  withSkin(QUIET, () => {
    const say = sheets[q.get("sheet") ?? "star"]!(ui, {
      p: q.get("who") === "new" ? NEW : VETERAN,
      skill: q.get("skill") ?? "shield-patient",
      q,
    });
    if (say) notes.add(JSON.stringify(say));
  });
};
new ResizeObserver(() => ui.invalidate()).observe(canvas);
ui.invalidate();
Object.assign(window, {
  ui,
  cut,
  notes,
  again: () => {
    cut.clear();
    notes.clear();
    ui.invalidate();
  },
});
