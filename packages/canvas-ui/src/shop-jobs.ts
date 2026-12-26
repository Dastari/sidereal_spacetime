import {
  chitsOf,
  type ChitFaction,
  CREDITS,
} from "@sidereal/content/currencies";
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

export interface ShopJobsState {
  readonly block?: string;
  readonly pending: boolean;
  /** The job whose "give up" was pressed once. */
  readonly asking: string;
  ask(id: string): void;
  readonly actions: ShopJobActions;
}

const CARD = 224;
/** The jobs of a counter: what to do, what it pays, and the next step as a button. Returns the
 * height used. */
export function drawShopJobs(
  ui: CanvasUI,
  r: Rect,
  jobs: readonly ShopJob[],
  p: ShopJobsState,
  /** Height that can be seen at once. */
  room = r.h,
) {
  // On a screen in the world the cards stand side by side, as large as fits.
  const columns = ui.screen
    ? Math.max(1, Math.min(jobs.length, Math.floor((r.w + 14) / 420)))
    : 1;
  const w = (r.w - 14 * (columns - 1)) / columns,
    rows = Math.ceil(jobs.length / columns);
  const k = ui.screen
    ? Math.max(
        1,
        Math.min(1.5, w / 440, (room - 10 * (rows - 1)) / rows / CARD),
      )
    : 1;
  jobs.forEach((job, i) => {
    const card = {
      x: r.x + (i % columns) * (w + 14),
      y: r.y + Math.floor(i / columns) * (CARD * k + 10),
      w: ui.screen ? Math.min(w, 760) : w,
      h: CARD * k,
    };
    drawJob(ui, card, job, p, k);
  });
  return Math.max(0, rows * (CARD * k + 10) - 10);
}

function drawJob(
  ui: CanvasUI,
  card: Rect,
  job: ShopJob,
  p: ShopJobsState,
  k: number,
) {
  const h = controlHeight(ui, "lg") * Math.min(k, 1.25);
  const open = job.state === "active" || job.state === "done";
  drawSurface(ui, card, { kind: "raised", active: open });
  const x = card.x + 16 * k,
    w = card.w - 32 * k;
  drawText(ui, job.name, x, card.y + 14 * k, {
    name: true,
    size: 19 * k,
    width: w,
  });
  const text = clampLines(ui, job.text, w, 2, 15 * k).lines;
  text.forEach((line, n) =>
    drawText(ui, line, x, card.y + (42 + n * 19) * k, {
      size: 15 * k,
      face: "body",
      color: palette.muted,
      width: w,
    }),
  );
  drawText(ui, job.rule, x, card.y + (46 + text.length * 19) * k, {
    size: 14 * k,
    color: palette.muted,
    width: w,
  });
  const pays = drawText(ui, "Pays", x, card.y + 111 * k, {
    size: 15 * k,
    color: palette.muted,
  });
  const credits = drawMoney(
    ui,
    CREDITS,
    job.credits,
    x + pays + 12 * k,
    card.y + 110 * k,
    { size: 16 * k },
  );
  drawMoney(
    ui,
    chitsOf(job.faction),
    job.chits,
    x + pays + credits + 32 * k,
    card.y + 110 * k,
    { size: 16 * k },
  );
  // One mark for each point: ticked, next, or still to come.
  if (open)
    for (let n = 0; n < job.points; n++) {
      const done = n < job.pointsDone;
      drawIcon(
        ui,
        { x: x + n * 26 * k, y: card.y + 138 * k, w: 18 * k, h: 18 * k },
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
  const offset = open ? (job.points * 26 + 8) * k : 0;
  const said = clampLines(ui, status, w - offset, 2, 14 * k).lines,
    one = said.length < 2;
  said.forEach((line, n) =>
    drawText(ui, line, x + offset, card.y + (one ? 140 : 134 + n * 16) * k, {
      size: (one ? 15 : 14) * k,
      color:
        job.state === "waiting"
          ? palette.muted
          : job.state === "active"
            ? palette.text
            : palette.green,
      width: w - offset,
    }),
  );
  const at = { x, y: card.y + card.h - h - 12 * k, w: Math.min(260 * k, w), h };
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
        at.y + (h - 14 * k) / 2,
        { size: 14 * k, color: palette.muted, width: w - at.w - 14 },
      );
    return;
  }
  const block =
    p.block ??
    (job.state === "waiting" ? `Ready in ${job.waitMin} min` : undefined);
  drawButton(
    ui,
    `shop-job-${job.id}`,
    block ?? (job.state === "done" ? "Get paid" : "Take the patrol"),
    at,
    () =>
      job.state === "done" ? p.actions.claim(job.id) : p.actions.take(job.id),
    {
      variant: "primary",
      pending: p.pending,
      disabled: !!block,
    },
  );
}
