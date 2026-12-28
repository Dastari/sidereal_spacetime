import { moneyNote, moneyText } from "@sidereal/content/currencies";
import { drawInventoryIcon } from "../inventory";
import { drawSurface } from "../kit/display/card";
import { drawIcon } from "../kit/display/icon";
import {
  alpha,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import type { Rect } from "../layout";
import { drawMoney } from "../money";
import { type CanvasUI, palette } from "../toolkit";
import type { QuestOfferView, QuestReward } from "./view";

const TITLE = 21,
  LEAST = 16,
  LINE = 19,
  STEP = 21,
  TILE = 46;

/** The first word that all items of a set share, when naming each of them would fill the card. */
export function rewardSet(items: QuestReward["items"]) {
  const [set] = items[0]?.definition.name.split(" ") ?? [];
  return items.length > 3 &&
    items.every(
      ({ definition, count }) =>
        count === 1 && definition.name.startsWith(`${set} `),
    )
    ? set
    : undefined;
}
/** What a quest pays: money, experience and items, in one row that wraps. A set gets one name and
 * a picture for each piece. Returns the height. */
export function drawReward(
  ui: CanvasUI,
  r: Rect,
  reward: QuestReward,
  paint = true,
) {
  let x = r.x,
    y = r.y;
  const next = (w: number, h: number) => {
    if (x > r.x && x + w > r.x + r.w) {
      x = r.x;
      y += h + 8;
    }
    const at = { x, y };
    x += w + 10;
    return at;
  };
  const set = rewardSet(reward.items);
  if (set) {
    if (paint)
      drawText(ui, `${nameText(set)} · ${reward.items.length} pieces`, x, y, {
        size: 15,
        width: r.w,
      });
    y += LINE + 5;
  }
  for (const { definition, count } of reward.items) {
    const w = set
        ? TILE
        : TILE +
          12 +
          Math.min(170, textWidth(ui, nameText(definition.name), 14) + 8),
      at = next(w, TILE);
    if (!paint) continue;
    drawSurface(ui, { ...at, w, h: TILE }, { kind: "inset", cut: 6 });
    drawInventoryIcon(ui, definition, {
      x: at.x + 4,
      y: at.y + 3,
      w: TILE - 6,
      h: TILE - 6,
    });
    if (set) continue;
    drawText(
      ui,
      definition.name,
      at.x + TILE + 4,
      at.y + (count > 1 ? 7 : 16),
      {
        name: true,
        size: 14,
        width: w - TILE - 10,
      },
    );
    if (count > 1)
      drawText(ui, `× ${count}`, at.x + TILE + 4, at.y + 25, {
        size: 14,
        color: palette.muted,
      });
  }
  for (const { currency, amount } of reward.money) {
    const at = next(textWidth(ui, moneyText(currency, amount), 17) + 34, TILE);
    if (paint)
      drawMoney(ui, currency, amount, at.x + 4, at.y + 14, { size: 17 });
  }
  if (reward.experience) {
    const at = next(textWidth(ui, `${reward.experience} XP`, 17) + 32, TILE);
    if (paint) {
      drawIcon(ui, { x: at.x + 2, y: at.y + 12, w: 21, h: 21 }, "star", {
        color: palette.blue,
      });
      drawText(ui, `${reward.experience} XP`, at.x + 28, at.y + 14, {
        size: 17,
        color: palette.blue,
      });
    }
  }
  y += TILE;
  // Where a kind of money is met first, it is explained.
  const note = reward.money.map((m) => moneyNote(m.currency)).find(Boolean);
  if (note)
    for (const line of ui.wrap(note, r.w, 14, "body")) {
      if (paint)
        drawText(ui, line, r.x + 4, y, {
          ...{ size: 14, face: "body", color: palette.muted },
        });
      y += 18;
    }
  return y - r.y;
}

const levelText = (q: QuestOfferView) =>
  `Level ${q.level}${q.repeat ? ` · ${q.repeat}` : ""}`;
const layout = (ui: CanvasUI, q: QuestOfferView, w: number) => ({
  /** A long name takes the whole line: the level goes under it. */
  own:
    textWidth(ui, nameText(q.name), LEAST) >
    w - textWidth(ui, levelText(q), 14) - 22,
  summary: clampLines(ui, q.summary, w - 8, 8, 15).lines,
  steps: q.steps.map((s) => clampLines(ui, s, w - 34, 2, 15, "label").lines),
});
export function questOfferHeight(ui: CanvasUI, q: QuestOfferView, w: number) {
  const l = layout(ui, q, w);
  return (
    TITLE +
    10 +
    (l.own ? LINE : 0) +
    drawReward(ui, { x: 0, y: 0, w: w - 8, h: 0 }, q.reward, false) +
    4 +
    l.steps.reduce((h, s) => h + s.length * LINE + (STEP - LINE), 0) +
    8 +
    l.summary.length * LINE +
    4
  );
}
/** What it pays and what to do, and then more about it: both stay in sight on a small screen. */
export function drawQuestOffer(
  ui: CanvasUI,
  _id: string,
  r: Rect,
  q: QuestOfferView,
) {
  const l = layout(ui, q, r.w);
  let y = r.y;
  const level = levelText(q),
    side = l.own ? -14 : textWidth(ui, level, 14);
  drawText(ui, q.name, r.x + 4, y, {
    name: true,
    size: TITLE,
    width: r.w - side - 22,
    least: LEAST,
    color: palette.gold,
  });
  if (l.own) y += TITLE + 4;
  drawText(ui, level, l.own ? r.x + 4 : r.x + r.w - 6, y + (l.own ? 0 : 5), {
    size: 14,
    align: l.own ? "left" : "right",
    color: palette.muted,
  });
  y += l.own ? LINE + 6 : TITLE + 10;
  y += drawReward(ui, { x: r.x + 4, y, w: r.w - 8, h: 0 }, q.reward) + 4;
  l.steps.forEach((lines, i) => {
    const c = ui.ctx;
    c.save();
    c.beginPath();
    c.arc(r.x + 13, y + 8, 9.5, 0, Math.PI * 2);
    c.fillStyle = alpha(palette.blue, 0.2);
    c.fill();
    c.strokeStyle = palette.blue;
    c.stroke();
    c.restore();
    drawText(ui, String(i + 1), r.x + 13, y + 2, { size: 13, align: "center" });
    lines.forEach((line, n) =>
      drawText(ui, line, r.x + 30, y + n * LINE, { size: 15 }),
    );
    y += lines.length * LINE + (STEP - LINE);
  });
  y += 8;
  for (const line of l.summary) {
    drawText(ui, line, r.x + 4, y, { size: 15, face: "body" });
    y += LINE;
  }
}
