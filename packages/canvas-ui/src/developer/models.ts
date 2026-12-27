/**
 * The Models room of developer mode (#876): every model of the game in a list, and one of them on a
 * stand. It is turned by dragging, and its numbers stand beside it.
 */
import { drawSegmented } from "../kit/choices/toggles";
import { pushControl } from "../kit/data/interaction";
import { drawStatusMessage, type CollectionStatus } from "../kit/data/paint";
import {
  createPropertyGrid,
  type PropertyGroup,
} from "../kit/data/property-grid";
import { drawIconButton } from "../kit/display/button";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import {
  createDeveloperOutliner,
  type DeveloperOutlinerProps,
} from "./outliner";
import { drawDeveloperPanel } from "./panel";

export type ModelSide = "quarter" | "side" | "aft" | "top";
export interface DeveloperModelProps {
  readonly title: string;
  readonly detail: string;
  readonly groups: readonly PropertyGroup[];
  /** Left out once it can be drawn. */
  readonly status?: CollectionStatus;
  readonly draw: (r: Rect) => void;
  readonly turn: (dx: number, dy: number) => void;
  readonly zoom: (factor: number) => void;
  /** Undefined when somebody turned it by hand. */
  readonly side?: ModelSide;
  readonly lookFrom: (side: ModelSide) => void;
}
export interface DeveloperModelsProps {
  readonly outliner: DeveloperOutlinerProps;
  readonly model?: DeveloperModelProps;
}

const GAP = 12,
  SIDES: readonly { value: ModelSide; label: string }[] = [
    { value: "quarter", label: "Corner" },
    { value: "side", label: "Side" },
    { value: "aft", label: "End" },
    { value: "top", label: "Top" },
  ];

/** The list, the stand and the numbers in a row; with less room the list or the numbers below. */
export function modelsLayout(r: Rect) {
  if (r.w >= 980) {
    const list = Math.min(460, Math.round(r.w * 0.34)),
      facts = Math.min(340, Math.round(r.w * 0.24)),
      x = r.x + list + GAP;
    return {
      list: { ...r, w: list },
      stage: { ...r, x, w: r.w - list - facts - GAP * 2 },
      facts: { ...r, x: r.x + r.w - facts, w: facts },
    };
  }
  if (r.w >= 620) {
    const list = Math.min(280, Math.round(r.w * 0.36)),
      x = r.x + list + GAP,
      w = r.w - list - GAP,
      h = Math.round((r.h - GAP) * 0.62);
    return {
      list: { ...r, w: list },
      stage: { ...r, x, w, h },
      facts: { x, y: r.y + h + GAP, w, h: r.h - h - GAP },
    };
  }
  const h = Math.round((r.h - GAP) * 0.5);
  return {
    list: { ...r, y: r.y + h + GAP, h: r.h - h - GAP },
    stage: { ...r, h },
  };
}

export function createDeveloperModels(ui: CanvasUI, id: string) {
  const outliner = createDeveloperOutliner(ui, id + "-list"),
    grid = createPropertyGrid(ui, id + "-fields", { label: "Model" });
  return {
    draw(r: Rect, p: DeveloperModelsProps) {
      const at = modelsLayout(r),
        { model } = p;
      ui.panels.push(at.list, at.stage);
      outliner.draw(at.list, p.outliner);
      const body = drawDeveloperPanel(ui, id + "-stage", at.stage, {
        title: model?.title ?? "MODELS",
        detail: model?.detail,
        icon: "container",
      });
      if (!model)
        return drawStatusMessage(ui, id + "-none", body, {
          kind: "empty",
          title: "Choose a model",
          detail: "Everything the game can show is in the list.",
        });
      const size = ui.pointerType === "touch" ? 44 : 32,
        stand = { ...body, h: body.h - size - 8 },
        c = ui.ctx,
        light = c.createRadialGradient(
          stand.x + stand.w / 2,
          stand.y + stand.h * 0.45,
          10,
          stand.x + stand.w / 2,
          stand.y + stand.h / 2,
          Math.max(stand.w, stand.h) * 0.7,
        );
      light.addColorStop(0, "#2b3d63");
      light.addColorStop(1, "#0a1122");
      c.fillStyle = light;
      c.fillRect(stand.x, stand.y, stand.w, stand.h);
      if (model.status)
        drawStatusMessage(ui, id + "-status", stand, model.status);
      else {
        model.draw(stand);
        pushControl(ui, {
          id: id + "-turn",
          label: "Turn the model",
          rect: stand,
          drag: (dx, dy) => model.turn(dx * -0.01, dy * -0.01),
          drop: () => {},
          wheel: (dy) => {
            if (dy) model.zoom(1.15 ** Math.max(-3, Math.min(3, dy / 60)));
            return true;
          },
          cursor: "grab",
        });
      }
      const y = body.y + body.h - size,
        tools = size * 2 + 6;
      drawSegmented(
        ui,
        id + "-side",
        { x: body.x, y, w: Math.min(320, body.w - tools - 10), h: size },
        {
          label: "Look from",
          options: SIDES,
          value: model.side ?? ("" as ModelSide),
          change: model.lookFrom,
          disabled: !!model.status,
        },
      );
      for (const [i, [icon, label, factor]] of (
        [
          ["zoom-in", "Closer", 0.8],
          ["zoom-out", "Further away", 1.25],
        ] as const
      ).entries())
        drawIconButton(
          ui,
          `${id}-${icon}`,
          icon,
          label,
          {
            x: body.x + body.w - tools + i * (size + 6),
            y,
            w: size,
            h: size,
          },
          () => model.zoom(factor),
          { disabled: !!model.status },
        );
      if (!at.facts) return;
      ui.panels.push(at.facts);
      grid.draw(
        drawDeveloperPanel(ui, id + "-facts", at.facts, {
          title: "Details",
          icon: "info",
        }),
        { groups: model.groups },
      );
    },
  };
}
