import { moneyNote, moneyText } from "@sidereal/content/currencies";
import { drawInventoryIcon } from "../inventory";
import { drawIcon } from "../kit/display/icon";
import {
  nameLines,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import type { Rect } from "../layout";
import { drawMoney } from "../money";
import { type CanvasUI, palette } from "../toolkit";
import type { QuestOfferView, QuestReward } from "./view";

const TITLE = 23,
  LEAST = 17,
  LINE = 19,
  STEP = 25,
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
    y = r.y,
    rowHeight = 0;
  const newline = () => {
    x = r.x;
    y += rowHeight + 8;
    rowHeight = 0;
  };
  const next = (w: number, h: number) => {
    if (x > r.x && x + w > r.x + r.w) {
      newline();
    }
    rowHeight = Math.max(rowHeight, h);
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
        : Math.min(
            r.w,
            TILE +
              10 +
              Math.min(170, textWidth(ui, nameText(definition.name), 14)),
          ),
      at = next(w, TILE);
    if (!paint) continue;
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
  // Keep the amounts together on a phone, with a shorter line when
  // there are no item pictures beside them.
  const amountWidth = (text: string) => textWidth(ui, text, 17) + 28,
    xp = reward.experience ? `${reward.experience} XP` : "",
    amounts = reward.money.map(({ currency, amount }) =>
      amountWidth(moneyText(currency, amount)),
    ),
    total = amounts.reduce(
      (sum, width) => sum + width + 10,
      xp ? amountWidth(xp) : -10,
    );
  if (x > r.x && total > 0 && x + total > r.x + r.w) newline();
  const amountHeight = 28;
  reward.money.forEach(({ currency, amount }, i) => {
    const at = next(amounts[i]!, amountHeight);
    if (paint)
      drawMoney(ui, currency, amount, at.x, at.y + (rowHeight - 17) / 2, {
        size: 17,
        width: r.w,
      });
  });
  if (xp) {
    const at = next(amountWidth(xp), amountHeight);
    if (paint) {
      drawIcon(
        ui,
        { x: at.x, y: at.y + (rowHeight - 21) / 2, w: 21, h: 21 },
        "star",
        {
          color: palette.blue,
        },
      );
      drawText(ui, xp, at.x + 26, at.y + (rowHeight - 17) / 2, {
        size: 17,
        color: palette.blue,
        width: r.w - 26,
      });
    }
  }
  y += rowHeight;
  // Where a kind of money is met first, it is explained.
  const note = reward.money.map((m) => moneyNote(m.currency)).find(Boolean);
  if (note) {
    y += 6;
    for (const line of ui.wrap(note, r.w, 14, "body")) {
      if (paint)
        drawText(ui, line, r.x, y, {
          size: 14,
          face: "body",
          color: palette.muted,
        });
      y += 18;
    }
  }
  return y - r.y;
}

const levelText = (q: QuestOfferView) =>
  `Level ${q.level}${q.repeat ? ` · ${q.repeat}` : ""}`;
/** Measure and paint through the same line breaks. The speech and offer
 * scroll together, so a long objective never needs an ellipsis. */
function offer(ui: CanvasUI, q: QuestOfferView, r: Rect, paint: boolean) {
  const x = r.x + 4,
    w = r.w - 8,
    level = levelText(q),
    side = textWidth(ui, level, 14) + 16,
    own = textWidth(ui, nameText(q.name), LEAST) > w - side,
    titleWidth = own ? w : w - side,
    title = nameLines(ui, q.name, titleWidth, own ? 2 : 1, TITLE);
  let y = r.y;
  for (const line of title.lines) {
    if (paint)
      drawText(ui, line, x, y, { size: title.size, width: titleWidth });
    y += title.size + 4;
  }
  if (paint)
    drawText(
      ui,
      level,
      own ? x : x + w,
      own ? y : r.y + (title.size - 14) / 2,
      {
        size: 14,
        align: own ? "left" : "right",
        color: palette.muted,
        width: w,
      },
    );
  y += own ? LINE + 4 : 4;
  y += drawReward(ui, { x, y, w, h: 0 }, q.reward, paint) + 12;
  q.steps.forEach((step, i) => {
    if (paint)
      drawText(ui, String(i + 1), x, y, { size: 16, color: palette.blue });
    for (const line of clampLines(ui, step, w - 25, Infinity, 16, "label")
      .lines) {
      if (paint) drawText(ui, line, x + 25, y, { size: 16 });
      y += LINE;
    }
    y += STEP - LINE;
  });
  y += 6;
  for (const line of clampLines(ui, q.summary, w, Infinity, 15).lines) {
    if (paint)
      drawText(ui, line, x, y, {
        size: 15,
        face: "body",
        color: palette.muted,
      });
    y += LINE;
  }
  return y - r.y + 4;
}

export function questOfferHeight(ui: CanvasUI, q: QuestOfferView, w: number) {
  return offer(ui, q, { x: 0, y: 0, w, h: 0 }, false);
}

export function drawQuestOffer(
  ui: CanvasUI,
  _id: string,
  r: Rect,
  q: QuestOfferView,
) {
  offer(ui, q, r, true);
}
