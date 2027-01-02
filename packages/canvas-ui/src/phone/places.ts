import type { MapArea, MapPoint } from "../kit/data/map-view";
import { drawButton } from "../kit/display/button";
import { drawText, nameText } from "../kit/display/text";
import { local, scrollState, scrollView } from "../kit/overlays/parts";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";

/** The station's rooms are rectangles. Keep only selectable rooms visible on
 * this deck, nearest first. The camera scale is metres per logical pixel. */
export function roomsAt(
  areas: readonly MapArea[],
  [x, y]: MapPoint,
  scale: number,
) {
  const hits: { area: MapArea; distance: number }[] = [];
  for (const area of areas) {
    if (!area.press || area.shown === 0) continue;
    const loop = area.loops[0];
    if (!loop?.[0] || !loop[2]) continue;
    const [x0, y0] = loop[0],
      [x1, y1] = loop[2];
    const dx = Math.max(x0 - x, 0, x - x1),
      dy = Math.max(y0 - y, 0, y - y1);
    if (Math.max(dx, dy) <= 24 * scale)
      hits.push({ area, distance: Math.hypot(dx, dy) });
  }
  return hits.sort((a, b) => a.distance - b.distance).map((h) => h.area);
}
export function roomChoices(
  ui: CanvasUI,
  r: Rect,
  rooms: readonly MapArea[],
  choose: (id?: string) => void,
) {
  const nav = local(ui, "station-nearby", () => ({
    rooms,
    scroll: scrollState(),
  }));
  if (nav.rooms !== rooms) {
    nav.rooms = rooms;
    nav.scroll = scrollState();
  }
  drawButton(
    ui,
    "station-cancel",
    "Map",
    { ...r, w: 104, h: 48 },
    () => choose(),
    { icon: "map-pin" },
  );
  drawText(ui, "Choose a room", r.x + 116, r.y + 13, {
    size: 18,
    width: r.w - 116,
  });
  scrollView(
    ui,
    "station-nearby-list",
    { ...r, y: r.y + 56, h: r.h - 56 },
    nav.scroll,
    (row) => {
      rooms.forEach((a, i) =>
        drawButton(
          ui,
          "station-pick-" + a.id,
          nameText(a.label ?? a.name ?? a.id),
          { ...row, y: row.y + 56 * i, h: 48 },
          () => choose(a.id),
          { align: "start", fontSize: 16 },
        ),
      );
      return rooms.length * 56;
    },
  );
}
export function decks(
  ui: CanvasUI,
  r: Rect,
  /** Nothing stands for all of them at once. */
  values: readonly (number | undefined)[],
  shown: number | undefined,
  change: (d: number | undefined) => void,
) {
  const name = (d: number | undefined, long: boolean) =>
    d === undefined
      ? long
        ? "All decks"
        : "All"
      : long
        ? "Deck " + d
        : `${d}`;
  const w = (r.w + 8) / values.length - 8;
  if (w >= 48) {
    values.forEach((d, i) =>
      drawButton(
        ui,
        "station-map-deck-" + (d ?? "all"),
        name(d, w >= 76),
        { ...r, x: r.x + i * (w + 8), w, h: 48 },
        () => change(d),
        { selected: d === shown, fontSize: 15, description: name(d, true) },
      ),
    );
    return;
  }
  const pos = values.indexOf(shown);
  for (const dir of [-1, 1]) {
    const at = pos + dir,
      none = at < 0 || at >= values.length;
    drawButton(
      ui,
      "station-map-step-" + dir,
      dir < 0 ? "↑" : "↓",
      { x: r.x + (dir < 0 ? 0 : r.w - 48), y: r.y, w: 48, h: 48 },
      () => {
        if (!none) change(values[at]);
      },
      {
        disabled: none,
        description: dir < 0 ? "Higher deck" : "Lower deck",
      },
    );
  }
  drawText(ui, name(shown, r.w > 190), r.x + r.w / 2, r.y + 14, {
    align: "center",
    size: 16,
    width: r.w - 100,
  });
}
