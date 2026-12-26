import { HULL_PLAN_SHIPS } from "@sidereal/content/hull-plans";
import { RESEARCH_LEVEL, LAB } from "@sidereal/content/research";
import {
  HULL_PLAN_ORDER,
  HULL_PLAN_REQUIREMENTS,
  hullPlanSpec,
  type BerthedShipPlanInfo,
  type HullPlanId,
  type HullPlanStatus,
} from "@sidereal/sim/hull-plans";
import { drawMeterBar } from "./kit/charts/meters";
import { drawButton } from "./kit/display/button";
import { calloutHeight, drawCallout, drawSurface } from "./kit/display/card";
import { controlHeight } from "./kit/display/layout";
import { clampLines, drawText, nameText } from "./kit/display/text";
import { drawTabs } from "./kit/overlays/tabs";
import type { Rect } from "./layout";
import { planShipsText } from "./ship-compare";
import { type CanvasUI, palette } from "./toolkit";

const num = (n: number) => Math.max(0, Math.floor(n)).toLocaleString("en-US");
const kgText = (kg: number) => `${num(kg)} kg`;
const tonnes = (kg: number) => {
  const t = kg / 1000;
  return Number.isInteger(t) ? `${t} t` : `${t.toFixed(1)} t`;
};

export interface ShopHullPlansOptions {
  readonly section?: string;
  readonly block?: string;
  readonly pending: boolean;
  /** Opens the ship builder. */
  readonly build?: () => void;
  /** Their skills with a rank, the best first. */
  readonly skills?: readonly { readonly name: string; readonly rank: number }[];
  readonly selectedTrialDef?: string;
  readonly onSelectTrialDef?: (definitionId: string) => void;
  readonly selectedResize?: Readonly<Record<string, HullPlanId>>;
  readonly onSelectResize?: (shipId: string, plan: HullPlanId) => void;
  readonly claim?: () => void;
  readonly deliverTrial?: (definitionId: string, quantity: number) => void;
  readonly resizeShip?: (
    shipId: string,
    expectedInstanceRevision: string,
    targetSizeClass: HullPlanId,
  ) => void;
}

/** Draw one progress row (label + value + meter bar), stacking cleanly on narrow/phone widths. */
function drawProgressRow(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  narrow: boolean,
  label: string,
  value: string,
  fraction: number,
  done: boolean,
): number {
  let ny = y;
  if (narrow) {
    drawText(ui, label, x, ny, {
      size: ui.phone ? 14 : 13,
      color: palette.text,
      width: w,
    });
    ny += 18;
    drawText(ui, value, x, ny, {
      size: 12,
      color: done ? palette.green : palette.muted,
      width: w,
    });
    ny += 18;
  } else {
    drawText(ui, label, x, ny, {
      size: ui.phone ? 14 : 13,
      color: palette.text,
      width: w * 0.62,
    });
    drawText(ui, value, x + w, ny, {
      size: ui.phone ? 14 : 13,
      align: "right",
      color: done ? palette.green : palette.muted,
    });
    ny += 20;
  }
  drawMeterBar(
    ui,
    { x, y: ny, w, h: 8 },
    Math.max(0, Math.min(1, fraction)),
    done ? palette.green : palette.blue,
  );
  return ny + 18;
}

/** Measure the height of a berthed ship resize card before drawing its surface. */
function drawBerthedShipsCard(
  ui: CanvasUI,
  r: Rect,
  y: number,
  ships: readonly BerthedShipPlanInfo[] | undefined,
  opts: ShopHullPlansOptions,
): number {
  const pad = 14;
  const innerW = Math.max(120, r.w - pad * 2);
  const narrow = innerW < 420;
  const btnH = ui.phone ? 48 : controlHeight(ui, "md");
  const list = ships ?? [];

  if (list.length === 0) {
    const noteLines = clampLines(
      ui,
      "Dock a ship you own at this station to change its hull plan size.",
      innerW,
      3,
      13,
    ).lines;
    const h = 44 + noteLines.length * 18 + 12;
    drawSurface(ui, { x: r.x, y, w: r.w, h }, { kind: "raised" });
    drawText(ui, "Ship in berth — Change plan size", r.x + pad, y + 12, {
      size: 16,
      face: "title",
      width: innerW,
    });
    noteLines.forEach((line, i) =>
      drawText(ui, line, r.x + pad, y + 40 + i * 18, {
        size: ui.phone ? 14 : 13,
        color: palette.muted,
        width: innerW,
      }),
    );
    return y + h;
  }

  // Pre-measure each ship block so the enclosing raised surface fits cleanly.
  const blocks = list.map((ship) => {
    const preferred =
      ship.options.find((o) => o.plan === opts.selectedResize?.[ship.shipId]) ??
      ship.options.find((o) => o.ok) ??
      ship.options[0];
    const detail = preferred
      ? preferred.ok
        ? `Move ${nameText(ship.name)} from plan ${ship.currentSizeClass} to ${preferred.plan} (${preferred.maxLengthM} × ${preferred.maxWidthM} m · ${preferred.maxMount} mounts). Keeps name, parts and cargo.`
        : (preferred.reason ??
          `Cannot move ${nameText(ship.name)} to plan ${preferred.plan}.`)
      : "No other owned hull plans to switch to yet.";
    const detailLines = clampLines(ui, detail, innerW, 4, 13).lines;
    const tabsH = ship.options.length ? (ui.phone ? 56 : 34) : 0;
    const h =
      26 + tabsH + detailLines.length * 18 + (preferred ? btnH + 14 : 6);
    return { ship, preferred, detailLines, h };
  });

  const totalH =
    44 + blocks.reduce((sum, b, i) => sum + b.h + (i ? 14 : 0), 0) + 12;
  drawSurface(ui, { x: r.x, y, w: r.w, h: totalH }, { kind: "raised" });
  drawText(ui, "Ship in berth — Change plan size", r.x + pad, y + 12, {
    size: 16,
    face: "title",
    width: innerW,
  });

  let sy = y + 42;
  for (const { ship, preferred, detailLines } of blocks) {
    drawText(
      ui,
      `${nameText(ship.name)} · current plan ${ship.currentSizeClass}`,
      r.x + pad,
      sy,
      { size: 14, color: palette.text, width: innerW },
    );
    sy += 24;
    if (ship.options.length && preferred) {
      drawTabs(
        ui,
        `shop-resize-plan-${ship.shipId}`,
        {
          x: r.x + pad,
          y: sy,
          w: Math.min(innerW, 420),
          h: ui.phone ? 48 : 28,
        },
        {
          variant: "pill",
          items: ship.options.map((o) => ({
            id: o.plan,
            label: `Plan ${o.plan}`,
          })),
          value: preferred.plan,
          change: (id) => opts.onSelectResize?.(ship.shipId, id as HullPlanId),
        },
      );
      sy += ui.phone ? 56 : 34;
    }
    detailLines.forEach((line, i) =>
      drawText(ui, line, r.x + pad, sy + i * 18, {
        size: ui.phone ? 14 : 13,
        color: preferred && !preferred.ok ? palette.red : palette.muted,
        width: innerW,
      }),
    );
    sy += detailLines.length * 18 + 8;
    if (preferred) {
      const btnW = narrow ? innerW : Math.min(260, innerW);
      drawButton(
        ui,
        `shop-resize-ship-${ship.shipId}`,
        `Change plan size to ${preferred.plan}`,
        { x: r.x + pad, y: sy, w: btnW, h: btnH },
        () =>
          opts.resizeShip?.(ship.shipId, ship.instanceRevision, preferred.plan),
        {
          variant: preferred.ok ? "primary" : "ghost",
          icon: "ship",
          pending: opts.pending,
          disabled: !!opts.block || !preferred.ok || !opts.resizeShip,
          reason: opts.block ?? preferred.reason,
        },
      );
      sy += btnH + 14;
    }
  }
  return y + totalH;
}

/** All plans from the smallest to the largest: whether it is theirs, how large a ship may be with it,
 * what the ships of that size have, and what it takes to earn it. */
function drawAllPlansCard(
  ui: CanvasUI,
  r: Rect,
  y: number,
  plans: HullPlanStatus,
): number {
  const pad = 14,
    innerW = Math.max(120, r.w - pad * 2),
    narrow = innerW < 420;
  const wrap = (text: string, color: string = palette.muted) =>
    clampLines(ui, text, innerW, 5, 14).lines.map((line) => ({ line, color }));
  const intro = wrap(
    "A hull plan sets how large a ship you may design and build. Nobody can buy one. Every character begins with XS and S.",
  );
  const rows = HULL_PLAN_ORDER.map((id) => {
    const spec = hullPlanSpec(id),
      ships = HULL_PLAN_SHIPS[id],
      own = plans.owned.some((p) => p.id === id),
      next = plans.next?.plan === id,
      asks = id === "XS" || id === "S" ? undefined : HULL_PLAN_REQUIREMENTS[id];
    return {
      id,
      title: `Plan ${id}, ${spec.label.toLowerCase().split(" / ")[0]}`,
      state: own ? "Yours" : next ? "Your next plan" : "Not yet",
      color: own ? palette.green : next ? palette.gold : palette.muted,
      lines: [
        ...wrap(
          `Up to ${spec.maxLengthM} × ${spec.maxWidthM} m, parts up to ${spec.maxMount}. ${
            ships
              ? `Ships of this size have ${planShipsText(ships)}.`
              : "No hull of this size is ready to begin with yet: a ship of size L can grow into it."
          }`,
          palette.text,
        ),
        ...(own || !asks || plans.gatedAboveS
          ? []
          : wrap(
              `${next ? "" : `After plan ${asks.previous}: `}${num(asks.xpSincePrevious)} experience, ${asks.skillsRequired} skills at rank ${asks.skillRankRequired}, and ${tonnes(asks.trialKg)} of material you made yourself or ${num(asks.researchData)} research data.`,
            )),
      ],
    };
  });
  const LINE = 18,
    h =
      42 +
      intro.length * LINE +
      rows.reduce((sum, row) => sum + 34 + row.lines.length * LINE, 0) +
      12;
  drawSurface(ui, { x: r.x, y, w: r.w, h }, { kind: "raised" });
  drawText(ui, "All hull plans", r.x + pad, y + 12, {
    ...{ size: 17, face: "title", width: innerW },
  });
  let ny = y + 40;
  const paragraph = (lines: typeof intro) => {
    for (const { line, color } of lines) {
      drawText(ui, line, r.x + pad, ny, { size: 14, color, width: innerW });
      ny += LINE;
    }
  };
  paragraph(intro);
  for (const row of rows) {
    ny += 12;
    const w = drawText(ui, row.state, r.x + r.w - pad, ny, {
      ...{ size: 14, align: "right", color: row.color },
    });
    drawText(ui, row.title, r.x + pad, ny - 1, {
      ...{ size: narrow ? 15 : 16, color: palette.text },
      width: innerW - w - 10,
    });
    ny += 22;
    paragraph(row.lines);
  }
  return y + h;
}

/** Every way to earn the experience of the next plan, and what each gave so far. */
function drawWaysCard(
  ui: CanvasUI,
  r: Rect,
  y: number,
  { ways, plan }: NonNullable<HullPlanStatus["next"]>,
): number {
  const pad = 14,
    innerW = Math.max(120, r.w - pad * 2);
  const rows = ways.map((way) => ({
    ...way,
    lines: clampLines(ui, way.how, innerW, 3, 13).lines,
  }));
  const h = 42 + rows.reduce((sum, w) => sum + 26 + w.lines.length * 17, 0) + 8;
  drawSurface(ui, { x: r.x, y, w: r.w, h }, { kind: "raised" });
  drawText(ui, "Ways to earn the experience", r.x + pad, y + 12, {
    size: 16,
    face: "title",
    width: innerW,
  });
  let ny = y + 42;
  for (const { name, earned, lines } of rows) {
    drawText(ui, name, r.x + pad, ny, { size: 14, color: palette.text });
    drawText(
      ui,
      earned ? `${num(earned)} for plan ${plan}` : "Nothing yet",
      r.x + r.w - pad,
      ny,
      {
        size: ui.phone ? 14 : 13,
        align: "right",
        color: earned ? palette.green : palette.muted,
      },
    );
    ny += 20;
    for (const line of lines) {
      drawText(ui, line, r.x + pad, ny, {
        size: ui.phone ? 14 : 13,
        color: palette.muted,
        width: innerW,
      });
      ny += 17;
    }
    ny += 6;
  }
  return y + h;
}

/** Renders the character's owned hull plans, crafted trial delivery, next-plan progress, and berthed ship plan resize inside the Ship Hall counter (#987). */
export function drawShopHullPlans(
  ui: CanvasUI,
  r: Rect,
  plans: HullPlanStatus,
  opts: ShopHullPlansOptions,
): number {
  let y = r.y;
  const pad = 14;
  const innerW = Math.max(120, r.w - pad * 2);
  const narrow = innerW < 420;

  if (opts.section === "Ships")
    return drawBerthedShipsCard(ui, r, y, plans.berthedShips, opts) - r.y + 8;
  if (opts.section === "Sizes")
    return drawAllPlansCard(ui, r, y, plans) - r.y + 8;
  function guide(y: number) {
    const line = {
      title: "A production line needs a ship of your own with a large hold",
      detail:
        "It stands in a cargo hold: crate, belt, machine, belt, crate. “Cargo hold L” of the ship builder, 6 × 8 m, has room for that with any small machine, and a hull of plan M has room for the hold. A smaller hold takes one machine that you fill by hand.",
      ...(opts.build && {
        action: { label: "Open the ship builder", run: opts.build },
      }),
    };
    y +=
      drawCallout(
        ui,
        "shop-plans-line",
        { ...r, y, h: calloutHeight(ui, r.w, line) },
        line,
      ) + 12;
    if (plans.next) y = drawWaysCard(ui, r, y, plans.next) + 12;

    return y;
  }
  if (opts.section === "Guide") return guide(y) - r.y;
  // 1. Next plan / tester gate card
  if (plans.gatedAboveS) {
    const noteLines = clampLines(
      ui,
      "Plans above S are in testing. Any larger ship you already own stays yours and can be changed within its size.",
      innerW,
      4,
      13,
    ).lines;
    const h = 44 + noteLines.length * 18 + 12;
    drawSurface(ui, { x: r.x, y, w: r.w, h }, { kind: "raised" });
    drawText(ui, "Larger hull plans (M, L, XL)", r.x + pad, y + 12, {
      size: 16,
      face: "title",
      width: innerW,
    });
    noteLines.forEach((line, i) =>
      drawText(ui, line, r.x + pad, y + 40 + i * 18, {
        size: ui.phone ? 14 : 13,
        color: palette.muted,
        width: innerW,
      }),
    );
    y += h + 12;
  } else if (!plans.next) {
    const doneLines = clampLines(
      ui,
      "You hold every hull plan licence from XS through XL.",
      innerW,
      2,
      13,
    ).lines;
    const h = 44 + doneLines.length * 18 + 12;
    drawSurface(ui, { x: r.x, y, w: r.w, h }, { kind: "raised" });
    drawText(ui, "All hull plans owned", r.x + pad, y + 12, {
      size: 16,
      face: "title",
      color: palette.green,
      width: innerW,
    });
    doneLines.forEach((line, i) =>
      drawText(ui, line, r.x + pad, y + 40 + i * 18, {
        size: ui.phone ? 14 : 13,
        color: palette.muted,
        width: innerW,
      }),
    );
    y += h + 12;
  } else {
    const next = plans.next;
    const btnH = ui.phone ? 48 : controlHeight(ui, "lg");
    const deliverBtnH = ui.phone ? 48 : controlHeight(ui, "md");
    const stock = plans.trialStock;
    const showDelivery = !next.shipyardWorkDone && !!stock;
    const selectedItem =
      stock?.items.find((i) => i.definitionId === opts.selectedTrialDef) ??
      stock?.items[0];
    const titleLines = clampLines(
      ui,
      narrow
        ? `Next plan: ${next.plan} · ${next.spec.maxLengthM} × ${next.spec.maxWidthM} m`
        : `Next plan: ${next.plan} (${next.spec.maxLengthM} × ${next.spec.maxWidthM} m · ${next.spec.maxMount} mounts)`,
      innerW,
      2,
      16,
    ).lines;

    // Pre-measure delivery section lines
    const deliverySummaryLines = showDelivery
      ? selectedItem
        ? clampLines(
            ui,
            `Crafted here: ${kgText(selectedItem.craftedKg)} ${nameText(selectedItem.name)} · takes ${kgText(selectedItem.deliverKg)}`,
            innerW,
            3,
            13,
          ).lines
        : clampLines(
            ui,
            stock.emptyReason ?? "No crafted ship material here.",
            innerW,
            4,
            13,
          ).lines
      : [];
    const deliveryTabsH =
      showDelivery && (stock?.items.length ?? 0) > 1 ? (ui.phone ? 56 : 34) : 0;
    const deliveryBlockH = showDelivery
      ? 10 +
        deliveryTabsH +
        deliverySummaryLines.length * 18 +
        8 +
        deliverBtnH +
        14
      : 0;

    // Pre-measure missing section lines
    const missingLineGroups = next.missing.map(
      (m) => clampLines(ui, `• ${m}`, innerW, 3, 13).lines,
    );
    const missingTotalLines = missingLineGroups.reduce(
      (sum, g) => sum + g.length,
      0,
    );
    const missingBlockH = next.missing.length
      ? 22 + missingTotalLines * 18 + 6
      : 26;

    const skillLines =
      opts.skills && next.skillsHave < next.skillsNeed
        ? clampLines(
            ui,
            opts.skills.length
              ? `Your skills: ${opts.skills.map(({ name, rank }) => `${name} ${rank}`).join(", ")}. A skill grows with what you do.`
              : "None of your skills has a rank yet. A skill grows with what you do.",
            innerW,
            3,
            13,
          ).lines
        : [];
    const workLines = next.shipyardWorkDone
      ? []
      : clampLines(
          ui,
          `Make alloy sheet, frames, seals or paint at the hand machines on the Factory floor of Keystone. They take material from your freight, and “To freight” there sends what you made to this counter. What your own machines made counts too. Or study at the research desk of its library, from level ${RESEARCH_LEVEL}: each study gives ${LAB.data} research data.`,
          innerW,
          7,
          13,
        ).lines;
    const progressRowH = narrow ? 54 : 38;
    const cardH =
      14 +
      titleLines.length * 22 +
      10 +
      progressRowH * 3 +
      [skillLines, workLines].reduce(
        (sum, l) => sum + (l.length ? l.length * 18 + 2 : 0),
        0,
      ) +
      10 +
      deliveryBlockH +
      missingBlockH +
      6 +
      btnH +
      16;

    drawSurface(ui, { x: r.x, y, w: r.w, h: cardH }, { kind: "raised" });
    titleLines.forEach((line, i) =>
      drawText(ui, line, r.x + pad, y + 12 + i * 22, {
        size: 16,
        face: "title",
        width: innerW,
      }),
    );

    let ny = y + 14 + titleLines.length * 22 + 10;
    ny = drawProgressRow(
      ui,
      r.x + pad,
      ny,
      innerW,
      narrow,
      "1. Work (experience since previous plan)",
      `have ${num(next.xpHave)}, need ${num(next.xpNeed)} XP`,
      next.xpNeed > 0 ? next.xpHave / next.xpNeed : 1,
      next.xpHave >= next.xpNeed,
    );
    ny = drawProgressRow(
      ui,
      r.x + pad,
      ny,
      innerW,
      narrow,
      `2. Skills (${next.skillsNeed} at rank ${next.skillRankNeed})`,
      `have ${next.skillsHave}, need ${next.skillsNeed}`,
      next.skillsNeed > 0 ? next.skillsHave / next.skillsNeed : 1,
      next.skillsHave >= next.skillsNeed,
    );
    const hint = (lines: readonly string[]) => {
      if (!lines.length) return;
      lines.forEach((line, i) =>
        drawText(ui, line, r.x + pad, ny - 4 + i * 18, {
          ...{ size: ui.phone ? 14 : 13, color: palette.muted, width: innerW },
        }),
      );
      ny += lines.length * 18 + 2;
    };
    hint(skillLines);
    ny = drawProgressRow(
      ui,
      r.x + pad,
      ny,
      innerW,
      narrow,
      "3. Shipyard work (material or research data)",
      `have ${tonnes(next.trialKgHave)}, need ${tonnes(next.trialKgNeed)}`,
      next.shipyardWorkDone
        ? 1
        : next.trialKgNeed > 0
          ? next.trialKgHave / next.trialKgNeed
          : 0,
      next.shipyardWorkDone,
    );
    hint(workLines);
    ny += 6;

    // Compact crafted material delivery row
    if (showDelivery && stock) {
      ny += 6;
      if (stock.items.length > 1 && selectedItem) {
        drawTabs(
          ui,
          "shop-trial-material",
          { x: r.x + pad, y: ny, w: innerW, h: ui.phone ? 48 : 28 },
          {
            variant: "pill",
            items: stock.items.map((item) => ({
              id: item.definitionId,
              label: `${nameText(item.name)} (${kgText(item.craftedKg)})`,
            })),
            value: selectedItem.definitionId,
            change: (id) => opts.onSelectTrialDef?.(id),
          },
        );
        ny += deliveryTabsH;
      }
      deliverySummaryLines.forEach((line, i) =>
        drawText(ui, line, r.x + pad, ny + i * 18, {
          size: ui.phone ? 14 : 13,
          color: selectedItem ? palette.text : palette.muted,
          width: innerW,
        }),
      );
      ny += deliverySummaryLines.length * 18 + 8;
      const deliverLabel = selectedItem
        ? `Deliver ${kgText(selectedItem.deliverKg)} ${nameText(selectedItem.name)}`
        : "Deliver crafted material";
      drawButton(
        ui,
        "shop-deliver-hull-trial",
        deliverLabel,
        {
          x: r.x + pad,
          y: ny,
          w: narrow ? innerW : Math.min(320, innerW),
          h: deliverBtnH,
        },
        () =>
          selectedItem &&
          opts.deliverTrial?.(
            selectedItem.definitionId,
            selectedItem.deliverKg,
          ),
        {
          variant: selectedItem ? "primary" : "ghost",
          icon: "crate",
          pending: opts.pending,
          disabled:
            !!opts.block ||
            !selectedItem ||
            selectedItem.deliverKg < 1 ||
            !opts.deliverTrial,
          reason: opts.block ?? stock.emptyReason,
        },
      );
      ny += deliverBtnH + 14;
    }

    // Still missing list
    if (next.missing.length) {
      drawText(ui, "Still missing", r.x + pad, ny, {
        size: ui.phone ? 14 : 13,
        face: "title",
        color: palette.gold,
      });
      ny += 22;
      for (const lines of missingLineGroups) {
        for (const line of lines) {
          drawText(ui, line, r.x + pad, ny, {
            size: ui.phone ? 14 : 13,
            color: palette.muted,
            width: innerW,
          });
          ny += 18;
        }
      }
      ny += 6;
    } else {
      drawText(
        ui,
        `All requirements for hull plan ${next.plan} are met.`,
        r.x + pad,
        ny,
        { size: ui.phone ? 14 : 13, color: palette.green, width: innerW },
      );
      ny += 26;
    }

    drawButton(
      ui,
      "shop-claim-hull-plan",
      `Claim hull plan ${next.plan}`,
      {
        x: r.x + pad,
        y: ny + 6,
        w: narrow ? innerW : Math.min(280, innerW),
        h: btnH,
      },
      () => opts.claim?.(),
      {
        variant: "primary",
        icon: "ship",
        pending: opts.pending,
        disabled: !!opts.block || !next.canClaim || !opts.claim,
        reason: opts.block ?? next.missing[0],
      },
    );

    y += cardH + 12;
  }

  if (opts.section) return y - r.y;
  // 2. Every plan there is, with what it is good for and what it asks
  y = drawAllPlansCard(ui, r, y, plans) + 12;
  y = guide(y);
  // 3. Ship in berth — Change plan size card
  const endY = drawBerthedShipsCard(ui, r, y, plans.berthedShips, opts);
  return endY - r.y + 8;
}
