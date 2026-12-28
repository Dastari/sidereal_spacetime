import {
  chitsOf,
  moneyNote,
  type ChitFaction,
  CREDITS,
} from "@sidereal/content/currencies";
import type { StationJob } from "@sidereal/content/station-jobs";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { drawIcon } from "./kit/display/icon";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { drawMoney } from "./money";
import { type CanvasUI, palette } from "./toolkit";

/** One kind of job at a counter, as the player has it now. */
export interface ShopJob {
  readonly id: string;
  readonly faction: ChitFaction;
  readonly name: string;
  readonly text: string;
  readonly kind: StationJob["kind"];
  /** What to do, in a few words. */
  readonly step: string;
  /** What counts, in one line. */
  readonly rule: string;
  readonly credits: number;
  readonly chits: number;
  readonly state: "free" | "waiting" | "active" | "done";
  readonly points: number;
  readonly pointsDone: number;
  /** Minutes until the next one can be taken. */
  readonly waitMin: number;
}
export interface ShopJobActions {
  take(id: string): void;
  claim(id: string): void;
  drop(id: string): void;
}

const CARD = 224;
type Jobs = {
  readonly block?: string;
  readonly pending: boolean;
  /** The job whose "give up" was pressed once. */
  readonly asking: string;
  ask(id: string): void;
  readonly actions: ShopJobActions;
};
/** The jobs of a counter: what to do, what it pays, and the next step as a button. Under them what
 * Chits are, if they pay any. Returns the height used. */
export function drawShopJobs(
  ui: CanvasUI,
  r: Rect,
  jobs: readonly ShopJob[],
  p: Jobs,
) {
  const h = (ui.phone?.jobCards ?? jobCards)(ui, r, jobs, p),
    note = jobs.flatMap((j) =>
      j.chits ? [moneyNote(chitsOf(j.faction))!] : [],
    )[0];
  if (!note) return h;
  const size = ui.phone ? 16 : 14;
  let y = r.y + h + 10;
  for (const line of ui.wrap(note, r.w - 32, size, "body")) {
    drawText(ui, line, r.x + 16, y, {
      ...{ size, face: "body", color: palette.muted },
    });
    y += size + 5;
  }
  return y - r.y;
}
function jobCards(ui: CanvasUI, r: Rect, jobs: readonly ShopJob[], p: Jobs) {
  const h = controlHeight(ui, "lg");
  jobs.forEach((job, i) => {
    const card = { x: r.x, y: r.y + i * (CARD + 10), w: r.w, h: CARD };
    const open = job.state === "active" || job.state === "done";
    drawSurface(ui, card, { kind: "raised", active: open });
    const x = card.x + 16,
      w = card.w - 32;
    drawText(ui, job.name, x, card.y + 14, { name: true, size: 19, width: w });
    const text = clampLines(ui, job.text, w, 2, 15).lines;
    text.forEach((line, n) =>
      drawText(ui, line, x, card.y + 42 + n * 19, {
        size: 15,
        face: "body",
        color: palette.muted,
        width: w,
      }),
    );
    drawText(ui, job.rule, x, card.y + 46 + text.length * 19, {
      size: 14,
      color: palette.muted,
      width: w,
    });
    const pays = drawText(ui, "Pays", x, card.y + 111, {
      size: 15,
      color: palette.muted,
    });
    const credits = drawMoney(
      ui,
      CREDITS,
      job.credits,
      x + pays + 12,
      card.y + 110,
      { size: 16 },
    );
    if (job.chits)
      drawMoney(
        ui,
        chitsOf(job.faction),
        job.chits,
        x + pays + credits + 32,
        card.y + 110,
        { size: 16 },
      );
    // One mark for each point: ticked, next, or still to come.
    if (open)
      for (let n = 0; n < job.points; n++) {
        const done = n < job.pointsDone;
        drawIcon(
          ui,
          { x: x + n * 26, y: card.y + 138, w: 18, h: 18 },
          done ? "check" : "waypoint",
          {
            color: done
              ? palette.green
              : n === job.pointsDone
                ? palette.gold
                : palette.muted,
          },
        );
      }
    const status =
      job.state === "active"
        ? `Point ${job.pointsDone + 1} of ${job.points} is next. Fly your ship and follow the marker.`
        : job.state === "done"
          ? "All points done."
          : job.state === "waiting"
            ? `You can take the next one in ${job.waitMin} min.`
            : "You can take it now.";
    const offset = open ? job.points * 26 + 8 : 0;
    drawText(ui, status, x + offset, card.y + 140, {
      size: 15,
      color:
        job.state === "waiting"
          ? palette.muted
          : job.state === "active"
            ? palette.text
            : palette.green,
      width: w - offset,
    });
    const at = { x, y: card.y + CARD - h - 12, w: Math.min(260, w), h };
    if (job.state === "active") {
      const sure = p.asking === job.id;
      drawButton(
        ui,
        `shop-job-drop-${job.id}`,
        sure ? "Yes, give it up" : "Give it up",
        at,
        () => (sure ? p.actions.drop(job.id) : p.ask(job.id)),
        {
          variant: sure ? "danger" : "secondary",
          pending: p.pending,
          description: "Give up this job. The wait for the next one stays.",
        },
      );
      if (sure)
        drawText(
          ui,
          "The wait for the next one stays.",
          at.x + at.w + 14,
          at.y + (h - 14) / 2,
          { size: 14, color: palette.muted, width: w - at.w - 14 },
        );
      return;
    }
    const block =
      p.block ??
      (job.state === "waiting" ? `Ready in ${job.waitMin} min` : undefined);
    drawButton(
      ui,
      `shop-job-${job.id}`,
      block ??
        (job.state === "done"
          ? "Get paid"
          : job.kind === "escort"
            ? "Take the escort"
            : "Take the patrol"),
      at,
      () =>
        job.state === "done" ? p.actions.claim(job.id) : p.actions.take(job.id),
      {
        variant: "primary",
        pending: p.pending,
        disabled: !!block,
      },
    );
  });
  return Math.max(0, jobs.length * (CARD + 10) - 10);
}
