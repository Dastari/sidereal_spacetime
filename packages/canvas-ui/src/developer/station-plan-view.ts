/**
 * Interactive station floor-plan stage for Developer Mode (#876).
 * Reuses the game's existing `deckScene` (district colours, doors, lifts, berths)
 * and `createMapView` (zoom, drag/pan, 1 m grid, zoom/fit tools), adding:
 * - clickable rooms (public & staff), doors, and fixture marks;
 * - selected room highlight + 1 m grid edge dragging with live rule checks;
 * - plain-word refusal notices when a move is disallowed.
 */
import type {
  StationPlan,
  StationRect,
  StationWing,
} from "@sidereal/content/station-plan";
import {
  stationFixtureSize,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { drawSegmented } from "../kit/choices/toggles";
import { clamp, pushControl } from "../kit/data/interaction";
import {
  createMapView,
  type MapArea,
  type MapFrame,
  type MapLine,
  type MapScene,
} from "../kit/data/map-view";
import { drawIconButton } from "../kit/display/button";
import { drawIcon } from "../kit/display/icon";
import {
  alpha,
  chamfer,
  clampLines,
  drawText,
  textWidth,
} from "../kit/display/text";
import type { Rect } from "../layout";
import { deckScene } from "../station-map";
import { palette, type CanvasUI } from "../toolkit";
import {
  createStationFurnitureView,
  type StationFurnitureProps,
  type StationPlacingProps,
} from "./station-furniture-view";

export type StationPlanPick =
  | { readonly kind: "room"; readonly id: string }
  | { readonly kind: "door"; readonly id: string }
  | { readonly kind: "fixture"; readonly id: string }
  /** A piece of furniture, by its number in the room `id`. */
  | { readonly kind: "piece"; readonly id: string; readonly piece: number };

export interface StationPlanViewProps {
  readonly plan: StationPlan;
  readonly selected?: StationPlanPick;
  readonly editable?: boolean;
  /** Compact summary shown beside the deck buttons when space allows. */
  readonly summary?: string;
  /** Plain-word refusal reason from a disallowed edge drag. */
  readonly refusal?: string;
  readonly onClearRefusal?: () => void;
  readonly onSelect: (pick: StationPlanPick) => void;
  /** Live rule check during an edge drag; returns plain-word reason if disallowed. */
  readonly checkResize?: (
    roomId: string,
    rect: StationRect,
  ) => string | undefined;
  /** Called on drop when an edge drag changes the room rectangle on the 1 m grid. */
  readonly onResizeRoom?: (roomId: string, rect: StationRect) => void;
  /** The furniture of the room somebody works in. */
  readonly furniture?: StationFurnitureProps;
  /** What a wing is called. Left out: by its id. */
  readonly wingName?: (id: string) => string;
  /** Something is about to be put down. Nothing else can be pressed until then. */
  readonly placing?: StationPlacingProps;
}

type EdgeSide = "w" | "e" | "s" | "n";

interface EdgeDragState {
  readonly roomId: string;
  readonly side: EdgeSide;
  readonly startRect: StationRect;
  accumPx: number;
  scaleAtDrag: number;
}

const isServiceFixtureKind = (kind: string) =>
  kind === "power-console" || kind.startsWith("equipment:");

function candidateRectOf(drag: EdgeDragState): StationRect {
  const [x0, y0, x1, y1] = drag.startRect;
  const horizontal = drag.side === "w" || drag.side === "e";
  const rawM = (horizontal ? drag.accumPx : -drag.accumPx) * drag.scaleAtDrag;
  const deltaM = Math.round(rawM);
  if (drag.side === "w") return [x0 + deltaM, y0, x1, y1];
  if (drag.side === "e") return [x0, y0, x1 + deltaM, y1];
  if (drag.side === "s") return [x0, y0 + deltaM, x1, y1];
  return [x0, y0, x1, y1 + deltaM];
}

function rectsEqual(a: StationRect, b: StationRect): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function selectedDeckWing(
  plan: StationPlan,
  pick: StationPlanPick | undefined,
): { wing: string; deck: number } | undefined {
  if (!pick) return undefined;
  if (pick.kind === "room" || pick.kind === "piece") {
    const r = plan.rooms.find((x) => x.id === pick.id);
    return r ? { wing: r.wing, deck: r.deck } : undefined;
  }
  if (pick.kind === "door") {
    const d = plan.doors.find((x) => x.id === pick.id);
    return d ? { wing: d.wing, deck: d.deck } : undefined;
  }
  const f = plan.fixtures.find((x) => x.id === pick.id);
  return f ? { wing: f.wing, deck: f.deck } : undefined;
}

/** The rooms of the other wings on a deck as outlines, the way they stand
 * beside this wing: so a turn of a wing is seen. */
function otherWings(
  plan: StationPlan,
  wing: StationWing,
  deck: number,
): MapLine[] {
  return plan.rooms.flatMap((room) => {
    const own = plan.wings.find((w) => w.id === room.wing);
    if (!own || own === wing || room.deck !== deck || room.kind === "void")
      return [];
    const [x0, y0, x1, y1] = room.rect;
    return {
      id: `beside-${room.id}`,
      look: "under",
      color: alpha(palette.muted, 0.6),
      points: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ].map(([x, y]) => stationToWing(wing, wingToStation(own, [x!, y!]))),
    };
  });
}

/** What "show all" fits: the wing, and of the others what stands within 16 m,
 * so a small wing stays large enough to work in. */
const around = (
  [x0, y0, x1, y1]: StationRect,
  lines: readonly MapLine[],
): StationRect => {
  const near = 16,
    at = lines.flatMap(({ points }) => points),
    x = at.map((p) => clamp(p[0], x0 - near, x1 + near)),
    y = at.map((p) => clamp(p[1], y0 - near, y1 + near));
  return [
    Math.min(x0, ...x),
    Math.min(y0, ...y),
    Math.max(x1, ...x),
    Math.max(y1, ...y),
  ];
};

export function createDeveloperStationPlanView(ui: CanvasUI, id: string) {
  const view = createMapView(ui, `${id}-map`, {
    label: "Station floor plan",
    limits: [0.04, 4],
    margin: [34, 24],
    side: 44,
    areaId: (room) => `${id}-room-${room}`,
  });

  const furniture = createStationFurnitureView(ui, id);
  // What was asked for, and what the last frame showed. While a change is on
  // its way the plan can lack the wing for a frame; the choice stays.
  let currentWing = "";
  let currentDeck: number | undefined;
  let shownWing = "";
  let deckInView: number | undefined;
  let lastPlanId = "";
  let lastPickKey = "";
  let drag: EdgeDragState | undefined;
  let shown: string | undefined;

  return {
    get deck() {
      return deckInView;
    },
    get wing() {
      return shownWing;
    },
    /** So many metres a pointer is off by, at this zoom. */
    get near() {
      return clamp(Math.round(view.camera.scale * 14), 1, 9);
    },
    fit: () => view.fit(),
    /** Shows a room as large as it fits. The next frame knows how large the map is. */
    show(room: string) {
      shown = room;
      ui.invalidate();
    },
    draw(r: Rect, p: StationPlanViewProps) {
      const { plan, selected } = p;
      const wings = plan.wings;
      if (!wings.length || r.w < 60 || r.h < 60) return;

      // Follow plan changes or explicit external selection onto its wing & deck.
      const pickKey = selected ? `${selected.kind}:${selected.id}` : "";
      if (plan.id !== lastPlanId) {
        lastPlanId = plan.id;
        currentWing = wings[0]!.id;
        currentDeck = undefined;
        lastPickKey = "";
        drag = undefined;
        view.fit();
      }
      if (pickKey && pickKey !== lastPickKey) {
        const target = selectedDeckWing(plan, selected);
        if (target) {
          lastPickKey = pickKey;
          if (target.wing !== currentWing) {
            currentWing = target.wing;
            view.fit();
          }
          currentDeck = target.deck;
        }
      }

      const activeWing = wings.find((w) => w.id === currentWing) ?? wings[0]!;
      shownWing = activeWing.id;

      const decks = [
        ...new Set(
          plan.rooms
            .filter((rm) => rm.wing === activeWing.id)
            .map((rm) => rm.deck),
        ),
      ].sort((a, b) => b - a);
      const shownDeck =
        currentDeck !== undefined && decks.includes(currentDeck)
          ? currentDeck
          : (decks.at(-1) ?? activeWing.decks[0] ?? 1);
      deckInView = shownDeck;

      // Top bar: deck switcher (+ wing switcher if multi-wing) + compact summary
      const barH = 32;
      const barY = r.y;
      const deckW = Math.min(
        Math.max(150, decks.length * 78),
        Math.floor(r.w * (wings.length > 1 ? 0.54 : 0.68)),
      );
      if (decks.length > 0) {
        drawSegmented(
          ui,
          `${id}-deck`,
          { x: r.x, y: barY, w: deckW, h: barH },
          {
            label: "Deck",
            value: String(shownDeck),
            options: decks.map((d) => ({
              value: String(d),
              label: `Deck ${d}`,
            })),
            change: (value) => {
              currentDeck = Number(value);
              drag = undefined;
              ui.invalidate();
            },
          },
        );
      }

      let rightStart = r.x + deckW + 10;
      if (wings.length > 1) {
        const wingW = Math.min(180, Math.max(96, r.x + r.w - rightStart));
        drawSegmented(
          ui,
          `${id}-wing`,
          { x: rightStart, y: barY, w: wingW, h: barH },
          {
            label: "Wing",
            value: activeWing.id,
            options: wings.map((w) => ({
              value: w.id,
              label:
                p.wingName?.(w.id) ??
                (w.id[0] ? w.id[0].toUpperCase() + w.id.slice(1) : w.id),
            })),
            change: (value) => {
              currentWing = value;
              currentDeck = undefined;
              drag = undefined;
              view.fit();
              ui.invalidate();
            },
          },
        );
        rightStart += wingW + 10;
      }

      const rightW = r.x + r.w - rightStart;
      if (rightW >= 180 && r.h >= 240 && p.summary) {
        const line = clampLines(ui, p.summary, rightW, 1, 12).lines[0] ?? "";
        const lw = textWidth(ui, line, 12);
        drawText(ui, line, r.x + r.w - lw, barY + 9, {
          size: 12,
          color: palette.muted,
          width: rightW,
        });
      }

      // Build developer map scene on top of the game's shared `deckScene`.
      const base = deckScene(plan, activeWing.id, shownDeck, {
        secrets: true,
      });
      const districtColor = new Map(
        plan.districts.map((d) => [d.id, d.color] as const),
      );
      const roomById = new Map(plan.rooms.map((rm) => [rm.id, rm] as const));
      const areas: MapArea[] = base.areas.map((a) => {
        const room = roomById.get(a.id);
        return {
          ...a,
          color:
            a.color ?? (room ? districtColor.get(room.district) : undefined),
          press: !p.placing,
        };
      });
      const metre = 1 / view.camera.scale;
      const markSize = clamp(4 * metre, 14, 22);
      const others = otherWings(plan, activeWing, shownDeck);
      const scene: MapScene = {
        ...base,
        bounds: around(base.bounds, others),
        lines: [...others, ...base.lines],
        grid: 1,
        areas,
        marks: base.marks.map((m) => ({
          ...m,
          ...(m.icon ? { size: markSize } : {}),
          ...(p.placing ? { press: false } : {}),
        })),
      };

      const mapRect: Rect = {
        x: r.x,
        y: r.y + barH + 8,
        w: r.w,
        h: Math.max(80, r.h - barH - 8),
      };

      const deckDoors = plan.doors.filter(
        (d) => d.wing === activeWing.id && d.deck === shownDeck,
      );
      const deckFixtures = plan.fixtures.filter(
        (f) => f.wing === activeWing.id && f.deck === shownDeck,
      );

      let liveDragRefusal: string | undefined;

      if (shown) {
        const rect = roomById.get(shown)?.rect;
        shown = undefined;
        if (rect)
          view.focus(
            [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2],
            Math.max(
              (rect[2] - rect[0] + 3) / mapRect.w,
              (rect[3] - rect[1] + 3) / mapRect.h,
            ),
          );
      }

      view.draw(mapRect, scene, {
        selected:
          selected?.kind === "room" || selected?.kind === "piece"
            ? selected.id
            : undefined,
        onPlace: p.placing?.place,
        onSelect: (roomId) => {
          p.onClearRefusal?.();
          p.onSelect({ kind: "room", id: roomId });
        },
        over: (frame: MapFrame) => {
          const c = ui.ctx;
          if (p.furniture) {
            const { room } = p.furniture;
            liveDragRefusal = furniture.furniture(
              frame,
              p.placing
                ? { ...p.furniture, check: undefined, selected: undefined }
                : p.furniture,
              (piece) => {
                p.onClearRefusal?.();
                p.onSelect({ kind: "piece", id: room, piece });
              },
            );
          }
          if (p.placing) {
            liveDragRefusal = furniture.placing(frame, p.placing);
            return;
          }

          // 1. Selected room highlight + draggable 1 m grid edges (draft only)
          if (selected?.kind === "room") {
            const room = roomById.get(selected.id);
            if (
              room &&
              room.wing === activeWing.id &&
              room.deck === shownDeck
            ) {
              const activeDrag =
                drag && drag.roomId === room.id ? drag : undefined;
              const previewRect = activeDrag
                ? candidateRectOf(activeDrag)
                : room.rect;
              const dragChanged =
                !!activeDrag && !rectsEqual(previewRect, room.rect);
              if (dragChanged && p.checkResize) {
                liveDragRefusal = p.checkResize(room.id, previewRect);
              }

              const [px0, py1] = frame.pixel([room.rect[0], room.rect[3]]);
              const [px1, py0] = frame.pixel([room.rect[2], room.rect[1]]);
              const rw = px1 - px0;
              const rh = py0 - py1;

              // Crisp bright selection frame
              c.save();
              c.strokeStyle = palette.gold;
              c.lineWidth = 2.5;
              c.strokeRect(px0, py1, rw, rh);
              c.restore();

              // Live drag preview outline + dimensions pill
              if (dragChanged) {
                const [nx0, ny1] = frame.pixel([
                  previewRect[0],
                  previewRect[3],
                ]);
                const [nx1, ny0] = frame.pixel([
                  previewRect[2],
                  previewRect[1],
                ]);
                const ok = !liveDragRefusal;
                const col = ok ? palette.green : palette.red;
                c.save();
                c.fillStyle = alpha(col, 0.16);
                c.fillRect(nx0, ny1, nx1 - nx0, ny0 - ny1);
                c.strokeStyle = col;
                c.lineWidth = 2;
                c.setLineDash([6, 4]);
                c.strokeRect(nx0, ny1, nx1 - nx0, ny0 - ny1);
                c.setLineDash([]);
                const dimText = `${previewRect[2] - previewRect[0]} × ${previewRect[3] - previewRect[1]} m`;
                const tw = textWidth(ui, dimText, 12) + 14;
                const badge: Rect = {
                  x: clamp(
                    (nx0 + nx1 - tw) / 2,
                    mapRect.x + 6,
                    mapRect.x + mapRect.w - tw - 6,
                  ),
                  y: clamp(ny1 - 24, mapRect.y + 6, mapRect.y + mapRect.h - 26),
                  w: tw,
                  h: 20,
                };
                chamfer(ui, badge, 4);
                c.fillStyle = alpha("#06101e", 0.94);
                c.fill();
                c.strokeStyle = col;
                c.lineWidth = 1;
                c.stroke();
                drawText(ui, dimText, badge.x + 7, badge.y + 3, {
                  size: 12,
                  color: col,
                });
                c.restore();
              }

              // Four 1 m edge drag handles when editing a draft
              if (p.editable && p.onResizeRoom && rw >= 14 && rh >= 14) {
                const inset = Math.min(7, Math.floor(Math.min(rw, rh) / 4));
                const edges: {
                  side: EdgeSide;
                  rect: Rect;
                  handle: Rect;
                  cursor: "ew-resize" | "ns-resize";
                  label: string;
                }[] = [
                  {
                    side: "w",
                    rect: {
                      x: px0 - 5,
                      y: py1 + inset,
                      w: 10,
                      h: Math.max(8, rh - inset * 2),
                    },
                    handle: {
                      x: px0 - 3,
                      y: (py1 + py0) / 2 - 7,
                      w: 6,
                      h: 14,
                    },
                    cursor: "ew-resize",
                    label: `Resize west edge of ${room.name}`,
                  },
                  {
                    side: "e",
                    rect: {
                      x: px1 - 5,
                      y: py1 + inset,
                      w: 10,
                      h: Math.max(8, rh - inset * 2),
                    },
                    handle: {
                      x: px1 - 3,
                      y: (py1 + py0) / 2 - 7,
                      w: 6,
                      h: 14,
                    },
                    cursor: "ew-resize",
                    label: `Resize east edge of ${room.name}`,
                  },
                  {
                    side: "n",
                    rect: {
                      x: px0 + inset,
                      y: py1 - 5,
                      w: Math.max(8, rw - inset * 2),
                      h: 10,
                    },
                    handle: {
                      x: (px0 + px1) / 2 - 7,
                      y: py1 - 3,
                      w: 14,
                      h: 6,
                    },
                    cursor: "ns-resize",
                    label: `Resize north edge of ${room.name}`,
                  },
                  {
                    side: "s",
                    rect: {
                      x: px0 + inset,
                      y: py0 - 5,
                      w: Math.max(8, rw - inset * 2),
                      h: 10,
                    },
                    handle: {
                      x: (px0 + px1) / 2 - 7,
                      y: py0 - 3,
                      w: 14,
                      h: 6,
                    },
                    cursor: "ns-resize",
                    label: `Resize south edge of ${room.name}`,
                  },
                ];

                for (const edge of edges) {
                  const eid = `${id}-edge-${room.id}-${edge.side}`;
                  const hot =
                    ui.hover === eid ||
                    (activeDrag && activeDrag.side === edge.side);
                  c.save();
                  c.fillStyle = hot ? palette.gold : palette.text;
                  c.strokeStyle = "#04101e";
                  c.lineWidth = 1.2;
                  c.fillRect(
                    edge.handle.x,
                    edge.handle.y,
                    edge.handle.w,
                    edge.handle.h,
                  );
                  c.strokeRect(
                    edge.handle.x,
                    edge.handle.y,
                    edge.handle.w,
                    edge.handle.h,
                  );
                  c.restore();

                  pushControl(ui, {
                    id: eid,
                    label: edge.label,
                    rect: edge.rect,
                    cursor: edge.cursor,
                    press: () => {
                      p.onClearRefusal?.();
                      drag = {
                        roomId: room.id,
                        side: edge.side,
                        startRect: [...room.rect],
                        accumPx: 0,
                        scaleAtDrag: frame.camera.scale,
                      };
                      ui.invalidate();
                    },
                    drag: (dx, dy) => {
                      if (!drag || drag.roomId !== room.id) {
                        drag = {
                          roomId: room.id,
                          side: edge.side,
                          startRect: [...room.rect],
                          accumPx: 0,
                          scaleAtDrag: frame.camera.scale,
                        };
                      }
                      drag.scaleAtDrag = frame.camera.scale;
                      drag.accumPx +=
                        edge.side === "w" || edge.side === "e" ? dx : dy;
                      ui.invalidate();
                    },
                    drop: () => {
                      if (drag && drag.roomId === room.id) {
                        const next = candidateRectOf(drag);
                        const prev = drag.startRect;
                        drag = undefined;
                        if (!rectsEqual(next, prev)) {
                          p.onResizeRoom?.(room.id, next);
                        }
                        ui.invalidate();
                      }
                    },
                    cancel: () => {
                      drag = undefined;
                      ui.invalidate();
                    },
                  });
                }
              }
            }
          }

          // 2. Fixtures as small crisp clickable marks
          for (const fix of deckFixtures) {
            const [fx, fy] = frame.pixel(fix.at);
            if (
              fx < mapRect.x - 10 ||
              fx > mapRect.x + mapRect.w + 10 ||
              fy < mapRect.y - 10 ||
              fy > mapRect.y + mapRect.h + 10
            )
              continue;
            const picked =
              selected?.kind === "fixture" && selected.id === fix.id;
            const hitId = `${id}-fix-${fix.id}`;
            const hovered = ui.hover === hitId;
            const service = isServiceFixtureKind(fix.kind);
            const radius = picked ? 5.5 : hovered ? 5 : service ? 3.2 : 3.8;
            c.save();
            const size = fix.connection && stationFixtureSize(fix);
            let hitW = 14,
              hitH = 14;
            if (size) {
              const [px] = frame.pixel([fix.at[0] + 1, fix.at[1]]);
              const scale = Math.abs(px - fx),
                w = size[0] * scale,
                h = size[1] * scale;
              c.save();
              c.translate(fx, fy);
              c.rotate((-fix.rotationDeg * Math.PI) / 180);
              c.strokeStyle = picked ? palette.gold : palette.text;
              c.fillStyle = alpha(picked ? palette.gold : palette.blue, 0.45);
              c.fillRect(-w / 2, -h / 2, w, h);
              c.strokeRect(-w / 2, -h / 2, w, h);
              // Mark the customer side.
              c.fillStyle = c.strokeStyle;
              c.fillRect(-w / 3, h / 2 - 1, (2 * w) / 3, 2);
              c.restore();
              hitW = Math.max(14, fix.rotationDeg % 180 ? h : w);
              hitH = Math.max(14, fix.rotationDeg % 180 ? w : h);
            }
            if (service) {
              c.fillStyle = picked
                ? palette.gold
                : alpha(palette.muted, hovered ? 0.95 : 0.7);
              c.fillRect(fx - radius, fy - radius, radius * 2, radius * 2);
              if (picked || hovered) {
                c.strokeStyle = palette.text;
                c.lineWidth = 1.5;
                c.strokeRect(
                  fx - radius - 1.5,
                  fy - radius - 1.5,
                  (radius + 1.5) * 2,
                  (radius + 1.5) * 2,
                );
              }
            } else {
              c.beginPath();
              c.moveTo(fx, fy - radius);
              c.lineTo(fx + radius, fy);
              c.lineTo(fx, fy + radius);
              c.lineTo(fx - radius, fy);
              c.closePath();
              c.fillStyle = picked
                ? palette.gold
                : hovered
                  ? palette.text
                  : palette.blue;
              c.fill();
              if (picked || hovered) {
                c.strokeStyle = palette.text;
                c.lineWidth = 1.6;
                c.stroke();
              }
            }
            c.restore();

            pushControl(ui, {
              id: hitId,
              label: fix.text ? `${fix.kind} ${fix.text}` : fix.kind,
              rect: { x: fx - hitW / 2, y: fy - hitH / 2, w: hitW, h: hitH },
              cursor: "pointer",
              action: () => {
                p.onClearRefusal?.();
                p.onSelect({ kind: "fixture", id: fix.id });
              },
            });
          }

          // 3. Doors, over the edges, as clickable marks/highlights over the door lines
          for (const door of deckDoors) {
            const [dx, dy] = frame.pixel(door.at);
            if (
              dx < mapRect.x - 10 ||
              dx > mapRect.x + mapRect.w + 10 ||
              dy < mapRect.y - 10 ||
              dy > mapRect.y + mapRect.h + 10
            )
              continue;
            const picked = selected?.kind === "door" && selected.id === door.id;
            const hitId = `${id}-door-${door.id}`;
            const hovered = ui.hover === hitId;
            if (picked || hovered) {
              const half = door.width / 2;
              const p0 = frame.pixel(
                door.axis === "x"
                  ? [door.at[0] - half, door.at[1]]
                  : [door.at[0], door.at[1] - half],
              );
              const p1 = frame.pixel(
                door.axis === "x"
                  ? [door.at[0] + half, door.at[1]]
                  : [door.at[0], door.at[1] + half],
              );
              c.save();
              c.strokeStyle = picked ? palette.gold : palette.text;
              c.lineWidth = picked ? 5 : 4;
              c.lineCap = "round";
              c.beginPath();
              c.moveTo(p0[0], p0[1]);
              c.lineTo(p1[0], p1[1]);
              c.stroke();
              c.restore();
            }
            const dotR = picked ? 4.5 : hovered ? 4 : 2.5;
            c.save();
            c.beginPath();
            c.arc(dx, dy, dotR, 0, Math.PI * 2);
            c.fillStyle = picked
              ? palette.gold
              : door.kind === "staff"
                ? alpha(palette.gold, 0.85)
                : alpha(palette.text, hovered ? 0.95 : 0.6);
            c.fill();
            c.restore();

            pushControl(ui, {
              id: hitId,
              label: `Door ${door.kind}`,
              rect: { x: dx - 7, y: dy - 7, w: 14, h: 14 },
              cursor: "pointer",
              action: () => {
                p.onClearRefusal?.();
                p.onSelect({ kind: "door", id: door.id });
              },
            });
          }
        },
      });

      // Plain-word refusal banner overlaid cleanly at bottom-left (clear of right zoom buttons)
      const refused = liveDragRefusal ?? p.refusal;
      const notice = refused ?? p.placing?.label;
      if (notice) {
        const tone = refused ? palette.red : palette.gold;
        const maxW = Math.max(140, mapRect.w - 64);
        const lines = clampLines(ui, notice, maxW - 58, 2, 12).lines;
        const boxH = Math.max(30, lines.length * 16 + 14);
        const box: Rect = {
          x: mapRect.x + 10,
          // Not over what somebody points at.
          y:
            p.placing && ui.pointerPosition().y > mapRect.y + mapRect.h / 2
              ? mapRect.y + 10
              : mapRect.y + mapRect.h - boxH - 10,
          w: maxW,
          h: boxH,
        };
        const c = ui.ctx;
        c.save();
        chamfer(ui, box, 5);
        c.fillStyle = alpha(refused ? "#1c0c12" : "#06101e", 0.94);
        c.fill();
        c.strokeStyle = alpha(tone, 0.9);
        c.lineWidth = 1.4;
        c.stroke();
        drawIcon(
          ui,
          {
            x: box.x + 8,
            y: box.y + Math.floor((box.h - 16) / 2),
            w: 16,
            h: 16,
          },
          refused ? "warning" : "locate",
          { color: tone },
        );
        lines.forEach((line, idx) => {
          drawText(ui, line, box.x + 30, box.y + 7 + idx * 16, {
            size: 12,
            color: palette.text,
            width: maxW - 58,
          });
        });
        c.restore();
        const dismiss = p.placing
          ? p.placing.cancel
          : liveDragRefusal
            ? undefined
            : p.onClearRefusal;
        if (dismiss) {
          drawIconButton(
            ui,
            `${id}-refusal-close`,
            "close",
            p.placing ? "Stop placing" : "Dismiss notice",
            {
              x: box.x + box.w - 26,
              y: box.y + Math.floor((box.h - 22) / 2),
              w: 22,
              h: 22,
            },
            dismiss,
            { variant: "ghost" },
          );
        }
      }
    },
  };
}
