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
import { drawText } from "./kit/display/text";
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
  let y = r.y;
  jobs.forEach((job) => {
    const open = job.state === "active" || job.state === "done";
    const sure = job.state === "active" && p.asking === job.id;
    const x = r.x + 16,
      w = r.w - 32;
    const wide = w >= 620;
    const actionW = wide ? 210 : w;
    const copyW = wide ? w - actionW - 28 : w;
    const status =
      job.state === "active"
        ? `Point ${job.pointsDone + 1} of ${job.points} is next. Fly your ship and follow the marker.`
        : job.state === "done"
          ? "All points done."
          : job.state === "waiting"
            ? `You can take the next one in ${job.waitMin} min.`
            : "You can take it now.";
    const text = ui.wrap(job.text, copyW, 15, "body");
    const rule = ui.wrap(job.rule, copyW, 14, "body");
    const marks = open ? job.points * 25 + 8 : 0;
    const alongside = copyW - marks >= 300;
    const next = ui.wrap(status, copyW - (alongside ? marks : 0), 15, "label");
    const warning = sure
      ? ui.wrap("The wait for the next one stays.", copyW, 15, "label")
      : [];
    const intro = y + (wide ? 46 : 72);
    const ruleY = intro + text.length * 20 + 4;
    const progress = ruleY + rule.length * 19 + 14;
    const statusY = progress + (marks && !alongside ? 25 : 0);
    const warningY = statusY + next.length * 20;
    const end = warningY + warning.length * 20 + 14;
    const bottom = wide ? Math.max(end, y + h + 70) : end + h + 14;
    drawSurface(
      ui,
      { x: r.x, y, w: r.w, h: bottom - y },
      { kind: "raised", active: open },
    );
    drawText(ui, job.name, x, y + 14, { name: true, size: 19, width: copyW });
    const payX = wide ? x + w - actionW : x;
    const payY = y + (wide ? 16 : 42);
    const credits = drawMoney(ui, CREDITS, job.credits, payX, payY, {
      size: 17,
    });
    if (job.chits)
      drawMoney(
        ui,
        chitsOf(job.faction),
        job.chits,
        payX + credits + 16,
        payY,
        { size: 17 },
      );
    text.forEach((line, n) =>
      drawText(ui, line, x, intro + n * 20, {
        size: 15,
        face: "body",
        width: copyW,
      }),
    );
    rule.forEach((line, n) =>
      drawText(ui, line, x, ruleY + n * 19, {
        size: 14,
        face: "body",
        color: palette.muted,
        width: copyW,
      }),
    );
    if (open)
      for (let n = 0; n < job.points; n++) {
        const done = n < job.pointsDone;
        drawIcon(
          ui,
          { x: x + n * 25, y: progress - 1, w: 18, h: 18 },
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
    next.forEach((line, n) =>
      drawText(ui, line, x + (alongside ? marks : 0), statusY + n * 20, {
        size: 15,
        color:
          job.state === "waiting"
            ? palette.muted
            : job.state === "active"
              ? palette.text
              : palette.green,
      }),
    );
    warning.forEach((line, n) =>
      drawText(ui, line, x, warningY + n * 20, {
        size: 15,
        color: palette.gold,
      }),
    );
    const at = { x: payX, y: bottom - h - 14, w: actionW, h };
    y = bottom + 12;
    if (job.state === "active") {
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
  return Math.max(0, y - r.y - 12);
}
