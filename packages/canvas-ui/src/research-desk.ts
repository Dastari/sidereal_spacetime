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
  type Said = readonly [text: string, color?: string];
  /** One thing on the desk's list: its picture, its name and what is said about it. Returns the places
   * for its buttons, beside the words, or below them where the desk is narrow. */
  type Row = (
    high: number,
    picture: InventoryDefinition,
    name: string,
    said: readonly Said[],
    buttons?: number,
  ) => Rect[];
  function paintPlan(
    ui: CanvasUI,
    view: ResearchView,
    plan: ResearchPlan,
    row: Row,
  ) {
    const list = (said: readonly Said[], buttons = 0) =>
      row(ROW, plan.picture, plan.name, said, buttons)[0]!;
    if (plan.known) {
      list([
        ["You have this plan", palette.green],
        ["Your machines can make it"],
      ]);
      return;
    }
    if (plan.studying) {
      list([
        ["On the desk now", palette.blue],
        ["Collect it above when it is ready"],
      ]);
      return;
    }
    const { spare, needs, takesMs } = plan,
      block = plan.barred ?? (spare ? researchBlock(view, needs) : plan.bring);
    const at = list(
      [
        spare ? [`Takes apart ${spare.text}`, palette.gold] : [plan.bring],
        [
          plan.barred ?? `${needText(needs)}, ${workTime(takesMs)}`,
          plan.barred || (spare && short(needs)) ? palette.gold : undefined,
        ],
      ],
      1,
    );
    drawButton(
      ui,
      `research-plan-${plan.id}`,
      "Study",
      at,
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
    const narrow = r.w < 480;
    const row: Row = (high, picture, name, said, buttons = 0) => {
      const icon = Math.min(high - 16, 64),
        x = r.x + icon + 18,
        beside = narrow ? 0 : buttons * (button + GAP),
        w = r.x + r.w - 14 - beside - x,
        size = high < ROW ? 16 : 17,
        lines = said.flatMap(([text, color]) =>
          clampLines(ui, text, w, 3, 14, "label").lines.map(
            (line) => [line, color] as const,
          ),
        ),
        words = 24 + lines.length * 18,
        body = Math.max(high, words + 24),
        whole = body + (narrow && buttons ? h + 12 : 0),
        at = { x: r.x, y, w: r.w, h: whole };
      drawSurface(ui, at, { kind: "raised" });
      drawInventoryIcon(ui, picture, {
        x: at.x + 8,
        y: at.y + (body - icon) / 2,
        w: icon,
        h: icon,
      });
      const top = at.y + (body - words) / 2;
      drawText(ui, name, x, top, { name: true, size, width: w });
      lines.forEach(([line, color], i) =>
        drawText(ui, line, x, top + 24 + i * 18, {
          size: 14,
          color: color ?? palette.muted,
        }),
      );
      y += whole + GAP;
      const wide = narrow
        ? (r.w - 24 - (buttons - 1) * GAP) / Math.max(1, buttons)
        : button;
      return Array.from({ length: buttons }, (_, i) => ({
        x: narrow
          ? r.x + 12 + i * (wide + GAP)
          : r.x + r.w - 12 - button - (buttons - 1 - i) * (button + GAP),
        y: narrow ? at.y + body : at.y + (whole - h) / 2,
        w: wide,
        h,
      }));
    };
    const { job } = view;
    if (job) {
      const ready = job.leftMs <= 0,
        top = y,
        at = { x: r.x + 82, y: top, w: r.w - 82 - (narrow ? 14 : button + 26) },
        collect = narrow
          ? { x: r.x + 12, y: top + JOB, w: r.w - 24, h }
          : {
              x: r.x + r.w - button - 12,
              y: top + (JOB - h) / 2,
              w: button,
              h,
            },
        whole = JOB + (narrow ? h + 12 : 0);
      drawSurface(ui, { x: r.x, y, w: r.w, h: whole }, { kind: "raised" });
      drawInventoryIcon(ui, job.definition, {
        x: r.x + 8,
        y: top + (JOB - 64) / 2,
        w: 64,
        h: 64,
      });
      y += whole + GAP;
      drawText(ui, job.text, at.x, at.y + 20, {
        size: 17,
        least: 13,
        width: at.w,
      });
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
          : `${workTime(job.leftMs)} left. ${narrow ? "You can go away" : "It goes on while you are away"}`,
        at.x,
        at.y + 70,
        { size: 14, color: palette.muted, width: at.w },
      );
      const block = !view.connected
        ? "Offline"
        : (view.closed ?? (ready ? undefined : "Not ready yet"));
      drawButton(ui, "research-collect", "Collect", collect, actions.collect, {
        variant: "primary",
        pending: view.pending,
        disabled: !!block,
        reason: block,
      });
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
      const list = (said: readonly Said[], buttons = 0) =>
        row(ROW, b.picture, b.name, said, buttons)[0]!;
      if (b.known) {
        const above = b.makes > view.level;
        const at = list(
          [
            ["You have this blueprint", palette.green],
            [
              above
                ? `Pieces come out at level ${b.makes}, too high for you yet`
                : `Pieces come out at level ${b.makes}`,
              above ? palette.gold : undefined,
            ],
          ],
          1,
        );
        const shown = open === b.id;
        drawButton(
          ui,
          `research-open-${b.id}`,
          shown ? "Hide pieces" : "Show pieces",
          at,
          () => {
            open = shown ? undefined : b.id;
            ui.invalidate();
          },
          { description: `${shown ? "Hide" : "Show"} the ${b.name} pieces` },
        );
        if (shown)
          for (const p of b.pieces) {
            const { id } = p.definition,
              places = row(
                PIECE,
                p.definition,
                p.definition.name,
                [
                  [
                    `${needText(p.needs)}, ${workTime(view.make.takesMs)}`,
                    short(p.needs) ? palette.gold : undefined,
                  ],
                ],
                p.order ? 2 : 1,
              ),
              block = researchBlock(view, p.needs);
            if (p.order) {
              drawButton(
                ui,
                `research-stats-${id}`,
                ordering === id ? "Hide stats" : "Pick stats",
                places[0]!,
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
            drawButton(
              ui,
              `research-make-${p.definition.id}`,
              "Make",
              places.at(-1)!,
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
        list([
          ["On the desk now", palette.blue],
          ["Collect it above when it is ready"],
        ]);
        continue;
      }
      const { needs, takesMs } = view.study,
        block = b.spare
          ? researchBlock(view, needs)
          : "Bring a spare piece of this set";
      const at = list(
        [
          b.spare
            ? [`Takes apart ${b.spare.text}`, palette.gold]
            : ["Bring a spare piece of this set"],
          [
            `${needText(needs)}, ${workTime(takesMs)}`,
            b.spare && short(needs) ? palette.gold : undefined,
          ],
        ],
        1,
      );
      drawButton(
        ui,
        `research-study-${b.id}`,
        "Study",
        at,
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
            look: "place",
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
