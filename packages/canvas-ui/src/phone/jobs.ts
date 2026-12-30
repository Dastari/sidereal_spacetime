import { chitsOf, CREDITS } from "@sidereal/content/currencies";
import { drawButton } from "../kit/display/button";
import { drawSurface } from "../kit/display/card";
import { drawMeterBar } from "../kit/charts/meters";
import { drawText, nameText } from "../kit/display/text";
import { drawMoney } from "../money";
import type { drawShopJobs, ShopJob } from "../shop-jobs";
import type { CanvasUI } from "../toolkit";
import { palette } from "../toolkit";
import type { Rect } from "../layout";

export function jobCards(
  ui: CanvasUI,
  r: Rect,
  jobs: readonly ShopJob[],
  p: Parameters<typeof drawShopJobs>[3],
): number {
  let y = r.y;
  const x = r.x + 12,
    w = r.w - 24;
  for (const job of jobs) {
    const active = job.state === "active",
      done = job.state === "done",
      sure = active && p.asking === job.id;
    const blocked = active
      ? undefined
      : (p.block ??
        (job.state === "waiting"
          ? "Ready in " + job.waitMin + " min"
          : undefined));
    // Each of them a line of its own: run together they read as one sentence.
    const said = [
      job.text,
      job.rule,
      active
        ? "Point " +
          (job.pointsDone + 1) +
          " of " +
          job.points +
          " is next. Fly your ship and follow the marker."
        : done
          ? "All points done."
          : undefined,
      sure ? "The wait for the next one stays." : undefined,
      blocked,
    ].filter((text) => text !== undefined);
    let below = 0;
    const lines = said.flatMap((text, i) => {
      if (i) below += 8;
      return ui.wrap(text, w, 16, "body").map((line) => ({
        line,
        color:
          sure && i === 3
            ? palette.gold
            : i === 1
              ? palette.muted
              : i === 2 && done
                ? palette.green
                : palette.text,
        y: (below += 22) - 22,
      }));
    });
    const h = 152 + below;
    drawSurface(
      ui,
      { x: r.x, y, w: r.w, h },
      { kind: "raised", active: active || done },
    );
    drawText(ui, nameText(job.name), x, y + 10, { size: 18, width: w });
    const credits = drawMoney(ui, CREDITS, job.credits, x, y + 36, {
      size: 16,
    });
    if (job.chits)
      drawMoney(ui, chitsOf(job.faction), job.chits, x + credits + 18, y + 36, {
        size: 16,
      });
    if (active || done)
      drawMeterBar(
        ui,
        { x, y: y + 62, w, h: 6 },
        job.pointsDone / Math.max(1, job.points),
        done ? palette.green : palette.gold,
        { segments: job.points },
      );
    for (const { line, color, y: at } of lines)
      drawText(ui, line, x, y + 82 + at, {
        size: 16,
        width: w,
        face: "body",
        color,
      });
    const label = active
      ? sure
        ? "Yes, give it up"
        : "Give it up"
      : done
        ? "Get paid"
        : job.kind === "escort"
          ? "Take the escort"
          : "Take the patrol";
    drawButton(
      ui,
      "shop-job-" + (active ? "drop-" : "") + job.id,
      label,
      { x, y: y + h - 60, w, h: 48 },
      () => {
        if (active) {
          if (sure) p.actions.drop(job.id);
          else p.ask(job.id);
        } else if (done) p.actions.claim(job.id);
        else p.actions.take(job.id);
      },
      {
        disabled: !!blocked,
        pending: p.pending,
        variant: active ? (sure ? "danger" : "secondary") : "primary",
        fontSize: 16,
      },
    );
    y += h + 12;
  }
  return Math.max(0, y - r.y - 12);
}
