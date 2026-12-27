import type { InventoryDefinition } from "@sidereal/content/inventory";
import { ITEM_STATS } from "@sidereal/content/item-rolls";
import { orderedStats } from "@sidereal/content/research";
import { drawInventoryIcon } from "./inventory";
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { drawSegmented } from "./kit/choices/toggles";
import { clampLines, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawShopFront, iconPainter, type ShopFront } from "./shop-parts";
import { type CanvasUI, palette } from "./toolkit";
import { createWindowManager } from "./window-manager";

export interface ResearchNeed {
  readonly name: string;
  readonly units: number;
  /** What the player has on them. */
  readonly have: number;
}
export interface ResearchView extends Omit<ShopFront, "balance"> {
  /** Why this character cannot work here at all: "Needs level 10". */
  readonly barred?: string;
  /** What the desk does for them now. It waits here when it is ready. */
  readonly job?: {
    readonly text: string;
    readonly definition: InventoryDefinition;
    /** 0 to 1. */
    readonly done: number;
    readonly leftMs: number;
  };
  readonly study: {
    readonly needs: readonly ResearchNeed[];
    readonly takesMs: number;
  };
  readonly make: { readonly takesMs: number };
  readonly level: number;
  readonly blueprints: readonly {
    readonly id: string;
    readonly name: string;
    readonly picture: InventoryDefinition;
    readonly known: boolean;
    /** The desk studies it now. */
    readonly studying?: boolean;
    /** Level of the pieces this character makes. */
    readonly makes: number;
    /** The piece that a study takes apart, "Ridgeline Boots, level 8". */
    readonly spare?: { readonly itemId: string; readonly text: string };
    readonly pieces: readonly {
      readonly definition: InventoryDefinition;
      readonly needs: readonly ResearchNeed[];
      /** Custom Order: somebody who learned it names `count` of these stats, for its own bill. */
      readonly order?: {
        readonly stats: readonly {
          readonly id: string;
          readonly name: string;
        }[];
        readonly count: number;
        readonly needs: readonly ResearchNeed[];
      };
    }[];
  }[];
  /** Plans for ship parts of a better technology, one row for each family. None of them: only sets. */
  readonly plans?: readonly ResearchPlan[];
}
export interface ResearchPlan {
  readonly stationPattern?: boolean;
  readonly id: string;
  /** "Fusion reactor, technology 2" */
  readonly name: string;
  readonly picture: InventoryDefinition;
  readonly known: boolean;
  readonly studying?: boolean;
  /** Why this character cannot learn it yet: "Needs level 20". */
  readonly barred?: string;
  readonly needs: readonly ResearchNeed[];
  readonly takesMs: number;
  /** The part that is taken apart, "Fusion reactor SM in Cargo crate". */
  readonly spare?: { readonly partId: string; readonly text: string };
  /** What to bring when there is none. */
  readonly bring: string;
}
export interface ResearchActions {
  studyPlan?(planId: string, partId: string): void;
  study(itemId: string): void;
  make(definitionId: string): void;
  /** With these stats, most wanted first. */
  order?(definitionId: string, stats: readonly string[]): void;
  collect(): void;
  close(): void;
}

/** The stats that somebody can ask for in this piece. */
export const orderChoices = (definitionId: string) =>
  orderedStats(definitionId).map((id) => {
    const { label } = ITEM_STATS[id];
    return { id, name: label[0]!.toUpperCase() + label.slice(1) };
  });

const FRONT = 48,
  JOB = 92,
  ROW = 92,
  PIECE = 66,
  GAP = 8;
/** "1 h 40 min", "9 min", "40 s". */
export function workTime(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000)),
    min = Math.ceil(s / 60);
  if (s < 60) return `${s} s`;
  if (min < 60) return `${min} min`;
  return min % 60
    ? `${Math.floor(min / 60)} h ${min % 60} min`
    : `${min / 60} h`;
}
const short = (needs: readonly ResearchNeed[]) =>
  needs.find((n) => n.have < n.units);
const needText = (needs: readonly ResearchNeed[]) =>
  needs.map((n) => `${n.units} ${n.name}`).join(", ");

/** Why this cannot be started now, or undefined. */
export function researchBlock(
  view: ResearchView,
  needs: readonly ResearchNeed[],
) {
  if (!view.connected) return "Offline";
  if (view.closed) return view.closed;
  if (view.barred) return view.barred;
  if (view.job) return "The desk is busy";
  const missing = short(needs);
  return (
    missing && `${missing.units - missing.have} more ${missing.name} needed`
  );
}

/** One desk: study a set from a spare piece, then make its pieces. */
export function createResearchDesk(
  read: () => ResearchView,
  actions: ResearchActions,
) {
  let owner: CanvasUI | undefined;
  let manager: ReturnType<typeof createWindowManager>;
  /** What is listed: the sets of armour, or the ship parts. */
  let page: "sets" | "parts" = "sets";
  /** The blueprint whose pieces are listed. */
  let open: string | undefined;
  /** The piece whose stats are chosen now, and what was chosen for each, most wanted first. */
  let ordering: string | undefined;
  const chosen = new Map<string, readonly string[]>();

  const line = (
    ui: CanvasUI,
    r: Rect,
    text: string,
    color: string = palette.muted,
  ) => {
    const { lines } = clampLines(ui, text, r.w, 3, 14);
    lines.forEach((t, i) =>
      drawText(ui, t, r.x, r.y + i * 18, { size: 14, color }),
    );
    return lines.length * 18;
  };
  type Piece = ResearchView["blueprints"][number]["pieces"][number];
  /** The stats of a custom piece. Returns how high it was. */
  function paintOrder(
    ui: CanvasUI,
    at: { x: number; y: number; w: number },
    view: ResearchView,
    { definition: { id, name } }: Piece,
    order: NonNullable<Piece["order"]>,
  ) {
    const h = controlHeight(ui, "md"),
      picks = chosen.get(id) ?? [],
      left = order.count - picks.length,
      rows = Math.ceil(order.stats.length / 3),
      high = 44 + rows * (h + 6) + h + 16,
      w = (at.w - 24 - 2 * 6) / 3;
    drawSurface(ui, { ...at, h: high }, { kind: "inset" });
    drawText(
      ui,
      "Most wanted first. The better the piece turns out, the more of them it gets",
      at.x + 12,
      at.y + 14,
      { size: 14, color: palette.muted, width: at.w - 24 },
    );
    order.stats.forEach((stat, i) => {
      const n = picks.indexOf(stat.id),
        full = n < 0 && !left;
      drawButton(
        ui,
        `research-stat-${stat.id}`,
        n < 0 ? stat.name : `${n + 1}. ${stat.name}`,
        {
          x: at.x + 12 + (i % 3) * (w + 6),
          y: at.y + 36 + Math.floor(i / 3) * (h + 6),
          w,
          h,
        },
        () => {
          chosen.set(
            id,
            n < 0 ? [...picks, stat.id] : picks.filter((s) => s !== stat.id),
          );
          ui.invalidate();
        },
        {
          selected: n >= 0,
          disabled: full,
          reason: full ? "Take another one out first" : undefined,
        },
      );
    });
    const y = at.y + high - h - 10,
      block =
        researchBlock(view, order.needs) ??
        (left ? `Choose ${left} more` : undefined);
    drawText(
      ui,
      `${needText(order.needs)}, ${workTime(view.make.takesMs)}`,
      at.x + 12,
      y + h / 2 - 8,
      {
        size: 14,
        color: short(order.needs) ? palette.gold : palette.muted,
        width: at.w - 24 - 132,
      },
    );
    drawButton(
      ui,
      `research-order-${id}`,
      "Make this",
      { x: at.x + at.w - 116 - 12, y, w: 116, h },
      () => {
        ordering = undefined;
        actions.order?.(id, picks);
      },
      {
        variant: "primary",
        pending: view.pending,
        disabled: !!block,
        reason: block,
        description: `Make ${name} with these stats`,
      },
    );
    return high;
  }
  type Row = (
    high: number,
    picture: InventoryDefinition,
  ) => { x: number; y: number; w: number; button: Rect };
  function paintPlan(
    ui: CanvasUI,
    view: ResearchView,
    plan: ResearchPlan,
    row: Row,
  ) {
    const at = row(ROW, plan.picture),
      text = (t: string, dy: number, color: string = palette.muted) =>
        drawText(ui, t, at.x, at.y + dy, { size: 14, color, width: at.w });
    drawText(ui, plan.name, at.x, at.y + 18, {
      name: true,
      size: 17,
      width: at.w,
    });
    if (plan.known) {
      text("You have this plan", 42, palette.green);
      text("Your machines can make it", 64);
      return;
    }
    if (plan.studying) {
      text("On the desk now", 42, palette.blue);
      text("Collect it above when it is ready", 64);
      return;
    }
    const { spare, needs, takesMs } = plan,
      block = plan.barred ?? (spare ? researchBlock(view, needs) : plan.bring);
    text(
      spare ? `Takes apart ${spare.text}` : plan.bring,
      42,
      spare ? palette.gold : palette.muted,
    );
    text(
      plan.barred ?? `${needText(needs)}, ${workTime(takesMs)}`,
      64,
      plan.barred || (spare && short(needs)) ? palette.gold : palette.muted,
    );
    drawButton(
      ui,
      `research-plan-${plan.id}`,
      "Study",
      at.button,
      () => spare && actions.studyPlan?.(plan.id, spare.partId),
      {
        variant: "primary",
        pending: view.pending,
        disabled: !!block,
        reason: block,
        description: plan.stationPattern
          ? `Learn the ${plan.name}`
          : `Learn to make ${plan.name}`,
        confirmation: spare && {
          title: `Take ${spare.text} apart?`,
          message: plan.stationPattern
            ? `This uses up the sample. Collect the pattern in ${workTime(takesMs)} to use it in the station builder.`
            : `It is gone for good. In ${workTime(takesMs)} your machines can make ${plan.name} in every size.`,
          accept: "Take it apart",
        },
      },
    );
  }
  /** Draws from the top of `r` down. Returns how high it was. */
  function paint(ui: CanvasUI, r: Rect) {
    const view = read(),
      h = controlHeight(ui, "md"),
      button = 116;
    drawShopFront(ui, { x: r.x, y: r.y, w: r.w, h: FRONT }, view, "research");
    let y = r.y + FRONT + 12;
    const row = (high: number, picture: InventoryDefinition) => {
      const at = { x: r.x, y, w: r.w, h: high };
      drawSurface(ui, at, { kind: "raised" });
      const icon = Math.min(high - 16, 64);
      drawInventoryIcon(ui, picture, {
        x: at.x + 8,
        y: at.y + (high - icon) / 2,
        w: icon,
        h: icon,
      });
      y += high + GAP;
      return {
        x: at.x + icon + 18,
        w: r.w - icon - 18 - button - 22,
        y: at.y,
        button: {
          x: at.x + r.w - button - 12,
          y: at.y + (high - h) / 2,
          w: button,
          h,
        },
      };
    };
    const { job } = view;
    if (job) {
      const at = row(JOB, job.definition),
        ready = job.leftMs <= 0;
      drawText(ui, job.text, at.x, at.y + 20, { size: 17, width: at.w });
      drawMeterBar(
        ui,
        { x: at.x, y: at.y + 38, w: at.w, h: 12 },
        ready ? 1 : job.done,
        ready ? palette.green : palette.blue,
      );
      drawText(
        ui,
        ready
          ? "Ready. It waits here for you"
          : `${workTime(job.leftMs)} left. It goes on while you are away`,
        at.x,
        at.y + 70,
        { size: 14, color: palette.muted, width: at.w },
      );
      const block = !view.connected
        ? "Offline"
        : (view.closed ?? (ready ? undefined : "Not ready yet"));
      drawButton(
        ui,
        "research-collect",
        "Collect",
        at.button,
        actions.collect,
        {
          variant: "primary",
          pending: view.pending,
          disabled: !!block,
          reason: block,
        },
      );
    }
    const { plans = [] } = view;
    if (plans.length) {
      drawSegmented(
        ui,
        "research-page",
        { x: r.x, y, w: r.w, h },
        {
          label: "What to study",
          options: [
            { value: "sets", label: "Armour" },
            { value: "parts", label: "Parts and patterns" },
          ],
          value: page,
          change: (value) => {
            page = value;
            ui.invalidate();
          },
        },
      );
      y += h + GAP;
    }
    if (view.notice || view.closed || view.barred)
      y +=
        line(
          ui,
          { x: r.x + 2, y: y + 6, w: r.w - 4, h: 0 },
          view.notice?.text ?? view.closed ?? view.barred!,
          view.notice?.tone === "success"
            ? palette.green
            : view.notice
              ? palette.red
              : palette.gold,
        ) + GAP;
    if (plans.length && page === "parts") {
      y +=
        line(
          ui,
          { x: r.x + 2, y: y + 6, w: r.w - 4, h: 0 },
          "Study a spare part to learn a station pattern or a plan for better ship parts.",
        ) + GAP;
      for (const plan of plans) paintPlan(ui, view, plan, row);
      return y - r.y;
    }
    if (!job && !view.blueprints.some((b) => b.known))
      y +=
        line(
          ui,
          { x: r.x + 2, y: y + 6, w: r.w - 4, h: 0 },
          "Take one spare piece of a set apart here, and you can make the whole set from then on." +
            (view.blueprints.some((b) => b.spare)
              ? ""
              : " Crates in asteroid fields and wrecks of warships have such pieces."),
        ) + GAP;
    for (const b of view.blueprints) {
      const at = row(ROW, b.picture),
        text = (t: string, dy: number, color: string = palette.muted) =>
          drawText(ui, t, at.x, at.y + dy, { size: 14, color, width: at.w });
      drawText(ui, b.name, at.x, at.y + 18, {
        name: true,
        size: 17,
        width: at.w,
      });
      if (b.known) {
        text("You have this blueprint", 42, palette.green);
        const above = b.makes > view.level;
        text(
          above
            ? `Pieces come out at level ${b.makes}, too high for you yet`
            : `Pieces come out at level ${b.makes}`,
          64,
          above ? palette.gold : palette.muted,
        );
        const shown = open === b.id;
        drawButton(
          ui,
          `research-open-${b.id}`,
          shown ? "Hide pieces" : "Show pieces",
          at.button,
          () => {
            open = shown ? undefined : b.id;
            ui.invalidate();
          },
          { description: `${shown ? "Hide" : "Show"} the ${b.name} pieces` },
        );
        if (shown)
          for (const p of b.pieces) {
            const { id } = p.definition,
              // Beside two buttons the material needs more than one line.
              bill = clampLines(
                ui,
                `${needText(p.needs)}, ${workTime(view.make.takesMs)}`,
                r.w - 64 - 40 - button - (p.order ? button + GAP : 0),
                3,
                14,
              ).lines,
              piece = row(PIECE + (bill.length - 1) * 18, p.definition),
              block = researchBlock(view, p.needs);
            if (p.order) {
              const at = { ...piece.button, x: piece.button.x - button - GAP };
              piece.w -= button + GAP;
              drawButton(
                ui,
                `research-stats-${id}`,
                ordering === id ? "Hide stats" : "Pick stats",
                at,
                () => {
                  ordering = ordering === id ? undefined : id;
                  ui.invalidate();
                },
                {
                  selected: ordering === id,
                  description: `Choose the stats of ${p.definition.name}, for twice the material`,
                },
              );
              if (ordering === id)
                y +=
                  paintOrder(
                    ui,
                    { x: r.x + 12, y, w: r.w - 12 },
                    view,
                    p,
                    p.order,
                  ) + GAP;
            }
            drawText(ui, p.definition.name, piece.x, piece.y + 20, {
              name: true,
              size: 16,
              width: piece.w,
            });
            bill.forEach((text, i) =>
              drawText(ui, text, piece.x, piece.y + 44 + i * 18, {
                size: 14,
                color: short(p.needs) ? palette.gold : palette.muted,
                width: piece.w,
              }),
            );
            drawButton(
              ui,
              `research-make-${p.definition.id}`,
              "Make",
              piece.button,
              () => actions.make(p.definition.id),
              {
                variant: "primary",
                pending: view.pending,
                disabled: !!block,
                reason: block,
                description: `Make ${p.definition.name}`,
              },
            );
          }
        continue;
      }
      if (b.studying) {
        text("On the desk now", 42, palette.blue);
        text("Collect it above when it is ready", 64);
        continue;
      }
      const { needs, takesMs } = view.study,
        block = b.spare
          ? researchBlock(view, needs)
          : "Bring a spare piece of this set";
      text(
        b.spare
          ? `Takes apart ${b.spare.text}`
          : "Bring a spare piece of this set",
        42,
        b.spare ? palette.gold : palette.muted,
      );
      text(
        `${needText(needs)}, ${workTime(takesMs)}`,
        64,
        b.spare && short(needs) ? palette.gold : palette.muted,
      );
      drawButton(
        ui,
        `research-study-${b.id}`,
        "Study",
        at.button,
        () => b.spare && actions.study(b.spare.itemId),
        {
          variant: "primary",
          pending: view.pending,
          disabled: !!block,
          reason: block,
          description: b.spare
            ? `Take ${b.spare.text} apart to learn the ${b.name} set`
            : `Study the ${b.name} set`,
          confirmation: b.spare && {
            title: `Take ${b.spare.text} apart?`,
            message: `It is gone for good. In ${workTime(takesMs)} you know how to make every piece of the ${b.name} set.`,
            accept: "Take it apart",
          },
        },
      );
    }
    return y - r.y;
  }
  return {
    close: () => {
      if (!read().pending) actions.close();
      return true;
    },
    scroll: (delta: number, x?: number, y?: number) =>
      manager?.scroll(delta, x, y) ?? false,
    dispose: () => {},
    /** The contents without a window around them, for the gallery. */
    paint,
    draw(ui: CanvasUI) {
      if (owner !== ui) {
        owner = ui;
        manager = createWindowManager(ui);
      }
      const view = read(),
        w = Math.min(560, ui.width - 16),
        h = Math.min(680, ui.height - 76),
        rect = { x: (ui.width - w) / 2, y: 64, w, h };
      if (!manager.isOpen("research")) manager.open("research", rect);
      manager.draw(
        [
          {
            id: "research",
            title: view.name,
            icon: iconPainter(view.icon),
            rect,
            minimumWidth: 320,
            minimumHeight: 260,
            minimizable: false,
            maximizable: false,
            closeDisabled: view.pending,
            onClose: () => {
              if (!read().pending) actions.close();
            },
            draw: ({ content }) => paint(ui, content),
          },
        ],
        { touch: ui.pointerType === "touch" || ui.width < 540 },
      );
    },
  };
}
