/** Everything about one kind of part: what it does, where each one is, how it does, and what can be done. */
import { scrollView } from "../kit/overlays/parts";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { inTrouble, kindState, type ShipWindowPart } from "./model";
import {
  button,
  capacitorBlock,
  choice,
  heading,
  icon,
  para,
  partColor,
  partName,
  partPicture,
  say,
  toneInk,
  type ShipPageInput,
} from "./pieces";
import type { KitButtonOptions } from "../kit/display/button";
import { nameText } from "../kit/display/text";

/** The one of several equal parts that is meant: the chosen one, else the one that needs help. */
export const partMeant = (all: readonly ShipWindowPart[], id: string) =>
  all.find((p) => p.id === id) ?? all.find(inTrouble) ?? all[0];

interface PartAction {
  id: string;
  label: string;
  run: () => void;
  options?: KitButtonOptions;
}
/** What the player can do with a part right now. What cannot be done from here is said in words:
 * there is no button that does nothing. */
export function partActions(p: ShipPageInput, part: ShipWindowPart) {
  const actions: PartAction[] = [],
    notes: string[] = [],
    { repair, switch: control } = part;
  if (repair) {
    const { targetId, kitsNeeded, kitsHave, distanceM, reachM } = repair,
      kits = (n: number) => `${n} patch ${n === 1 ? "kit" : "kits"}`;
    if (!(distanceM <= reachM))
      notes.push(
        Number.isFinite(distanceM)
          ? `To repair it, go to it. It is ${Math.max(1, Math.round(distanceM))} m away.`
          : "To repair it, go to it.",
      );
    else if (kitsHave >= kitsNeeded)
      actions.push({
        id: "repair",
        label: `Repair, ${Math.round(repair.repairS)} s`,
        run: () => p.repair(targetId, true),
        options: { variant: "primary", icon: "weld" },
      });
    else {
      notes.push(
        `A repair takes ${kits(kitsNeeded)}. You have ${kitsHave || "none"}.`,
      );
      if (repair.broken)
        actions.push({
          id: "patch",
          label: `Patch, ${Math.round(repair.patchS)} s`,
          run: () => p.repair(targetId, false),
          options: { variant: "primary", icon: "patch" },
        });
    }
    if (repair.dronesFirst !== undefined) {
      const first = repair.dronesFirst;
      actions.push({
        id: "drones",
        label: first ? "Drones: free choice" : "Drones here first",
        run: () => p.aimDrones(targetId, !first),
        options: { icon: "drone" },
      });
    }
  }
  if (control && !control.refusal)
    actions.push({
      id: "switch",
      label: control.on ? "Switch off" : "Switch on",
      run: () => p.flip(part.id, !control.on),
      options: { icon: "power" },
    });
  else if (control?.refusal)
    notes.push(control.refusal.replace(/[^.]$/, "$&."));
  return { actions, notes };
}
/** Buttons at the lower edge of `r`, two in a row, and over them what has to be said. Gives the
 * height used. */
export function drawActions(
  ui: CanvasUI,
  r: Rect,
  { actions, notes }: ReturnType<typeof partActions>,
  high: number,
  pending: boolean,
) {
  const rows = Math.ceil(actions.length / 2),
    gap = 10;
  let y = r.y + r.h - rows * (high + gap) + (rows ? gap : 0);
  actions.forEach((a, i) => {
    const alone = i === actions.length - 1 && !(i % 2),
      w = alone ? r.w : (r.w - gap) / 2;
    button(
      ui,
      `ship-do-${a.id}`,
      nameText(a.label),
      {
        x: r.x + (i % 2) * (w + gap),
        y: y + Math.floor(i / 2) * (high + gap),
        w,
        h: high,
      },
      a.run,
      {
        ...a.options,
        a11y: { label: a.label, ...a.options?.a11y },
        disabled: pending,
      },
    );
  });
  if (!notes.length) return r.y + r.h - y;
  const words = notes.join(" ");
  const lines = Math.min(3, ui.wrap(words, r.w - 28, 15, "label").length);
  y -= lines * 20 + (rows ? 8 : 0);
  icon(ui, "info", r.x, y + 1, 18, palette.muted);
  para(ui, words, r.x + 28, y, r.w - 28, 15, palette.muted, 3);
  return r.y + r.h - y;
}

/** The panel without its buttons. Gives its height. */
export function partDetails(
  ui: CanvasUI,
  p: ShipPageInput,
  all: readonly ShipWindowPart[],
  { x, y: top, w }: Rect,
  picture = 118,
) {
  const [first] = all,
    meant = partMeant(all, p.view.id)!,
    state = kindState(all),
    tx = x + picture + 16,
    tw = w - picture - 16;
  if (!first) return 0;
  let y = top;
  partPicture(ui, first, { x, y, w: picture, h: picture });
  let ty = y + 8;
  ty += partName(ui, first.name, tx, ty, tw, 23) + 2;
  if (first.size) {
    say(ui, first.size, tx, ty, 16, palette.muted);
    ty += 24;
  }
  ty += para(ui, state.words, tx, ty, tw, 17, toneInk(state.tone), 2);
  y = Math.max(y + picture + 14, ty + 10);
  y += para(ui, first.does, x, y, w, 17, palette.text, 4) + 16;
  const { capacitor } = p.ship;
  if (capacitor && first.kind.startsWith("capacitor."))
    y += capacitorBlock(ui, capacitor, p.ship.parts, x, y, w) + 12;
  y += heading(ui, all.length > 1 ? "Where they are" : "Where it is", x, y, w);
  if (all.length === 1) {
    icon(ui, "locate", x, y + 2, 18, partColor(first));
    y +=
      para(ui, `${first.place}.`, x + 28, y, w - 28, 18, palette.text, 3) + 6;
    if (first.why)
      y +=
        para(ui, first.why, x + 28, y, w - 28, 15, toneInk(first.tone), 4) + 6;
  } else
    for (const part of all) {
      const on = part === meant,
        lines = Math.min(2, ui.wrap(part.place, w - 48, 15, "label").length),
        h = 14 + lines * 20 + 20;
      choice(
        ui,
        `ship-part-${part.id}`,
        `${part.place}, ${part.state}`,
        { x, y, w, h },
        () => p.go({ id: part.id }),
        (r) => {
          icon(ui, "locate", r.x + 10, r.y + 9, 18, partColor(part));
          para(
            ui,
            part.place,
            r.x + 38,
            r.y + 8,
            r.w - 48,
            15,
            palette.text,
            2,
          );
          say(
            ui,
            part.state,
            r.x + 38,
            r.y + 8 + lines * 20,
            14,
            toneInk(part.tone),
            { width: r.w - 48, least: 12 },
          );
        },
        { selected: on, bare: true },
      );
      y += h + 4;
    }
  if (all.length > 1 && meant.why && meant.tone !== "good") {
    y += 6;
    y += para(ui, meant.why, x, y, w, 15, toneInk(meant.tone), 4);
  }
  y += 12;
  if (meant.facts.length) {
    y += heading(ui, "What it can do", x, y, w);
    for (const [label, value] of meant.facts) {
      const used = say(ui, label, x, y, 16, palette.muted, {
        width: w * 0.45,
        least: 13,
      });
      say(ui, value, x + w, y, 16, palette.text, {
        align: "right",
        width: w - used - 12,
        least: 12,
      });
      y += 27;
    }
  }
  return y - top;
}
export function partPanel(
  ui: CanvasUI,
  p: ShipPageInput,
  all: readonly ShipWindowPart[],
  r: Rect,
) {
  const meant = partMeant(all, p.view.id);
  if (!meant) return;
  const used = drawActions(ui, r, partActions(p, meant), 44, !!p.ship.pending),
    room = { ...r, h: r.h - used - (used ? 14 : 0) };
  scrollView(ui, "ship-about", room, p.view.scroll.about, (at) =>
    partDetails(ui, p, all, at),
  );
}
