/** The ship is the map: a group lights up its parts, and a line runs from every part to its card. */
import { textWidth } from "../kit/display/text";
import { drawSearchBox } from "../kit/forms/text-fields";
import { pushControl } from "../kit/data/interaction";
import { local, scrollView } from "../kit/overlays/parts";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  cardsInRow,
  drawShip,
  layCards,
  layWires,
  mapGround,
  onMap,
  placeShip,
  type LitPart,
  type MapSource,
  type Placed,
} from "./map";
import {
  healthWords,
  inTrouble,
  kindsOf,
  kindState,
  ofKind,
  PART_GROUPS,
  partsShown,
  sideFor,
  type Choice,
  type ShipWindowPart,
} from "./model";
import { partMeant, partPanel } from "./part-panel";
import {
  button,
  capacitorStrip,
  choice,
  energy,
  fill,
  fullName,
  GROUP_ICONS,
  icon,
  para,
  partColor,
  partName,
  partPicture,
  say,
  TONE_ICON,
  toneInk,
  type ShipPageInput,
} from "./pieces";
import type { KitIcon } from "../kit/display/icon";

/** What the player looks at now, and the kind that the panel tells about. */
export function chosen({ ship, view }: ShipPageInput) {
  // The last trouble was put right, or the last part of a group is gone: then the whole ship stands there.
  const choice = partsShown(ship.parts, view.choice).length
      ? view.choice
      : "all",
    shown = partsShown(ship.parts, choice, view.search),
    whole = choice === "all" && !view.search.trim(),
    kinds = whole && !view.kind ? [] : kindsOf(shown),
    kind = kinds.includes(view.kind) ? view.kind : (kinds[0] ?? "");
  return { choice, shown, whole, kinds, kind };
}
export function searchField(
  ui: CanvasUI,
  p: ShipPageInput,
  r: Pick<Rect, "x" | "y" | "w">,
) {
  const { view, ship } = p,
    found = kindsOf(partsShown(ship.parts, "all", view.search)).length;
  drawSearchBox(ui, "ship-search", r, {
    value: view.search,
    change: (search) => {
      view.scroll.rail.offset = view.scroll.about.offset = 0;
      p.go({ search, kind: "", id: "", page: 0 });
    },
    placeholder: "Search, e.g. scrap",
    clearable: true,
    results: view.search.trim() ? `${found} found` : undefined,
  });
}
export interface GroupRow {
  id: Choice;
  name: string;
  icon: KitIcon;
  parts: readonly ShipWindowPart[];
}
/** Trouble comes first. A ship without lights has no line for them. */
export function groupRows(parts: readonly ShipWindowPart[]): GroupRow[] {
  const bad = parts.filter(inTrouble);
  return [
    ...(bad.length
      ? [
          {
            id: "trouble" as const,
            name: "Needs attention",
            icon: "warning" as const,
            parts: bad,
          },
        ]
      : []),
    {
      id: "all" as const,
      name: "The whole ship",
      icon: "ship" as const,
      parts,
    },
    ...PART_GROUPS.map(({ id, name }) => ({
      id,
      name,
      icon: GROUP_ICONS[id],
      parts: parts.filter((q) => q.group === id),
    })).filter((g) => g.parts.length),
  ];
}
export function groupRow(
  ui: CanvasUI,
  row: GroupRow,
  r: Rect,
  selected: boolean,
  press: () => void,
  arrow = false,
) {
  const hurt = row.parts.filter(inTrouble).length;
  choice(
    ui,
    `ship-group-${row.id}`,
    `${row.name}, ${row.parts.length} parts${hurt && row.id !== "trouble" ? `, ${hurt} need help` : ""}`,
    r,
    press,
    (r) => {
      const middle = r.y + r.h / 2,
        ink =
          row.id === "trouble"
            ? palette.red
            : selected
              ? palette.text
              : palette.blue;
      let right = r.x + r.w - 14;
      if (arrow) {
        icon(ui, "chevron-right", right - 18, middle - 11, 22, palette.muted);
        right -= 26;
      }
      right -=
        say(
          ui,
          String(row.parts.length),
          right,
          middle - 9,
          17,
          selected ? palette.text : palette.muted,
          { align: "right" },
        ) + 8;
      if (hurt && row.id !== "trouble") {
        icon(ui, "warning", right - 18, middle - 10, 19, palette.red);
        right -= 26;
      }
      icon(ui, row.icon, r.x + 16, middle - 12, 24, ink);
      say(ui, row.name, r.x + 52, middle - 10, 18, palette.text, {
        width: right - r.x - 56,
        least: 13,
      });
    },
    { selected },
  );
}
/** The place without its last words, for a line with little room. */
export const shortPlace = (all: readonly ShipWindowPart[]) =>
  all.length > 1
    ? `${all.length} on this ship`
    : all[0]!.place.replace(/, (above|at) .*/, "");

function rail(ui: CanvasUI, p: ShipPageInput, r: Rect) {
  const { view, ship } = p;
  searchField(ui, p, r);
  const list = { ...r, y: r.y + 58, h: r.h - 58 };
  if (view.search.trim()) {
    const { kinds, kind, shown } = chosen(p);
    scrollView(ui, "ship-found", list, view.scroll.rail, ({ x, y, w }) => {
      const top = y;
      for (const id of kinds) {
        const all = ofKind(shown, id);
        choice(
          ui,
          `ship-found-${id}`,
          fullName(all[0]!),
          { x, y, w, h: 78 },
          () => p.go({ kind: id, id: "" }),
          (at) => {
            partPicture(ui, all[0]!, {
              x: at.x + 10,
              y: at.y + 9,
              w: 60,
              h: 60,
            });
            const h = partName(
              ui,
              fullName(all[0]!),
              at.x + 82,
              at.y + 10,
              at.w - 92,
              16,
            );
            say(
              ui,
              shortPlace(all),
              at.x + 82,
              at.y + 14 + h,
              14,
              palette.muted,
              { width: at.w - 92, least: 12 },
            );
          },
          { selected: id === kind },
        );
        y += 86;
      }
      y +=
        para(
          ui,
          kinds.length
            ? "The search also knows what a part does. Try scrap, crate or beam."
            : "No part of this ship fits. The search also knows what a part does: try scrap, crate or beam.",
          x,
          y + 6,
          w,
          15,
        ) + 12;
      return y - top;
    });
    return;
  }
  const rows = groupRows(ship.parts),
    now = chosen(p).choice,
    step = Math.max(42, Math.min(62, list.h / rows.length));
  scrollView(ui, "ship-groups", list, view.scroll.rail, ({ x, y, w }) => {
    rows.forEach((row, i) =>
      groupRow(
        ui,
        row,
        { x, y: y + i * step, w, h: step - 5 },
        now === row.id,
        () => {
          view.scroll.about.offset = 0;
          p.go({ choice: row.id, kind: "", id: "", page: 0 });
        },
      ),
    );
    return rows.length * step - 5;
  });
}

/** One small mark for each part: how many there are, and which one is hurt. */
function marks(
  ui: CanvasUI,
  all: readonly ShipWindowPart[],
  x: number,
  y: number,
) {
  if (all.length < 2 || all.length > 8) return 0;
  all.forEach((part, i) => {
    const r = { x: x + i * 14, y, w: 10, h: 10 };
    if (part.tone === "good") return fill(ui, r, toneInk(part.tone));
    ui.ctx.strokeStyle = toneInk(part.tone);
    ui.ctx.lineWidth = 2;
    ui.ctx.strokeRect(r.x + 1, r.y + 1, 8, 8);
  });
  return all.length * 14 + 6;
}
function card(
  ui: CanvasUI,
  p: ShipPageInput,
  all: readonly ShipWindowPart[],
  r: Rect,
  selected: boolean,
) {
  const [first] = all,
    state = kindState(all);
  choice(
    ui,
    `ship-kind-${first!.kind}`,
    `${fullName(first!)}, ${state.words}. ${first!.does}`,
    r,
    () => {
      p.view.scroll.about.offset = 0;
      p.go({ kind: first!.kind, id: "" });
    },
    (r) => {
      const size = r.w < 230 ? 48 : 72,
        x = r.x + size + 16,
        w = r.w - size - 26,
        mark = TONE_ICON[state.tone];
      partPicture(ui, first!, { x: r.x + 8, y: r.y + 10, w: size, h: size });
      const high = partName(ui, first!.name, x, r.y + 9, w, 16),
        y = r.y + 12 + high;
      // Words before marks where there is room for one of them.
      let used =
        textWidth(ui, state.words, 15) + all.length * 14 + 30 <= w
          ? marks(ui, all, x, y + 4)
          : 0;
      if (mark) {
        icon(ui, mark, x + used, y, 17, toneInk(state.tone));
        used += 22;
      }
      say(ui, state.words, x + used, y, 15, toneInk(state.tone), {
        width: w - used,
        least: 12,
      });
      // The whole sentence or none of it: the panel at the right says it too.
      const lines = Math.floor((r.y + r.h - y - 26) / 18),
        fits = [first!.does, shortPlace(all)].find(
          (words) => ui.wrap(words, w, 14, "label").length <= lines,
        );
      if (fits) para(ui, fits, x, y + 22, w, 14, palette.muted, lines);
    },
    { selected },
  );
}
/** The name of what the pointer is on, beside it and never over it. */
function nameTag(ui: CanvasUI, r: Rect, box: Rect, words: string) {
  const w = Math.min(r.w, textWidth(ui, words, 15) + 24),
    x = Math.max(r.x, Math.min(r.x + r.w - w, box.x + box.w / 2 - w / 2)),
    y = box.y - 36 < r.y ? box.y + box.h + 8 : box.y - 36;
  fill(ui, { x, y, w, h: 28 }, mapGround());
  ui.ctx.strokeStyle = palette.blue;
  ui.ctx.lineWidth = 1;
  ui.ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 27);
  say(ui, words, x + w / 2, y + 6, 15, palette.text, {
    align: "center",
    width: w - 12,
    least: 11,
  });
}
/** Every part can be pressed on the ship itself. */
export function partHits(
  ui: CanvasUI,
  p: ShipPageInput,
  parts: readonly ShipWindowPart[],
  placed: Placed,
  r: Rect,
) {
  // Small ones lie on large ones, so they come last.
  const boxes = parts
    .map((part) => ({ part, box: placed.box(part) }))
    .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  for (const { part, box } of boxes) {
    const id = `ship-map-${part.id}`,
      rect = {
        x: Math.max(r.x, Math.min(box.x, box.x + box.w / 2 - 9)),
        y: Math.max(r.y, Math.min(box.y, box.y + box.h / 2 - 9)),
        w: Math.max(18, box.w),
        h: Math.max(18, box.h),
      };
    pushControl(ui, {
      id,
      label: `${fullName(part)}, ${part.place}, ${part.state}`,
      rect,
      skipTab: true,
      action: () => {
        p.view.scroll.about.offset = 0;
        p.go({
          tab: "Systems",
          search: "",
          choice:
            p.view.choice === "trouble" && inTrouble(part)
              ? "trouble"
              : part.group,
          kind: part.kind,
          id: part.id,
          page: 0,
        });
      },
    });
  }
  const over = [...boxes]
    .reverse()
    .find(
      ({ part }) =>
        ui.hover === `ship-map-${part.id}` ||
        (ui.keyboard && ui.focus === `ship-map-${part.id}`),
    );
  return over && (() => nameTag(ui, r, over.box, fullName(over.part)));
}
/** Bow and sides by name, round the ship and never on it. Behind the stern no line crosses them. */
export function directions(
  ui: CanvasUI,
  { frame }: Placed,
  left: number,
  /** Lines may run here. */
  ground = false,
) {
  const { x, y, w, h } = frame,
    name = (words: string, x: number, y: number, right = false) => {
      const long = textWidth(ui, words, 14);
      if (ground)
        fill(
          ui,
          { x: (right ? x - long : x) - 4, y: y - 2, w: long + 8, h: 19 },
          mapGround(),
        );
      say(ui, words, x, y, 14, palette.muted, {
        align: right ? "right" : "left",
      });
    },
    behind = x - left > textWidth(ui, "Starboard side", 14) + 14,
    at = behind ? x - 10 : x;
  name("Port side", at, behind ? y : y - 20, behind);
  name("Starboard side", at, behind ? y + h - 14 : y + h + 5, behind);
  name("Bow", x + w + 6, y + h / 2 - 8);
}

function mapWithCards(ui: CanvasUI, p: ShipPageInput, r: Rect) {
  const { view, ship } = p,
    { shown, whole, kinds, kind } = chosen(p),
    bare = whole && !view.kind,
    cardH = r.h > 620 ? 116 : 98,
    gap = 30,
    cap = 2 * cardsInRow(r.w),
    // A card of the last place leads on to those that found no room.
    paged = kinds.length > cap,
    pages = paged ? Math.ceil(kinds.length / cap) : 1,
    page = paged ? view.page % pages : 0,
    now = kinds.slice(page * cap, (page + 1) * cap),
    side = sideFor(bare ? [] : shown),
    long = Math.min(2600, Math.round(r.w * 2)),
    source: MapSource = { plan: p.flight.plan, picture: p.picture(long) },
    at = bare
      ? { x: r.x + 10, y: r.y + 24, w: r.w - 54, h: r.h - 48 }
      : {
          x: r.x + 10,
          y: r.y + cardH + gap,
          w: r.w - 54,
          h: r.h - 2 * (cardH + gap),
        },
    placed = placeShip(source, at);
  const meant = partMeant(ofKind(shown, kind), view.id),
    colored = (part: ShipWindowPart) =>
      partColor(
        part,
        part.kind.startsWith("capacitor.") ? energy() : undefined,
      ),
    lit: LitPart[] | undefined = bare
      ? undefined
      : shown.map((part) => ({
          part,
          color: colored(part),
          strong: part.kind === kind,
        }));
  drawShip(
    ui,
    "ship-map",
    { x: r.x, y: at.y - 24, w: r.w, h: at.h + 48 },
    source,
    { side, lit },
    placed,
  );
  const tag = partHits(ui, p, bare ? ship.parts : shown, placed, r);
  const cards = now.map((id) => {
    const all = ofKind(shown, id),
      spots = all.map((part) => placed.spot(part));
    return {
      id,
      all,
      x: spots.reduce((s, q) => s + q[0], 0) / spots.length,
      y: spots.reduce((s, q) => s + q[1], 0) / spots.length,
    };
  });
  const middle = r.y + r.h / 2,
    // Low cards are wide ones, so that the sentence still has room.
    places = layCards(r, cards, cardH, 12, cardH < 110 ? 400 : 300);
  const c = ui.ctx;
  const wires = places.flatMap(({ item, rect, low, level }) => {
    // Those beyond the middle light up without a line, or lines would cross the whole ship.
    const near =
      item.id === kind && item.all.length <= 4
        ? item.all
        : item.all.filter((q) => placed.spot(q)[1] > middle === low);
    return (near.length ? near : item.all).map((part) => ({
      ...{ item, part, card: rect, low, level },
      end: placed.spot(part),
      box: placed.box(part),
    }));
  });
  // Also those whose card is on another page are lit.
  const others = shown
    .filter((part) => !wires.some((wire) => wire.part === part))
    .map((part) => placed.box(part));
  const kept = local(ui, "ship-wires", () => ({
      key: "",
      paths: [] as ReturnType<typeof layWires>,
    })),
    key = JSON.stringify([wires.map((w) => [w.card, w.end, w.box]), others]);
  if (kept.key !== key)
    Object.assign(kept, { key, paths: layWires(wires, others) });
  kept.paths.forEach((path, i) => {
    const { item, part, end } = wires[i]!,
      on = item.id === kind,
      strong = on && (part === meant || item.all.length === 1);
    c.save();
    c.globalAlpha = on || !kind ? 1 : 0.7;
    c.strokeStyle = c.fillStyle = colored(part);
    c.lineWidth = strong ? 2.5 : 1.5;
    c.beginPath();
    path.forEach(([x, y], n) => (n ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
    c.beginPath();
    c.arc(...end, strong ? 6 : 4, 0, 7);
    c.fill();
    c.restore();
  });
  // Over the lines, on a ground of their own.
  directions(ui, placed, r.x, wires.length > 0);
  for (const { item, rect } of places)
    card(ui, p, item.all, rect, item.id === kind);
  if (paged)
    button(
      ui,
      "ship-more-kinds",
      `Kinds ${page * cap + 1} to ${Math.min(kinds.length, (page + 1) * cap)} of ${kinds.length}`,
      { x: r.x + r.w - 214, y: middle - 20, w: 210, h: 40 },
      () => p.go({ page: (page + 1) % pages }),
      { trailingIcon: "chevron-right", fontSize: 15 },
    );
  tag?.();
}
export function drawSystems(ui: CanvasUI, r: Rect, p: ShipPageInput) {
  const narrow = r.w < 1200,
    railW = narrow ? 230 : 290,
    sideW = narrow ? 290 : Math.min(430, 340 + r.w * 0.02),
    cap = p.ship.capacitor,
    foot = cap && r.h > 460 ? 84 : 0,
    map = {
      x: r.x + railW + 24,
      y: r.y,
      w: r.w - railW - sideW - 52,
      h: r.h - foot,
    };
  rail(ui, p, { x: r.x, y: r.y, w: railW, h: r.h });
  onMap(ui, () => mapWithCards(ui, p, map), map);
  if (cap && foot)
    capacitorStrip(
      ui,
      cap,
      { x: map.x, y: r.y + r.h - 66, w: map.w, h: 66 },
      () => p.go({ tab: "Power" }),
    );
  const side = { x: r.x + r.w - sideW, y: r.y, w: sideW, h: r.h },
    { shown, kind } = chosen(p);
  if (kind) return partPanel(ui, p, ofKind(shown, kind), side);
  say(ui, "The whole ship", side.x, side.y + 6, 24);
  const health = healthWords(p.ship.parts);
  let y = side.y + 44;
  y +=
    para(
      ui,
      health.words,
      side.x,
      y,
      side.w,
      18,
      health.bad ? palette.gold : health.known ? palette.green : palette.muted,
    ) + 12;
  para(
    ui,
    "Choose a group on the left, or press a part on the ship.",
    side.x,
    y,
    side.w,
    17,
  );
}
