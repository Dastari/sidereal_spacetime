/** Direction A: the ship is the map. A group lights up its parts, and a line runs from each part to its card. */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import {
  palette,
  rgba,
  type CanvasUI,
} from "../../packages/canvas-ui/src/toolkit";
import {
  CONSUMERS,
  ENERGY,
  fill,
  go,
  icon,
  IVORY,
  kindsShown,
  kindState,
  LIGHT,
  NAVY,
  CRIMSON,
  nameOf,
  para,
  partPicture,
  press,
  S,
  say,
  toneInk,
  told,
  troubled,
} from "./common";
import { BOUNDS, drawShip, placeShip, type Layer } from "./map";
import { about, capacitorStrip, search } from "./pieces";
import { GROUPS, ofKind, part, parts, type GroupId, type Part } from "./ship";

const group = (id: GroupId) => GROUPS.find((g) => g.id === id)!;
const badIn = (list: readonly Part[]) =>
  list.filter((p) => troubled().includes(p.id)).length;
export function rail(ui: CanvasUI, r: Rect, step = 54) {
  const found = S.search ? kindsShown() : [];
  search(ui, r.x, r.y, r.w, S.search ? `${found.length} found` : undefined);
  let y = r.y + 58;
  if (S.search) {
    for (const kind of found) {
      fill(ui, { x: r.x, y, w: r.w, h: 78 }, IVORY);
      fill(ui, { x: r.x, y, w: 5, h: 78 }, CRIMSON);
      partPicture(ui, kind, { x: r.x + 12, y: y + 7, w: 64, h: 64 });
      say(ui, nameOf(kind), r.x + 86, y + 16, 16, NAVY, { width: r.w - 96 });
      say(
        ui,
        ofKind(kind)[0]!.place.replace(/, (above|at the) .*/, ""),
        r.x + 86,
        y + 41,
        15,
        "#46547f",
        {
          width: r.w - 96,
        },
      );
      y += 86;
    }
    y +=
      para(
        ui,
        "The search also knows what a part does. Try scrap, crate or beam.",
        r.x,
        y + 6,
        r.w,
        15,
      ) + 20;
    return y;
  }
  const rows: {
    id: typeof S.group;
    name: string;
    icon: (typeof GROUPS)[number]["icon"];
    count: number;
    bad: number;
  }[] = [
    ...(troubled().length
      ? [
          {
            id: "trouble" as const,
            name: "Needs attention",
            icon: "warning" as const,
            count: troubled().length,
            bad: troubled().length,
          },
        ]
      : []),
    {
      id: "all",
      name: "The whole ship",
      icon: "ship",
      count: parts.length,
      bad: 0,
    },
    ...GROUPS.map((g) => {
      const own = parts.filter((p) => p.group === g.id);
      return { ...g, count: own.length, bad: badIn(own) };
    }),
  ];
  for (const row of rows) {
    const on = S.group === row.id,
      box = { x: r.x, y, w: r.w, h: step - 4 },
      over = press(ui, `ship-group-${row.id}`, row.name, box, () =>
        go(ui, { group: row.id, kind: "" }),
      );
    fill(ui, box, on ? IVORY : over ? "#263c80" : "#142355");
    if (on) fill(ui, { ...box, w: 5 }, CRIMSON);
    const ink = on ? NAVY : row.id === "trouble" ? "#ff6076" : palette.text;
    icon(
      ui,
      row.icon,
      r.x + 16,
      y + (step - 4) / 2 - 12,
      24,
      on
        ? row.id === "trouble"
          ? CRIMSON
          : NAVY
        : row.id === "trouble"
          ? "#ff6076"
          : LIGHT,
    );
    say(ui, row.name, r.x + 52, y + (step - 4) / 2 - 10, 18, ink, {
      width: r.w - 100,
    });
    say(
      ui,
      String(row.count),
      r.x + r.w - 14,
      y + (step - 4) / 2 - 9,
      17,
      on ? NAVY : palette.muted,
      { align: "right" },
    );
    if (row.bad && row.id !== "trouble")
      fill(ui, { x: r.x + r.w - 7, y, w: 7, h: step - 4 }, "#ff6076");
    y += step;
  }
  return y;
}
const CARD_H = 84;
/** Cards above and below the ship, with a line from every card to its parts. */
export function mapWithCards(
  ui: CanvasUI,
  r: Rect,
  kinds: readonly string[],
  chosen: string,
) {
  const consumers = chosen === "capacitor.lg",
    c = ui.ctx,
    shown = consumers
      ? ["capacitor.lg", ...CONSUMERS.filter((u) => u.kind).map((u) => u.kind)]
      : kinds,
    gap = 34,
    ship = {
      x: r.x,
      y: r.y + CARD_H + gap,
      w: r.w,
      h: r.h - 2 * (CARD_H + gap),
    },
    placed = placeShip(ship);
  const colorOf = (p: Part) =>
    told(p).tone === "danger"
      ? "#ff5069"
      : told(p).tone === "warning"
        ? "#ffb43c"
        : consumers && p.kind !== "capacitor.lg"
          ? ENERGY
          : LIGHT;
  const lit = shown
      .flatMap((k) => ofKind(k))
      .filter(
        (p) => S.group !== "trouble" || S.search || troubled().includes(p.id),
      ),
    layer: Layer =
      lit.filter((p) => p.attach === "interior").length > lit.length / 2 ||
      consumers
        ? "inside"
        : "roof";
  drawShip(
    ui,
    { x: r.x, y: ship.y - 20, w: r.w, h: ship.h + 40 },
    {
      layer,
      lit:
        S.group === "all" && !S.search
          ? undefined
          : lit.map((p) => ({
              id: p.id,
              color: colorOf(p),
              strong: p.kind === chosen,
            })),
    },
    placed,
  );
  // Which way is which.
  const [bx] = placed.at(BOUNDS[2], 0);
  say(ui, "Bow", bx, placed.at(0, 5.6)[1] - 8, 14, palette.muted, {
    align: "right",
  });
  const top = placed.at(0, 11)[1],
    low = placed.at(0, -11)[1];
  const aft = placed.at(BOUNDS[0], 0)[0];
  say(ui, "Port side", aft, top + 6, 14, palette.muted);
  say(ui, "Starboard side", aft, low - 20, 14, palette.muted);
  if (!lit.length || (S.group === "all" && !S.search)) return placed;
  const middle = (p: Part) => {
      const b = placed.box(p);
      return [b.x + b.w / 2, b.y + b.h / 2] as const;
    },
    cards = shown.map((kind) => {
      const own = lit.filter((p) => p.kind === kind),
        at = own.map(middle);
      return {
        kind,
        own,
        x: at.reduce((s, q) => s + q[0], 0) / at.length,
        y: at.reduce((s, q) => s + q[1], 0) / at.length,
      };
    }),
    most = Math.max(1, Math.floor((r.w + 12) / 262)),
    cy = ship.y + ship.h / 2;
  // Port goes above, starboard below; the middle goes where there is room.
  const rows = [[], []] as (typeof cards)[];
  for (const k of [...cards].sort(
    (p, q) => Math.abs(q.y - cy) - Math.abs(p.y - cy),
  )) {
    const side =
      Math.abs(k.y - cy) < 14
        ? rows[0]!.length <= rows[1]!.length
          ? 0
          : 1
        : k.y < cy
          ? 0
          : 1;
    rows[rows[side]!.length < most ? side : 1 - side]!.push(k);
  }
  rows.forEach((row, top) => {
    row.sort((p, q) => p.x - q.x);
    const w = Math.min(
        300,
        (r.w - 12 * (row.length - 1)) / Math.max(1, row.length),
      ),
      y = top ? r.y + r.h - CARD_H : r.y;
    // Every card as near to its part as its neighbours allow.
    const xs = row.map((k) =>
      Math.max(r.x, Math.min(r.x + r.w - w, k.x - w / 2)),
    );
    for (let i = 1; i < xs.length; i++)
      xs[i] = Math.max(xs[i]!, xs[i - 1]! + w + 12);
    for (let i = xs.length - 1; i >= 0; i--)
      xs[i] = Math.min(
        xs[i]!,
        i === xs.length - 1 ? r.x + r.w - w : xs[i + 1]! - w - 12,
      );
    row.forEach((k, i) => {
      const x = xs[i]!,
        on = k.kind === chosen,
        bad = k.own.find(
          (p) => told(p).tone !== "good" && told(p).tone !== "idle",
        ),
        color = bad
          ? colorOf(bad)
          : consumers && k.kind !== "capacitor.lg"
            ? ENERGY
            : LIGHT,
        edge = top ? y : y + CARD_H;
      const near = k.own.filter((p) => (middle(p)[1] < cy ? 0 : 1) === top),
        to = near.length ? near : k.own,
        level = edge + (top ? -1 : 1) * (12 + ((row.length - 1 - i) % 3) * 8);
      c.save();
      c.globalAlpha = on || !row.some((q) => q.kind === chosen) ? 1 : 0.75;
      c.strokeStyle = color;
      c.lineWidth = on ? 2.5 : 1.5;
      for (const p of to) {
        const b = placed.box(p),
          px = b.x + b.w / 2,
          py = top ? b.y + b.h + 5 : b.y - 5,
          from = Math.max(x + 14, Math.min(x + w - 14, px));
        c.beginPath();
        c.moveTo(from, edge);
        if (Math.abs(from - px) > 1) {
          c.lineTo(from, level);
          c.lineTo(px, level);
        }
        c.lineTo(px, py);
        c.stroke();
        c.fillStyle = color;
        c.beginPath();
        c.arc(px, py, on ? 5 : 4, 0, 7);
        c.fill();
      }
      c.restore();
      const box = { x, y, w, h: CARD_H },
        over = press(ui, `ship-kind-${k.kind}`, nameOf(k.kind), box, () =>
          go(ui, { kind: k.kind }),
        );
      fill(ui, box, on ? IVORY : over ? "#263c80" : "#18285d");
      fill(ui, { x, y: top ? y : y + CARD_H - 3, w, h: 3 }, color);
      partPicture(ui, k.kind, { x: x + 8, y: y + 8, w: 68, h: 68 });
      const use = consumers
          ? CONSUMERS.find((u) => u.kind === k.kind)
          : undefined,
        state = kindState(k.kind),
        tw = w - 96;
      const words = nameOf(k.kind).replace(/ (SM|MD|LG|XL)$/, "");
      const used = para(
        ui,
        words,
        x + 86,
        y + (words.length * 9.6 > tw ? 9 : 18),
        tw,
        17,
        on ? NAVY : palette.text,
        2,
      );
      say(
        ui,
        use ? use.short : state.words,
        x + 86,
        y + (used > 30 ? 57 : 45),
        15,
        on
          ? state.tone === "good"
            ? "#1d6b45"
            : "#a3142c"
          : use
            ? ENERGY
            : toneInk(state.tone),
        { width: tw },
      );
    });
  });
  if (consumers) {
    // The way of the energy: from the store to everything that lives from it.
    const [sx, sy] = middle(part("capacitor"));
    c.save();
    c.setLineDash([10, 7]);
    c.lineWidth = 2.5;
    c.strokeStyle = rgba(ENERGY, 0.9);
    for (const p of lit.filter((q) => q.kind !== "capacitor.lg")) {
      const [ex, ey] = middle(p),
        now = CONSUMERS.find((u) => u.kind === p.kind)?.now;
      // In a fight the lines to those that take from it right now stand out.
      c.globalAlpha =
        S.state !== "fight" || now === "Filling" || now === "Firing" ? 1 : 0.3;
      c.beginPath();
      c.moveTo(sx, sy);
      c.lineTo(ex, sy);
      c.lineTo(ex, ey);
      c.stroke();
    }
    c.restore();
  }
  return placed;
}
export function drawA(ui: CanvasUI, r: Rect) {
  const railW = 290,
    sideW = Math.min(420, 330 + r.w * 0.02),
    kinds = kindsShown(),
    chosen = kinds.includes(S.kind) ? S.kind : (kinds[0] ?? ""),
    map = {
      x: r.x + railW + 28,
      y: r.y,
      w: r.w - railW - sideW - 60,
      h: r.h - 84,
    };
  rail(
    ui,
    { x: r.x, y: r.y, w: railW, h: r.h },
    Math.min(
      62,
      (r.h - 58) / (GROUPS.length + 1 + (troubled().length ? 1 : 0)),
    ),
  );
  if (S.state === "dark" && S.group === "trouble") {
    const b = { x: map.x, y: map.y, w: map.w, h: 92 };
    mapWithCards(ui, { ...map, y: map.y + 104, h: map.h - 104 }, kinds, chosen);
    fill(ui, b, "#5a1027");
    icon(ui, "warning", b.x + 22, b.y + 24, 44, "#ffffff");
    say(ui, "The ship has no power", b.x + 88, b.y + 16, 28, "#ffffff");
    say(
      ui,
      "Both reactors stand still and the battery is empty. Start one reactor, and the other 57 parts wake up by themselves.",
      b.x + 88,
      b.y + 54,
      17,
      "#ffd9df",
      { width: b.w - 100 },
    );
  } else mapWithCards(ui, map, kinds, chosen);
  const foot = { x: map.x, y: r.y + r.h - 66, w: map.w, h: 66 };
  if (chosen === "capacitor.lg") {
    // Its charge stands at the right already: here is the rule instead.
    fill(ui, foot, "#122152");
    fill(ui, { ...foot, w: 4 }, ENERGY);
    icon(ui, "info", foot.x + 20, foot.y + 18, 30, ENERGY);
    say(
      ui,
      "It gives when the reactors and the battery cannot give enough at once.",
      foot.x + 64,
      foot.y + 13,
      17,
    );
    say(
      ui,
      "It is filled first, with up to 1,000 kW.",
      foot.x + 64,
      foot.y + 37,
      15,
      palette.muted,
    );
  } else capacitorStrip(ui, foot);
  const side = { x: r.x + r.w - sideW, y: r.y, w: sideW, h: r.h };
  if (chosen) about(ui, side, chosen);
  else whole(ui, side);
}
function whole(ui: CanvasUI, r: Rect) {
  say(ui, "The whole ship", r.x, r.y + 8, 24);
  para(
    ui,
    "Choose a group on the left, or press a part on the ship.",
    r.x,
    r.y + 48,
    r.w,
    17,
  );
}
