import type { HullPlanStatus } from "@sidereal/sim/hull-plans";
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton } from "./kit/display/button";
import { drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";

const num = (n: number) => Math.max(0, Math.floor(n)).toLocaleString("en-US");
const tonnes = (kg: number) => {
  const t = kg / 1000;
  return Number.isInteger(t) ? `${t} t` : `${t.toFixed(1)} t`;
};

/** Renders the character's owned hull plans and next-plan requirements inside the Ship Hall counter (#987). */
export function drawShopHullPlans(
  ui: CanvasUI,
  r: Rect,
  plans: HullPlanStatus,
  opts: {
    readonly block?: string;
    readonly pending: boolean;
    readonly claim?: () => void;
  },
): number {
  let y = r.y;
  const pad = 14;
  const innerW = Math.max(120, r.w - pad * 2);

  // 1. Owned hull plans card
  const ownedH = 44 + plans.owned.length * 26 + 10;
  drawSurface(ui, { x: r.x, y, w: r.w, h: ownedH }, { kind: "raised" });
  drawText(ui, "Owned hull plans", r.x + pad, y + 12, {
    size: 16,
    face: "title",
    width: innerW,
  });
  let oy = y + 40;
  for (const p of plans.owned) {
    drawText(ui, `Plan ${p.id} — ${p.label}`, r.x + pad, oy, {
      size: 14,
      color: palette.text,
      width: innerW * 0.56,
    });
    drawText(
      ui,
      `${p.maxLengthM} × ${p.maxWidthM} m · ${p.maxMount} mounts`,
      r.x + r.w - pad,
      oy,
      {
        size: 13,
        align: "right",
        color: palette.muted,
      },
    );
    oy += 26;
  }
  y += ownedH + 12;

  // 2. Next plan / tester gate card
  if (plans.gatedAboveS) {
    const noteLines = clampLines(
      ui,
      "Plans above S are in testing. Any larger ship you already own stays yours and can be changed within its size.",
      innerW,
      3,
      13,
    ).lines;
    const h = 48 + noteLines.length * 18 + 10;
    drawSurface(ui, { x: r.x, y, w: r.w, h }, { kind: "raised" });
    drawText(ui, "Larger hull plans (M, L, XL)", r.x + pad, y + 12, {
      size: 16,
      face: "title",
      width: innerW,
    });
    noteLines.forEach((line, i) =>
      drawText(ui, line, r.x + pad, y + 40 + i * 18, {
        size: 13,
        color: palette.muted,
        width: innerW,
      }),
    );
    return y + h - r.y;
  }

  const next = plans.next;
  if (!next) {
    const h = 64;
    drawSurface(ui, { x: r.x, y, w: r.w, h }, { kind: "raised" });
    drawText(ui, "All hull plans owned", r.x + pad, y + 12, {
      size: 16,
      face: "title",
      color: palette.green,
      width: innerW,
    });
    drawText(
      ui,
      "You hold every hull plan licence from XS through XL.",
      r.x + pad,
      y + 38,
      { size: 13, color: palette.muted, width: innerW },
    );
    return y + h - r.y;
  }

  const btnH = controlHeight(ui, "lg");
  const missingRows = next.missing.length;
  const cardH = 188 + (missingRows ? 22 + missingRows * 22 : 26) + btnH;
  drawSurface(ui, { x: r.x, y, w: r.w, h: cardH }, { kind: "raised" });
  drawText(
    ui,
    `Next plan: ${next.plan} (${next.spec.maxLengthM} × ${next.spec.maxWidthM} m · ${next.spec.maxMount} mounts)`,
    r.x + pad,
    y + 12,
    { size: 16, face: "title", width: innerW },
  );

  let ny = y + 44;
  // Work (XP)
  drawText(ui, "1. Work (experience since previous plan)", r.x + pad, ny, {
    size: 13,
    color: palette.text,
  });
  drawText(
    ui,
    `have ${num(next.xpHave)}, need ${num(next.xpNeed)} XP`,
    r.x + r.w - pad,
    ny,
    {
      size: 13,
      align: "right",
      color: next.xpHave >= next.xpNeed ? palette.green : palette.muted,
    },
  );
  ny += 20;
  drawMeterBar(
    ui,
    { x: r.x + pad, y: ny, w: innerW, h: 8 },
    next.xpNeed > 0 ? Math.min(1, next.xpHave / next.xpNeed) : 1,
    next.xpHave >= next.xpNeed ? palette.green : palette.blue,
  );
  ny += 20;

  // Skills
  drawText(
    ui,
    `2. Skills (${next.skillsNeed} at rank ${next.skillRankNeed})`,
    r.x + pad,
    ny,
    { size: 13, color: palette.text },
  );
  drawText(
    ui,
    `have ${next.skillsHave}, need ${next.skillsNeed}`,
    r.x + r.w - pad,
    ny,
    {
      size: 13,
      align: "right",
      color: next.skillsHave >= next.skillsNeed ? palette.green : palette.muted,
    },
  );
  ny += 20;
  drawMeterBar(
    ui,
    { x: r.x + pad, y: ny, w: innerW, h: 8 },
    next.skillsNeed > 0 ? Math.min(1, next.skillsHave / next.skillsNeed) : 1,
    next.skillsHave >= next.skillsNeed ? palette.green : palette.blue,
  );
  ny += 20;

  // Shipyard work (crafted trial material or research data)
  drawText(
    ui,
    "3. Shipyard work (crafted trial material or research data)",
    r.x + pad,
    ny,
    { size: 13, color: palette.text },
  );
  drawText(
    ui,
    `have ${tonnes(next.trialKgHave)}, need ${tonnes(next.trialKgNeed)}`,
    r.x + r.w - pad,
    ny,
    {
      size: 13,
      align: "right",
      color: next.shipyardWorkDone ? palette.green : palette.muted,
    },
  );
  ny += 20;
  drawMeterBar(
    ui,
    { x: r.x + pad, y: ny, w: innerW, h: 8 },
    next.shipyardWorkDone
      ? 1
      : next.trialKgNeed > 0
        ? Math.min(1, next.trialKgHave / next.trialKgNeed)
        : 0,
    next.shipyardWorkDone ? palette.green : palette.blue,
  );
  ny += 24;

  // Still missing list
  if (next.missing.length) {
    drawText(ui, "Still missing", r.x + pad, ny, {
      size: 13,
      face: "title",
      color: palette.gold,
    });
    ny += 22;
    for (const line of next.missing) {
      drawText(ui, `• ${line}`, r.x + pad, ny, {
        size: 13,
        color: palette.muted,
        width: innerW,
      });
      ny += 22;
    }
  } else {
    drawText(
      ui,
      `All requirements for hull plan ${next.plan} are met.`,
      r.x + pad,
      ny,
      { size: 13, color: palette.green, width: innerW },
    );
    ny += 26;
  }

  drawButton(
    ui,
    "shop-claim-hull-plan",
    `Claim hull plan ${next.plan}`,
    { x: r.x + pad, y: ny + 6, w: Math.min(280, innerW), h: btnH },
    () => opts.claim?.(),
    {
      variant: "primary",
      icon: "ship",
      pending: opts.pending,
      disabled: !!opts.block || !next.canClaim || !opts.claim,
      reason: opts.block ?? next.missing[0],
    },
  );

  return y + cardH - r.y;
}
