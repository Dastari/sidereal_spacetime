/** A briefing on a wall: a map with a few places and at most three facts, for whoever
 * has read it. Everybody else sees what kind of screen it is, and that it can be read. */
import type {
  BriefingFace,
  BriefingKind,
  BriefingMap,
  BriefingMark,
  BriefingReading,
} from "@sidereal/content/screen-briefings";
import type { KitIcon } from "../../kit/display/icon";
import { drawText, textWidth } from "../../kit/display/text";
import type { Rect } from "../../layout";
import { type CanvasUI, palette, rgba } from "../../toolkit";
import { uiTheme } from "@sidereal/ui/theme";
import { drawArt, type ScreenKeyButton, type ScreenSheet } from "../sheet";
import type { ScreenSource } from "../sheet-view";

export const BRIEFING_KINDS: Readonly<
  Record<BriefingKind, { readonly title: string; readonly icon: KitIcon }>
> = {
  shipping: { title: "Shipping", icon: "freighter" },
  pirates: { title: "Pirates", icon: "warning" },
  lost: { title: "Lost ships", icon: "search" },
  security: { title: "Security", icon: "shield" },
  schedule: { title: "Work plan", icon: "clipboard" },
};
const MARKS: Readonly<
  Record<BriefingMark, { icon: KitIcon; color(): string }>
> = {
  station: { icon: "home", color: () => palette.blue },
  gate: { icon: "jump-gate", color: () => palette.blue },
  ship: { icon: "ship", color: () => palette.text },
  lost: { icon: "search", color: () => palette.gold },
  danger: { icon: "warning", color: () => palette.red },
  area: { icon: "search", color: () => palette.gold },
};

const ORDER: readonly BriefingMark[] = [
  "danger",
  "area",
  "lost",
  "station",
  "gate",
  "ship",
];

/** The map: a few thick lines and large signs. Names stand where they have room. */
export function drawBriefingMap(
  ui: CanvasUI,
  r: Rect,
  map: BriefingMap,
  /** From the room only the most important place has a name. */
  names = Infinity,
) {
  const c = ui.ctx,
    size = Math.min(r.w, r.h),
    least = ui.screen?.least ?? 14,
    mark = Math.max(11, Math.min(34, size * 0.17)),
    // The signs stay whole at the edge.
    [px, py] = [mark * 0.7, mark * 0.7],
    place = ([x, y]: readonly [number, number]) =>
      [r.x + px + x * (r.w - 2 * px), r.y + py + y * (r.h - 2 * py)] as const;
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
  c.fillStyle = uiTheme.surface.inset;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = rgba(palette.blue, 0.28);
  c.lineWidth = 1.5;
  c.beginPath();
  const step = size / 3;
  for (let x = r.x + step / 2; x < r.x + r.w; x += step) {
    c.moveTo(x, r.y);
    c.lineTo(x, r.y + r.h);
  }
  for (let y = r.y + step / 2; y < r.y + r.h; y += step) {
    c.moveTo(r.x, y);
    c.lineTo(r.x + r.w, y);
  }
  c.stroke();
  for (const { mark: kind, at, radius } of map.places) {
    if (!radius) continue;
    const [x, y] = place(at),
      color = MARKS[kind].color();
    c.fillStyle = rgba(color, 0.24);
    c.strokeStyle = color;
    c.lineWidth = Math.max(2, mark * 0.09);
    c.setLineDash([mark * 0.4, mark * 0.25]);
    c.beginPath();
    c.arc(x, y, radius * Math.min(r.w, r.h * 1.5), 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }
  c.setLineDash([]);
  c.strokeStyle = palette.blue;
  c.lineWidth = Math.max(2, mark * 0.13);
  c.lineJoin = "round";
  for (const route of map.routes) {
    c.beginPath();
    route.forEach((point, i) => c[i ? "lineTo" : "moveTo"](...place(point)));
    c.stroke();
  }
  // Signs before names, so that no name takes the room of a sign. On a small glass
  // the less important ones make room.
  const taken: Rect[] = [];
  const over = (a: Rect, b: Rect) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const shown = ORDER.flatMap((kind) =>
    map.places.filter((p) => p.mark === kind),
  ).filter(({ at, mark: kind }) => {
    const [x, y] = place(at),
      box = { x: x - mark / 2, y: y - mark / 2, w: mark, h: mark };
    if (taken.some((t) => over(t, box))) return false;
    taken.push(box);
    c.fillStyle = uiTheme.surface.inset;
    c.beginPath();
    c.arc(x, y, mark * 0.68, 0, Math.PI * 2);
    c.fill();
    drawArt(ui, box, MARKS[kind].icon, MARKS[kind].color());
    return true;
  });
  for (const { at, label } of shown.slice(0, names)) {
    if (!label) continue;
    const w = textWidth(ui, label, least),
      [x, y] = place(at),
      spot = [
        { x: x + mark * 0.75, y: y - least / 2 },
        { x: x - mark * 0.75 - w, y: y - least / 2 },
        { x: x - w / 2, y: y + mark * 0.7 },
        { x: x - w / 2, y: y - mark * 0.7 - least },
      ]
        .map((p) => ({ ...p, w, h: least }))
        .find(
          (b) =>
            b.x >= r.x + 2 &&
            b.x + b.w <= r.x + r.w - 2 &&
            b.y >= r.y &&
            b.y + b.h <= r.y + r.h &&
            !taken.some((t) => over(t, b)),
        );
    if (!spot) continue;
    taken.push(spot);
    c.fillStyle = uiTheme.surface.inset;
    c.fillRect(spot.x - 2, spot.y - 1, spot.w + 4, spot.h + 2);
    drawText(ui, label, spot.x, spot.y, { size: least, color: palette.text });
  }
  c.restore();
}

export function createBriefingSource(
  face: BriefingFace,
  p: {
    readonly reading: () => BriefingReading;
    /** Begins to read. The server checks distance and rights. */
    readonly read: () => void;
    /** Undefined when the screen teaches no place. */
    readonly showOnMap?: () => (() => void) | undefined;
    readonly change: () => void;
  },
): ScreenSource {
  const { title, icon } = BRIEFING_KINDS[face.kind];
  let noteOpen = false;
  const back = () => {
    if (!noteOpen) return false;
    noteOpen = false;
    p.change();
    return true;
  };
  function read(
    b: Extract<BriefingReading, { state: "read" }>["briefing"],
  ): ScreenSheet {
    const onMap = p.showOnMap?.(),
      again: ScreenKeyButton = {
        id: "again",
        label: "Read again",
        icon: "refresh",
        run: p.read,
      },
      map: ScreenKeyButton[] = onMap
        ? [
            {
              id: "map",
              label: "On the map",
              icon: "map-pin",
              variant: "primary",
              run: onMap,
            },
          ]
        : [];
    if (noteOpen)
      return {
        ...{ id: "note", title, icon, back, text: b.note },
        ...{ headline: b.headline, headlineTone: b.tone, picture: icon },
        keys: [again, ...map],
      };
    return {
      ...{ id: "briefing", title, icon },
      headline: b.headline,
      headlineTone: b.tone,
      picture: b.map
        ? (ui: CanvasUI, r: Rect) => drawBriefingMap(ui, r, b.map!)
        : icon,
      tiles: b.facts.map((f, i) => ({ id: "fact-" + i, ...f })),
      keys: [
        ...(b.note
          ? [
              {
                ...{ id: "note", label: "More", icon: "file-text" as const },
                run: () => {
                  noteOpen = true;
                  p.change();
                },
              },
            ]
          : [again]),
        ...map,
      ],
    };
  }
  return {
    back,
    wake: () => (p.reading().state === "reading" ? 200 : undefined),
    sheet() {
      const now = p.reading();
      if (now.state === "read") return read(now.briefing);
      const reading = now.state === "reading";
      return {
        ...{ id: "unread", title, icon },
        figure: {
          ...{ art: icon, value: reading ? "Reading" : title },
          label: reading ? "Stay in front of it" : "Not read yet",
          ...(reading && { share: now.share }),
        },
        keys: reading
          ? []
          : [
              {
                id: "read",
                label: "Read",
                icon: "eye",
                variant: "primary",
                run: p.read,
              },
            ],
      };
    },
    room() {
      const now = p.reading();
      if (now.state !== "read") return { title, icon };
      const { map, tone, facts } = now.briefing,
        first = facts[0];
      return {
        ...{ title, icon, tone },
        ...(map && { picture: (ui, r) => drawBriefingMap(ui, r, map, 1) }),
        ...(first && { value: first.value, word: first.label, together: true }),
      };
    },
  };
}
