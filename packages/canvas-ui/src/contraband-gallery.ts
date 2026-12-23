import { inventoryDefinition } from "@sidereal/content/inventory";
import { LAW_STEPS } from "@sidereal/content/contraband";
import {
  createContrabandWindow,
  type ContrabandView,
} from "./contraband-window";
import { drawEffectStatus } from "./effect-status";
import type { KitPage } from "./kit/gallery-page";
import { drawSurface } from "./kit/display/card";
import { inset } from "./kit/display/layout";
import { createLawWindow, type LawAnswer, type LawView } from "./law-window";
import type { CanvasUI } from "./toolkit";

type Redraw = Pick<CanvasUI, "invalidate">;
const BOTTLE = inventoryDefinition("contraband-bilgefire")!;
const front = {
  connected: true,
  pending: false,
} as const;
/** A hidden place with local money. Nothing here reaches the game. */
export function sampleContraband(ui: Redraw, sells: boolean) {
  let credits = 180,
    left = 6,
    carried = sells ? 0 : 4;
  const view = (): ContrabandView => ({
    ...front,
    name: sells ? "A second slot" : "A false back",
    sign: sells ? "SECOND SLOT" : "FALSE BACK",
    icon: sells ? "bowl" : "door",
    accent: "amber",
    credits,
    sells,
    offers: [{ definition: BOTTLE, price: sells ? 20 : 48, left, carried }],
  });
  return {
    view,
    actions: {
      trade(_: string, price: number) {
        credits += sells ? -price : price;
        carried += sells ? 1 : -1;
        left--;
        ui.invalidate();
      },
      close: () => {},
    },
  };
}
/** A find of the Common Watch, by how many are on the record. */
export function sampleLaw(ui: Redraw, finds: number, waiting = false) {
  const step = LAW_STEPS[Math.min(finds, LAW_STEPS.length) - 1]!,
    until = performance.now() + step.waitMs * 0.7;
  let stage: "open" | "waiting" | "done" = waiting ? "waiting" : "open";
  const view = (): LawView => ({
    ...front,
    name: "Common Watch",
    sign: stage === "done" ? "FREE TO GO" : "CONTRABAND",
    icon: "shield",
    accent: "cyan",
    credits: 260,
    waiting: stage === "waiting",
    goods: [{ definition: BOTTLE, count: 3 }],
    finds,
    fine: Math.ceil(120 * step.fine),
    waitMs: step.waitMs,
    waitLeftMs:
      stage === "waiting"
        ? Math.max(0, until - performance.now())
        : step.waitMs,
    here: true,
  });
  return {
    view,
    actions: {
      answer(choice: LawAnswer) {
        stage = choice === "wait" ? "waiting" : "done";
        ui.invalidate();
      },
      leave() {
        stage = "open";
        ui.invalidate();
      },
      close: () => {},
    },
  };
}

type Paint = ReturnType<typeof createLawWindow>["paint"];
const page = (
  id: string,
  title: string,
  size: { w: number; h: number },
  create: (ui: CanvasUI) => Paint,
): KitPage => ({
  id,
  title,
  create(ui) {
    const paint = create(ui);
    return ({ area }) => {
      const r = { ...area, w: Math.min(area.w, size.w), h: size.h };
      drawSurface(ui, r);
      paint(ui, inset(r, 14));
      return size.h + 20;
    };
  },
});
const place = (sells: boolean) => (ui: CanvasUI) => {
  const { view, actions } = sampleContraband(ui, sells);
  return createContrabandWindow(view, actions).paint;
};
const law = (finds: number, waiting?: boolean) => (ui: CanvasUI) => {
  const { view, actions } = sampleLaw(ui, finds, waiting);
  return createLawWindow(view, actions).paint;
};
export const pages: readonly KitPage[] = [
  page("sells", "A place that sells", { w: 460, h: 240 }, place(true)),
  page("buys", "A place that buys", { w: 460, h: 240 }, place(false)),
  page("first", "The first find", { w: 500, h: 372 }, law(1)),
  page("later", "A later find", { w: 500, h: 372 }, law(2)),
  page("wait", "In the interview room", { w: 500, h: 372 }, law(3, true)),
  page("effects", "What it does", { w: 300, h: 130 }, () => {
    const from = performance.now();
    return (ui, r) => {
      drawEffectStatus(ui, r.x, r.y + r.h, [
        {
          effect: "boost",
          name: BOTTLE.name,
          startedAt: from,
          endsAt: from + 90_000,
        },
        {
          effect: "comedown",
          startedAt: from,
          endsAt: from + 240_000,
        },
      ]);
    };
  }),
];
