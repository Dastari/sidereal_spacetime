import { drawHologram } from "./hologram";
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawSpecimens, type KitPage } from "../gallery-page";
import { drawAvatar, drawAvatarGroup, drawEntity } from "./avatar";
import { drawBadge, drawStatusDot, drawTag, tagWidth } from "./badge";
import {
  drawCallout,
  drawCard,
  drawEmptyState,
  drawFacts,
  drawItemCard,
  drawQuote,
  drawStat,
  drawStatSummary,
  drawSurface,
} from "./card";
import {
  drawActionFooter,
  drawAddSlot,
  drawCrewDetails,
  drawCrewSlot,
  type CrewDetails,
} from "./composed";
import { drawFlowLine, type FlowLineState } from "./flow-line";
import { componentImage, page } from "./gallery-samples";
import { drawMarker } from "../../edge-markers";
import { drawHitDirection } from "./hit-direction";
import { drawBar, drawBarTitle, type BarPlace } from "../../bar";
import { drawYou, SHIP_RING, type YouState } from "../../you";
import { drawShipRing } from "../../ship-ring";
import { drawNextStep } from "../../talk/next-step";

import {
  drawKeyPrompt,
  drawPlate,
  drawReadings,
  drawValueTag,
  drawAlarm,
  onPicture,
} from "./hud";
import { drawIcon, type KitIcon } from "./icon";
import { autoGrid, createStack, row, wrapRow } from "./layout";
import { drawLoadBar, loadBarHeight } from "./load-bar";
import { drawLoading, drawSkeleton } from "./loading";
import {
  createCarousel,
  drawCompareSlider,
  drawImage,
  drawSketchPad,
  drawTransport,
  type SketchStroke,
} from "./media";
import { createRichTextReader } from "./rich-text";
import { drawHoloFrame, drawNamePlate, drawPortrait } from "./stage";
import { createTicker, drawStatusBar } from "./status";
import {
  drawStripCells,
  drawStripLine,
  drawStripProgress,
  drawStripRule,
  type StripCell,
  type StripLine,
} from "./strip";
import {
  alpha,
  drawCaption,
  drawSectionHeading,
  drawSeparator,
  drawText,
  drawTruncatedText,
} from "./text";

const { colors } = uiTheme;
const crew = ["Dastari", "Nova", "Rook", "Ilse Marr", "Tovin", "Q. Adeyemi"];
const flip = (list: Set<string>, id: string) =>
  list.has(id) ? list.delete(id) : list.add(id);

const identity = page("identity", "Badges and identity", (ui) => {
  const filters = new Set(["Pilots"]);
  let tags = ["Mining", "Escort", "Long haul"];
  let chosen = "nova";
  const face = (name: string) => componentImage(ui, name);
  return ({ area }) =>
    drawSpecimens(
      ui,
      area,
      [
        {
          label: "Badges",
          height: 56,
          draw: (r) => {
            let x = r.x;
            for (const [text, tone] of [
              ["New", "primary"],
              ["Docked", "success"],
              ["Low fuel", "warning"],
              ["Breach", "danger"],
              ["Draft", "neutral"],
            ] as const)
              x += drawBadge(ui, x, r.y, text, { tone }) + 6;
            x = r.x;
            x +=
              drawBadge(ui, x, r.y + 28, "Alert", {
                tone: "danger",
                solid: true,
                icon: "siren",
              }) + 6;
            drawBadge(ui, x, r.y + 28, "Lv. 12", {
              tone: "primary",
              solid: true,
            });
          },
        },
        {
          label: "Status dots",
          height: 56,
          draw: (r) =>
            (["online", "away", "busy", "offline", "unknown"] as const).forEach(
              (status, i) =>
                drawStatusDot(
                  ui,
                  r.x + (i % 3) * 86,
                  r.y + Math.floor(i / 3) * 26 + 4,
                  status,
                  { label: status[0].toUpperCase() + status.slice(1) },
                ),
            ),
        },
        {
          label: "Filter tags",
          height: 56,
          draw: (r) => {
            const list = ["Pilots", "Engineers", "Security"];
            wrapRow(
              r,
              list.map((label) => tagWidth(ui, label, { selectable: true })),
              26,
              6,
            ).rects.forEach((cell, i) =>
              drawTag(ui, "filter-" + list[i], cell, list[i], {
                selected: filters.has(list[i]),
                press: () => {
                  flip(filters, list[i]);
                  ui.invalidate();
                },
              }),
            );
          },
        },
        {
          label: tags.length ? "Removable tags" : "Removable tags. All removed",
          height: 56,
          draw: (r) =>
            wrapRow(
              r,
              tags.map((label) => tagWidth(ui, label, { remove: () => {} })),
              26,
              6,
            ).rects.forEach((cell, i) => {
              const tag = tags[i];
              drawTag(ui, "tag-" + tag, cell, tag, {
                remove: () => {
                  tags = tags.filter((t) => t !== tag);
                  ui.invalidate();
                },
              });
            }),
        },
        {
          label: "Avatars",
          height: 60,
          draw: (r) => {
            const people = [
              {
                name: "Nova",
                image: face("engineer-helmet"),
                status: "online",
              },
              { name: "Ilse Marr", status: "away" },
              {
                name: "Rook",
                image: face("captain-helmet"),
                status: "busy",
                selected: true,
              },
              { name: "Ship computer", icon: "computer" },
              { name: "Tovin", status: "offline", disabled: true },
            ] as const;
            people.forEach((person, i) =>
              drawAvatar(ui, { x: r.x + i * 52, y: r.y, w: 44, h: 44 }, person),
            );
          },
        },
        {
          label: "Avatar group",
          height: 60,
          draw: (r) =>
            void drawAvatarGroup(
              ui,
              { ...r, h: 38 },
              crew.map((name) => ({ name })),
              { maximum: 4 },
            ),
        },
        {
          label: "Crew, ship, station and faction",
          height: area.w < 506 ? 348 : 174,
          wide: true,
          draw: (r) => {
            const list = [
              {
                id: "nova",
                kind: "crew",
                name: "Nova",
                detail: "Engineer",
                trailing: "Lv. 8",
                status: "online",
                image: face("engineer-helmet"),
              },
              {
                id: "wren",
                kind: "ship",
                name: "Wren",
                detail: "Starter ship, 12 m",
                trailing: "84%",
              },
              {
                id: "crest",
                kind: "station",
                name: "Orion Crest",
                detail: "Trade station",
                trailing: "4.2 km",
              },
              {
                id: "lyra",
                kind: "faction",
                name: "Lyran Compact",
                detail: "Allied",
                trailing: "38 members",
              },
              {
                id: "unknown",
                kind: "contact",
                name: "Unknown contact",
                detail: "Bearing 214°",
                trailing: "11 km",
                status: "unknown",
              },
              {
                id: "gone",
                kind: "crew",
                name: "Tovin",
                detail: "Left the crew",
                disabled: true,
              },
            ] as const;
            autoGrid(r, list.length, {
              minimum: 250,
              height: 52,
              gap: 6,
            }).rects.forEach((cell, i) =>
              drawEntity(ui, "entity-" + list[i].id, cell, {
                ...list[i],
                selected: chosen === list[i].id,
                press: () => {
                  chosen = list[i].id;
                  ui.invalidate();
                },
              }),
            );
          },
        },
      ],
      270,
    );
});

const cards = page("cards", "Cards and stats", (ui) => {
  let item = "drill",
    dismissed = false,
    claimed = false;
  return ({ area }) =>
    drawSpecimens(
      ui,
      area,
      [
        {
          label: "Card",
          height: 220,
          draw: (r) =>
            void drawCard(
              ui,
              { ...r, h: 212 },
              {
                title: "Delivery contract",
                icon: "contract",
                trailing: "2 h left",
                actions: [
                  { id: "card-decline", label: "Decline", action: () => {} },
                  {
                    id: "card-accept",
                    label: "Accept",
                    primary: true,
                    action: () => {},
                  },
                ],
                draw: ({ body }) =>
                  void drawFacts(ui, body, [
                    { label: "Cargo", value: "Iron ingot ×40" },
                    { label: "Destination", value: "Orion Crest" },
                    {
                      label: "Reward",
                      value: "2,400 credits",
                      tone: "success",
                    },
                  ]),
              },
            ),
        },
        {
          label: "Stats",
          height: 220,
          draw: (r) => {
            const stack = createStack(r, 14);
            drawStat(ui, stack.next(60), {
              label: "Hull",
              value: "84",
              unit: "%",
              icon: "hull",
              trend: {
                text: "6% since docking",
                direction: "down",
                good: false,
              },
            });
            drawStat(ui, stack.next(60), {
              label: "Cargo value",
              value: "12,480",
              unit: "cr",
              icon: "credits",
              trend: { text: "820 today", direction: "up", good: true },
            });
            drawStat(ui, stack.next(60), {
              label: "Oxygen",
              value: "11",
              unit: "min",
              icon: "oxygen",
              tone: "warning",
            });
          },
        },
        {
          label: "Summary",
          height: area.w < 560 ? 280 : 118,
          wide: true,
          draw: (r) =>
            void drawStatSummary(ui, r, {
              title: "Voyage",
              stats: [
                { label: "Distance", value: "148", unit: "km" },
                { label: "Ore mined", value: "2,310", unit: "kg" },
                { label: "Contacts", value: "7" },
                { label: "Damage taken", value: "312", tone: "danger" },
              ],
            }),
        },
        {
          label: "Item and ship cards",
          height: (area.w < 560 ? 3 : 1) * 188 - 8,
          wide: true,
          draw: (r) => {
            const list = [
              {
                id: "plate",
                name: "Hull plate",
                rarity: "common",
                icon: "hull",
                trailing: "40 cr",
                quantity: 24,
              },
              {
                id: "drill",
                name: "Pulse drill",
                rarity: "uncommon",
                icon: "mining",
                trailing: "860 cr",
              },
              {
                id: "helmet",
                name: "Engineer helmet",
                rarity: "rare",
                media: componentImage(ui, "engineer-helmet"),
                trailing: "2,100 cr",
                badge: "New",
              },
              {
                id: "wren",
                name: "Wren",
                rarity: "epic",
                icon: "ship",
                detail: "Starter ship",
                trailing: "Owned",
              },
              {
                id: "core",
                name: "Singularity core",
                rarity: "legendary",
                icon: "reactor",
                locked: "Needs licence 4",
              },
              {
                id: "sold",
                name: "Drone bay",
                rarity: "rare",
                icon: "drone",
                detail: "Sold out",
                disabled: true,
              },
            ] as const;
            autoGrid(r, list.length, {
              minimum: 140,
              height: 180,
              gap: 8,
            }).rects.forEach((cell, i) =>
              drawItemCard(ui, "item-" + list[i].id, cell, {
                ...list[i],
                selected: item === list[i].id,
                action: () => {
                  item = list[i].id;
                  ui.invalidate();
                },
              }),
            );
          },
        },
        {
          label: "Empty state",
          height: 220,
          draw: (r) =>
            drawEmptyState(
              ui,
              "empty",
              { ...r, h: 210 },
              {
                icon: "cargo",
                title: "Cargo hold is empty",
                detail: "Mine ore or buy goods at a station.",
                action: { label: "Open market", icon: "store", run: () => {} },
              },
            ),
        },
        {
          label: "Compact empty state and quote",
          height: 220,
          draw: (r) => {
            drawEmptyState(
              ui,
              "empty-small",
              { ...r, h: 84 },
              {
                title: "No contacts in range",
                detail: "Range is 12 km",
              },
            );
            drawQuote(
              ui,
              { ...r, y: r.y + 102 },
              "Further tomorrows, together.",
              { source: "Dastari", bar: true },
            );
            drawSurface(ui, { ...r, y: r.y + 164, h: 42 }, { kind: "inset" });
            drawText(ui, "Inset surface", r.x + 12, r.y + 177, {
              size: 14,
              color: palette.muted,
            });
          },
        },
        ...(["primary", "success", "warning", "danger"] as const).map(
          (tone, i) => ({
            label: "Callout, " + tone,
            height: 120,
            draw: (r: Rect) => {
              const text = [
                {
                  title: "Docking clamps engaged",
                  detail: "Thrusters stay off until you undock.",
                },
                { title: "Refit saved" },
                {
                  title: "Fuel is low",
                  detail: "Range at this speed is 18 km.",
                  action: {
                    label: claimed ? "Route set" : "Find fuel",
                    run: () => {
                      claimed = true;
                      ui.invalidate();
                    },
                  },
                },
                {
                  title: "Hull breach in the cargo bay",
                  detail:
                    "Oxygen runs out in 2 min 10 s. Seal the door or wear a helmet.",
                },
              ][i];
              if (i === 1 && dismissed) return;
              drawCallout(ui, "callout-" + tone, r, {
                tone,
                ...text,
                dismiss:
                  i === 1
                    ? () => {
                        dismissed = true;
                        ui.invalidate();
                      }
                    : undefined,
              });
            },
          }),
        ),
      ],
      300,
    );
});

const loading = page(
  "loading",
  "Loading",
  (ui) =>
    ({ area }) =>
      drawSpecimens(ui, area, [
        {
          label: "Long wait",
          height: loadBarHeight(),
          draw: (r) =>
            drawLoadBar(ui, r, {
              fraction: ui.still() ? 0.62 : (performance.now() / 12000) % 1,
              label: "Downloading station parts",
              detail: "12.4 of 38.0 MB · 6.2 MB/s · 4 s left",
            }),
        },
        {
          label: "Long wait, low window",
          height: loadBarHeight(true),
          draw: (r) =>
            drawLoadBar(ui, r, {
              fraction: 0.41,
              label: "Building Market Row",
              detail: "3 of 7 rooms",
              compact: true,
            }),
        },
        {
          label: "Long wait, stopped",
          height: loadBarHeight(),
          draw: (r) =>
            drawLoadBar(ui, r, {
              fraction: 0.41,
              label: "Loading stopped",
              detail: "Station parts did not arrive",
              stopped: true,
            }),
        },
        ...(["spinner", "dots", "bar", "orbit"] as const).map((kind, i) => ({
          label: kind[0].toUpperCase() + kind.slice(1),
          height: 96,
          draw: (r: Rect) =>
            drawLoading(
              ui,
              { ...r, h: 90 },
              {
                kind,
                label: [
                  "Joining world",
                  "Waiting for reply",
                  "Loading ship",
                  "Plotting route",
                ][i],
              },
            ),
        })),
        {
          label: "Skeleton rows",
          height: 160,
          draw: (r) =>
            void drawSkeleton(ui, r, [
              { kind: "row" },
              { kind: "row" },
              { kind: "row" },
            ]),
        },
        {
          label: "Skeleton card",
          height: 160,
          draw: (r) =>
            void drawSkeleton(ui, r, [
              { kind: "block", height: 80 },
              { kind: "line", width: 0.7 },
              { kind: "line", width: 0.45 },
            ]),
        },
      ]),
);

const NOTES = `# Patch 0.14
Ships now lose air through **breaches**, and doors seal by themselves when pressure drops.

## Changed
- Thruster heat shows on the *power* panel
- Docking range is \`400 m\`, up from 250 m
  - Freighters keep 600 m
- Repair costs follow the [hull rules](wiki:hull)

## Before you launch
1. Check the oxygen gauge
2. Close the airlock

- [x] Update the starter ship
- [ ] Rebuild station prefabs

> People keep ships alive.

---
Report problems from the help menu. The crew at [Orion Crest](station:orion-crest) reads every report.`;

const text = page("text", "Text and reader", (ui) => {
  const reader = createRichTextReader(ui);
  let opened = "none";
  return ({ area }) =>
    drawSpecimens(
      ui,
      area,
      [
        {
          label: "Sidereal Display",
          height: 86,
          draw: (r) => {
            drawText(ui, "SIDEREAL", r.x, r.y, {
              face: "display",
              size: 36,
              width: r.w,
              least: 22,
            });
            drawText(ui, "DOCK 07 / 68%", r.x, r.y + 48, {
              face: "display",
              size: 20,
              width: r.w,
              color: colors.primary,
            });
          },
        },
        {
          label: "Section heading",
          height: 96,
          draw: (r) => {
            drawSectionHeading(ui, { ...r, h: 20 }, "Crew slots", {
              caption: "Select a crew member",
            });
            drawSectionHeading(ui, { ...r, y: r.y + 62, h: 20 }, "Cargo", {
              icon: "cargo",
              trailing: "18 / 40",
            });
          },
        },
        {
          label: "Separators",
          height: 96,
          draw: (r) => {
            drawSeparator(ui, { ...r, h: 2 });
            drawSeparator(
              ui,
              { ...r, y: r.y + 26, h: 14 },
              { label: "Yesterday" },
            );
            drawSeparator(
              ui,
              { x: r.x + 60, y: r.y + 52, w: 2, h: 34 },
              { vertical: true },
            );
          },
        },
        {
          label: "Cut text. Hover or focus shows the rest",
          height: 84,
          draw: (r) => {
            drawTruncatedText(
              ui,
              "cut-1",
              { ...r, w: 200, h: 22 },
              "Salvage rights for the freighter Meridian Dawn",
            );
            drawTruncatedText(
              ui,
              "cut-2",
              { ...r, y: r.y + 30, w: 230, h: 44 },
              "The crew left the reactor running and sealed both doors before they went to the shuttle.",
              { lines: 2 },
            );
          },
        },
        {
          label: "Caption",
          height: 84,
          draw: (r) =>
            void drawCaption(ui, r, ["People", "keep ships", "alive."], {
              mark: "primary",
            }),
        },
        {
          label: `Reader. Last link: ${opened}`,
          height: 330,
          wide: true,
          draw: (r) => {
            const box = { ...r, w: Math.min(r.w, 620), h: 320 };
            drawSurface(ui, box);
            reader.draw(
              "notes",
              { x: box.x + 16, y: box.y + 14, w: box.w - 26, h: box.h - 28 },
              NOTES,
              {
                label: "Patch notes",
                onLink: (href) => {
                  opened = href;
                  ui.invalidate();
                },
              },
            );
          },
        },
      ],
      270,
    );
});

/** Stand-in for a render: one icon on a lit floor. */
function scene(
  ui: CanvasUI,
  r: Rect,
  icon: KitIcon,
  color: string,
  sub?: string,
) {
  const c = ui.ctx;
  const sky = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  sky.addColorStop(0, uiTheme.surface.panelBottom);
  sky.addColorStop(0.7, uiTheme.surface.raised);
  sky.addColorStop(1, uiTheme.surface.inset);
  c.fillStyle = sky;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = alpha(color, 0.14);
  c.fillRect(r.x, r.y + r.h * 0.72, r.w, r.h * 0.28);
  const s = Math.min(r.w, r.h) * 0.52;
  drawIcon(
    ui,
    { x: r.x + (r.w - s) / 2, y: r.y + r.h * 0.4 - s / 2, w: s, h: s },
    icon,
    { color },
  );
  if (sub)
    drawText(ui, sub, r.x + 14, r.y + r.h - 28, { size: 16, width: r.w - 28 });
}

const media = page("media", "Media", (ui) => {
  const ships = createCarousel(ui),
    news = createCarousel(ui);
  let mix = 0.5,
    playing = false,
    muted = false,
    volume = 0.7,
    position = 42,
    tick = 0;
  let strokes: readonly SketchStroke[] = [
    Array.from({ length: 40 }, (_, i) => ({
      x: 0.12 + i * 0.016,
      y: 0.55 + Math.sin(i / 2.4) * 0.2 * (1 - i / 60),
    })),
  ];
  const slides = (
    [
      ["Wren", "ship", colors.primary],
      ["Kestrel", "fighter", colors.warning],
      ["Bulwark", "freighter", colors.success],
      ["Meridian", "capital", colors.accent],
    ] as const
  ).map(([label, icon, color]) => ({
    label,
    draw: (r: Rect) => scene(ui, r, icon, color, label),
  }));
  return ({ area, viewport, reducedMotion }) => {
    const now = performance.now();
    if (playing) {
      position = Math.min(204, position + (now - tick) / 1000);
      if (position >= 204) playing = false;
      ui.wake(200);
    }
    tick = now;
    const transport = {
      playing,
      position,
      duration: 204,
      buffered: 150,
      volume,
      muted,
      toggle: () => {
        playing = !playing;
        ui.invalidate();
      },
      seek: (s: number) => {
        position = s;
      },
      setVolume: (v: number) => {
        volume = v;
        muted = false;
      },
      mute: () => {
        muted = !muted;
        ui.invalidate();
      },
    };
    return drawSpecimens(
      ui,
      area,
      [
        {
          label: "Image",
          height: 180,
          draw: (r) =>
            void drawImage(
              ui,
              "image",
              { ...r, h: 170 },
              {
                ...componentImage(ui, "captain-chest"),
                alt: "Captain chest armour",
              },
              { caption: "Captain chest armour", press: () => {} },
            ),
        },
        {
          label: "Live picture, opaque inset",
          height: 100,
          draw: (r: Rect) => {
            const box = { ...r, h: 88 };
            const y = Math.max(box.y, viewport.y);
            const h = Math.min(box.y + box.h, viewport.y + viewport.h) - y;
            if (h <= 0) return;
            ui.piece(
              "gallery-live-inset",
              () => {
                ui.ctx.save();
                ui.ctx.fillStyle = uiTheme.surface.inset;
                ui.ctx.fillRect(box.x, box.y, box.w, box.h);
                const x =
                  (box.w - 64) *
                  (0.5 +
                    0.5 *
                      Math.sin(reducedMotion ? 0 : performance.now() / 900));
                drawIcon(
                  ui,
                  { x: box.x + x, y: box.y + 12, w: 64, h: 64 },
                  "ship",
                  { color: colors.primary },
                );
                ui.ctx.restore();
                if (!reducedMotion) ui.wake(40);
              },
              { ...box, y, h },
            );
          },
        },
        ...(["pending", "error", "empty"] as const).map((status) => ({
          label: "Image, " + status,
          height: 180,
          draw: (r: Rect) =>
            void drawImage(
              ui,
              "image-" + status,
              { ...r, h: 170 },
              { status },
              { retry: () => {} },
            ),
        })),
        {
          label: "Carousel",
          height: 260,
          draw: (r) => ships.draw("ships", { ...r, h: 250 }, slides),
        },
        {
          label: "Carousel, looping and playing",
          height: 260,
          draw: (r) =>
            news.draw("news", { ...r, h: 250 }, slides, {
              loop: true,
              autoplay: 5000,
            }),
        },
        {
          label: "Compare",
          height: 200,
          draw: (r) =>
            drawCompareSlider(
              ui,
              "compare",
              { ...r, h: 190 },
              {
                value: mix,
                change: (v) => (mix = v),
                before: (b) => scene(ui, b, "shield-broken", colors.danger),
                after: (b) => scene(ui, b, "shield", colors.primary),
                beforeLabel: "Damaged",
                afterLabel: "Repaired",
              },
            ),
        },
        {
          label: `Drawing. Strokes: ${strokes.length}`,
          height: 200,
          draw: (r) =>
            drawSketchPad(
              ui,
              "sign",
              { ...r, h: 190 },
              strokes,
              (next) => {
                strokes = next;
              },
              { placeholder: "Sign here" },
            ),
        },
        {
          label: "Playback",
          height: 60,
          wide: true,
          draw: (r) =>
            drawTransport(
              ui,
              "tape",
              { ...r, h: 52 },
              {
                ...transport,
                title: "Flight recorder, Meridian Dawn",
                previous: () => {
                  position = 0;
                  ui.invalidate();
                },
                next: () => {
                  position = 204;
                  ui.invalidate();
                },
              },
            ),
        },
        {
          label: "Playback, loading",
          height: 60,
          draw: (r) =>
            drawTransport(
              ui,
              "tape-load",
              { ...r, h: 48 },
              {
                ...transport,
                playing: false,
                position: 0,
                duration: 0,
                loading: true,
              },
            ),
        },
        {
          label: "Playback, failed",
          height: 60,
          draw: (r) =>
            drawTransport(
              ui,
              "tape-error",
              { ...r, h: 48 },
              { ...transport, error: "Recording is damaged" },
            ),
        },
      ],
      290,
    );
  };
});

const status = page("status", "Status bar and alerts", (ui) => {
  const ticker = createTicker(ui),
    quiet = createTicker(ui);
  let pressed = "none";
  return ({ area }) =>
    drawSpecimens(ui, area, [
      {
        label: "Status bar. Less important items go first when it is narrow",
        height: 34,
        wide: true,
        draw: (r) =>
          drawStatusBar(
            ui,
            { ...r, h: 28 },
            {
              left: [
                {
                  id: "link",
                  icon: "signal",
                  value: "42 ms",
                  tone: "success",
                  priority: 5,
                },
                {
                  id: "place",
                  icon: "map-pin",
                  value: "Orion Crest",
                  priority: 4,
                  press: () => {
                    pressed = "Orion Crest";
                    ui.invalidate();
                  },
                },
                { id: "speed", label: "Speed", value: "128 m/s", priority: 3 },
                {
                  id: "heat",
                  icon: "temperature",
                  value: "High",
                  tone: "warning",
                  priority: 6,
                },
              ],
              right: [
                { id: "crew", icon: "users", value: "3 aboard", priority: 2 },
                {
                  id: "cargo",
                  icon: "cargo",
                  label: "Cargo",
                  value: "18 / 40",
                  priority: 1,
                },
                { id: "clock", icon: "clock", value: "14:32", priority: 0 },
              ],
            },
          ),
      },
      {
        label: `Alert ticker. Last opened: ${pressed}`,
        height: 40,
        wide: true,
        draw: (r) =>
          ticker.draw(
            "ticker",
            { ...r, h: 34 },
            [
              { id: "1", text: "Hull breach in the cargo bay", tone: "danger" },
              { id: "2", text: "Fuel below 20%", tone: "warning" },
              {
                id: "3",
                text: "Nova joined your crew",
                icon: "user-plus",
                tone: "primary",
              },
              {
                id: "4",
                text: "Refit finished at Orion Crest",
                icon: "success",
                tone: "success",
              },
            ],
            {
              press: (item) => {
                pressed = item.text;
                ui.invalidate();
              },
            },
          ),
      },
      {
        label: "Alert ticker, empty",
        height: 40,
        wide: true,
        draw: (r) => quiet.draw("ticker-empty", { ...r, h: 34 }, []),
      },
    ]);
});

const hud = page("hud", "HUD instruments", (ui) => {
  // It stands in a corner of the screen, here where the example is.
  const ring = (r: Rect, x: number, state: YouState) => {
    ui.ctx.save();
    ui.ctx.translate(r.x - 16 + x, 0);
    drawYou(ui, r.y + r.h, state);
    ui.ctx.restore();
  };
  let selected = "map";
  const readings = [
    {
      label: "Hull",
      icon: "hull",
      value: "82%",
      fraction: 0.82,
      color: colors.signalGreen,
    },
    {
      label: "Shields",
      icon: "shield",
      value: "24%",
      fraction: 0.24,
      color: palette.red,
    },
    {
      label: "Grid",
      icon: "bolt",
      value: "71%",
      fraction: 0.71,
      color: colors.energy,
    },
    {
      label: "Fuel",
      icon: "fuel",
      value: "—",
      fraction: NaN,
      color: colors.stamina,
    },
  ] as const;
  const cells = (prefix: string, quiet = false): StripCell[] =>
    (
      [
        ["Cruise", "thruster", "X"],
        ["Transit", "warp", "Q", "charging"],
        ["Map", "star-map", "M"],
        ["Autopilot", "autopilot", "P", "blocked"],
      ] as const
    ).map(([label, icon, hint, state]) => ({
      ...{ id: prefix + label, label, icon, hint, quiet, progress: 0.6 },
      state: state ?? (selected === label ? "on" : "off"),
      note: state === "blocked" ? "No fuel." : undefined,
      action: () => {
        selected = label;
        ui.invalidate();
      },
    }));
  const barPlaces: readonly BarPlace[] = [
    {
      ...{ id: "bar-1", label: "Carbine", hint: "1", icon: "crosshair" },
      ...{ on: true, part: 0.2, low: true },
    },
    { id: "bar-2", label: "Cutter", hint: "2", icon: "flame" },
    {
      ...{ id: "bar-6", label: "Brace", hint: "6", icon: "shield" },
      ...{ wait: 14, disabled: true },
    },
    {
      ...{ id: "bar-9", label: "Field medkit", hint: "9", icon: "medkit" },
      ...{ count: 3, apart: true },
    },
  ];
  return ({ area }) =>
    drawSpecimens(
      ui,
      area,
      [
        {
          label: "A strip: off, charging, on and not possible now",
          height: 40,
          draw: (r) => {
            const box = { ...r, w: Math.min(r.w, 440) };
            drawPlate(ui, box);
            const at = drawStripCells(
              ui,
              { ...box, x: box.x + 8, y: box.y + 1, w: 42, h: 38 },
              cells("strip-"),
            );
            drawStripRule(ui, at + 4, box.y + 11, 18);
            const quiet = drawStripCells(
              ui,
              { ...box, x: at + 9, y: box.y + 1, w: 36, h: 38 },
              cells("quiet-", true),
            );
            // What stands alone at the edge of the picture has a larger sign.
            drawStripCells(
              ui,
              { ...box, x: quiet + 9, y: box.y + 1, w: 46, h: 38 },
              [
                {
                  ...{ id: "large", label: "Quests", icon: "task-list" },
                  ...{ large: true, action: () => {} },
                },
              ],
            );
          },
        },
        {
          label: "What goes on now, with the time that is left",
          height: 96,
          draw: (r) =>
            (
              [
                { text: "Keystone", value: "40 s left", progress: 0.7 },
                {
                  text: "Burner",
                  value: "72%",
                  progress: 0.72,
                  tone: "warn",
                  icon: "flame",
                },
                { text: "Hull open", tone: "danger", icon: "siren" },
              ] satisfies StripLine[]
            ).forEach((line, i) => {
              const box = {
                ...r,
                y: r.y + i * 32,
                w: Math.min(r.w, 260),
                h: 26,
              };
              drawStripLine(ui, box, line);
              drawStripProgress(ui, { ...box, y: box.y + 26, h: 2 }, line);
            }),
        },
        {
          label: "Readings, bars lined up. Fuel is unknown",
          height: 108,
          draw: (r) => {
            const box = { ...r, w: Math.min(r.w, 260) };
            drawPlate(ui, box, { passive: true });
            drawReadings(
              ui,
              { x: box.x + 12, y: box.y + 10, w: box.w - 24, h: 88 },
              readings,
            );
          },
        },
        {
          label: "Readings in two columns for a low plate",
          height: 70,
          draw: (r) => {
            const box = { ...r, w: Math.min(r.w, 260) };
            drawPlate(ui, box, { passive: true, accent: colors.warning });
            drawReadings(
              ui,
              { x: box.x + 12, y: box.y + 10, w: box.w - 24, h: 50 },
              readings,
              { layout: "under", columns: 2 },
            );
          },
        },
        {
          label: "The own ship beside its pilot: whole, and in trouble",
          height: 160,
          wide: true,
          draw: (r) => {
            for (const [i, hurt] of [false, true].entries())
              drawShipRing(
                ui,
                { x: r.x + i * 290, y: r.y + 30, ...SHIP_RING },
                {
                  name: "Bastion",
                  mode: hurt ? "Coasting" : "Helm",
                  speed: hurt ? 86.2 : 142.6,
                  heading: 42,
                },
                {
                  flight: "Core powered",
                  ...{ cruiseAvailable: true, cruiseActive: false },
                  integrity: {
                    ...{ hp: hurt ? 210 : 1000, maxHp: 1000 },
                    ...{ damaged: hurt ? 3 : 0, count: 20 },
                  },
                  shields: Array.from({ length: 8 }, (_, sector) => ({
                    ...{ sector, capacityHp: 100 },
                    chargeHp: hurt ? sector * 13 : 100,
                    powered: !hurt || sector !== 5,
                  })),
                  grid: {
                    ...{ generationW: 90_000, demandW: 58_000 },
                    capacitors: {
                      percent: hurt ? 15 : 75,
                      direction: hurt ? -1 : 1,
                    },
                    brownout: false,
                  },
                  propellant: { remainingL: hurt ? 9 : 71, capacityL: 100 },
                },
              );
          },
        },
        {
          label:
            "The next step of the job, and keys that are new to the player",
          height: 120,
          draw: (r) =>
            void drawNextStep(
              ui,
              { ...r, w: Math.min(r.w, 260) },
              [
                {
                  ...{ id: "gallery-job", name: "Your first job", level: 1 },
                  ...{ giver: "", place: "", parts: [] },
                  steps: [{ text: "Request docking at KEYSTONE", done: false }],
                  reward: { money: [], items: [] },
                  ...{ ready: false, tracked: true, way: true },
                  ...{ leads: true, lesson: true },
                },
              ],
              1,
              [[["comms"], "Call the station"]],
            ),
        },
        {
          label: "What must be seen at once",
          height: 60,
          draw: (r) =>
            void drawAlarm(
              ui,
              { ...r, y: r.y + 10, from: "left" },
              {
                ...{ icon: "missile", text: "2 missiles incoming" },
              },
            ),
        },
        {
          label: "Straight on the picture: a soft dark, and a line around each",
          height: 60,
          draw: (r) => {
            const at = { ...r, y: r.y + 14, w: 190, h: 26 },
              c = ui.ctx;
            // A bright floor stands in for the game.
            c.clearRect(r.x, r.y, 230, r.h);
            onPicture(ui, at, () => {
              drawIcon(ui, { ...at, w: 20, h: 20 }, "ship");
              drawText(ui, "Leave the helm", at.x + 28, at.y + 2, { size: 16 });
            });
            c.save();
            c.globalCompositeOperation = "destination-over";
            c.fillStyle = uiTheme.colors.text;
            c.fillRect(r.x, r.y, 230, r.h);
            c.restore();
          },
        },
        {
          label: "The bar: a gun in the hands, a skill that rests",
          height: 134,
          wide: true,
          draw: (r) => {
            drawBarTitle(
              ui,
              { ...r, h: 30 },
              {
                ...{ count: "6 / 30", name: "Frontier carbine", low: true },
                rest: "2 spare · R reload",
              },
            );
            drawBar(ui, { ...r, y: r.y + 38, h: 87 }, barPlaces);
          },
        },
        {
          label: "The same while it is arranged: free, fits, does not fit",
          height: 98,
          wide: true,
          draw: (r) => {
            drawBar(ui, { ...r, h: 87 }, [
              { ...barPlaces[0]!, id: "arrange-1", on: false },
              {
                ...{ id: "arrange-2", label: "Free", hint: "2", icon: "add" },
                empty: true,
              },
              {
                ...{ id: "arrange-3", label: "Fits", hint: "3", icon: "add" },
                ...{ empty: true, feedback: "accept" },
              },
              {
                ...{ ...barPlaces[3]!, id: "arrange-9" },
                feedback: "reject",
              },
            ]);
          },
        },
        {
          label: "Your health: full, and half gone",
          height: 172,
          draw: (r) => {
            for (const [i, health] of [100, 48].entries())
              ring(r, i * 150, { health: { health, maxHealth: 100 } });
          },
        },
        {
          label: "Nearly gone, outside in a suit",
          height: 172,
          draw: (r) =>
            ring(r, 0, {
              health: { health: 18, maxHealth: 100 },
              suit: {
                reserves: {
                  oxygenLitres: { current: 62, max: 90 },
                  batteryKJ: { current: 90, max: 300 },
                  propellantKg: { current: 1.1, max: 6 },
                },
              },
            }),
        },
        {
          label: "Key prompt",
          height: 26,
          draw: (r) =>
            drawKeyPrompt(ui, r.x, r.y, "B", "Cancel rescue beacon", {
              width: r.w,
            }),
        },
        {
          label: "Where a hit came from: one, two at once, fading, on white",
          height: 230,
          draw: (r) => {
            const step = Math.min(r.w / 4, 215);
            for (const [i, hits] of (
              [
                [[-0.6, 0.2]],
                [
                  [2.4, 0.2],
                  [0.3, 0.2],
                ],
                [[Math.PI, 0.78]],
                [[-Math.PI / 2, 0.2]],
              ] as const
            ).entries()) {
              const at = { x: r.x + step * (i + 0.5), y: r.y + 115 };
              if (i === 3) {
                ui.ctx.fillStyle = colors.text;
                ui.ctx.fillRect(at.x - step / 2, r.y, step, 230);
              }
              ui.ctx.fillStyle = i === 3 ? colors.panel : colors.textSecondary;
              ui.ctx.beginPath();
              ui.ctx.arc(at.x, at.y, 9, 0, Math.PI * 2);
              ui.ctx.fill();
              for (const [angle, age] of hits)
                drawHitDirection(ui, at, { angle, age });
            }
          },
        },
        {
          label: "Where the ship ends up when the pilot lets go now",
          height: 90,
          draw: (r) => {
            drawMarker(
              ui,
              { kind: "exit", dx: 0, dy: 1, distance: 986, label: "Stops" },
              r.x + 60,
              r.y + 22,
            );
            drawMarker(
              ui,
              {
                ...{ kind: "exit", dx: 0, dy: 1, distance: 200_300 },
                ...{ label: "Comes out", lines: ["Let go in 4 s"] },
              },
              r.x + 220,
              r.y + 22,
            );
          },
        },
        {
          label: "Tag over a bright hull",
          height: 40,
          draw: (r) => {
            ui.ctx.fillStyle = colors.text;
            ui.ctx.fillRect(r.x, r.y, 120, 40);
            drawValueTag(ui, "5.3 km", r.x + 60, r.y + 12, colors.warning);
          },
        },
      ],
      300,
    );
});

const layout = page("layout", "Layout", (ui) => ({ area }) => {
  const block = (r: Rect, label: string) => {
    drawSurface(ui, r, { kind: "inset", cut: 4 });
    drawText(ui, label, r.x + r.w / 2, r.y + r.h / 2 - 7, {
      size: 13,
      align: "center",
      color: palette.muted,
      width: r.w - 4,
    });
  };
  return drawSpecimens(ui, area, [
    {
      label: "Stack",
      height: 130,
      draw: (r) => {
        const stack = createStack(r);
        for (const h of [28, 40, 28]) block(stack.next(h), h + " px");
      },
    },
    {
      label: "Row, fixed and growing",
      height: 130,
      draw: (r) =>
        row({ ...r, h: 40 }, [48, { grow: 1 }, { grow: 2 }]).forEach(
          (cell, i) => block(cell, ["48", "1×", "2×"][i]),
        ),
    },
    {
      label: "Wrap",
      height: 130,
      draw: (r) =>
        wrapRow(r, [90, 60, 120, 80, 50, 100], 28).rects.forEach((cell) =>
          block(cell, Math.round(cell.w) + ""),
        ),
    },
    {
      label: "Grid, 70 px or wider",
      height: 130,
      draw: (r) =>
        autoGrid(r, 7, { minimum: 70, height: 34, gap: 6 }).rects.forEach(
          (cell, i) => block(cell, i + 1 + ""),
        ),
    },
  ]);
});

const lines = page("flow-lines", "Belts and pipes", (ui) => ({ area }) => {
  const samples: [string, FlowLineState][] = [
    ["Moving", "moving"],
    ["Nothing to carry", "idle"],
    ["Waiting for room", "held"],
    ["Broken", "broken"],
  ];
  return drawSpecimens(
    ui,
    area,
    samples.map(([label, state]) => ({
      label,
      height: 176,
      draw: (r) =>
        (["belt", "pipe", "hand"] as const).forEach((kind, i) => {
          const y = r.y + 24 + i * 50;
          drawFlowLine(ui, {
            from: { x: r.x + 8, y },
            to: { x: r.x + r.w - 8, y: y + 26 },
            kind,
            state,
          });
        }),
    })),
    250,
  );
});

const stage = page("stage", "Character stage", (ui) => {
  let chosen = 0;
  const names = [
    ["Nova", "Engineer", "engineer-helmet"],
    ["Dastari", "Explorer", "recon-helmet"],
    ["Rook Vega of the Northern Reach", "Security", "security-helmet"],
  ] as const;
  const pick = (i: number) => () => {
    chosen = i;
    ui.invalidate();
  };
  const slot = (i: number, r: Rect) =>
    drawCrewSlot(
      ui,
      `stage-slot-${Math.round(r.w)}-${i}`,
      r,
      {
        number: i + 1,
        name: names[i][0],
        role: names[i][1],
        portrait: componentImage(ui, names[i][2]),
      },
      chosen === i,
      pick(i),
    );
  return ({ area }) =>
    drawSpecimens(ui, area, [
      {
        label: "Frame and name plates",
        height: 250,
        draw: (r) => {
          const w = Math.min(130, r.w * 0.4);
          const x = r.x + (r.w - w) / 2;
          drawHoloFrame(ui, { x, y: r.y + 4, w, h: 180 });
          drawHologram(
            ui,
            "gallery-empty",
            { x, y: r.y + 4, w, h: 180 },
            "Choose next",
            pick((chosen + 1) % 3),
            { empty: true },
          );
          drawNamePlate(
            ui,
            { x: x + 5, y: r.y + 196, w: w - 10, h: 46 },
            { name: names[chosen][0], detail: names[chosen][1], emphasis: 1 },
          );
          const side = Math.min(90, (r.w - w) / 2 - 14);
          [r.x + 4, r.x + r.w - side - 4].forEach((left, n) =>
            drawNamePlate(
              ui,
              { x: left, y: r.y + 176, w: side, h: 38 },
              {
                name: names[(chosen + n + 1) % 3][0],
                detail: names[(chosen + n + 1) % 3][1],
              },
            ),
          );
        },
      },
      {
        label: "Portraits: picture, none, loading",
        height: 90,
        draw: (r) =>
          [0, 1, 2].forEach((i) =>
            drawPortrait(
              ui,
              { x: r.x + i * 84, y: r.y, w: 74, h: 80 },
              i ? undefined : componentImage(ui, names[chosen][2]),
              { pending: i === 2 },
            ),
          ),
      },
      {
        label: "Slots on a phone",
        height: 96,
        draw: (r) => {
          const w = Math.min(87, (r.w - 18) / 4);
          for (const i of [0, 1, 2])
            slot(i, { x: r.x + i * (w + 6), y: r.y, w, h: 86 });
          drawAddSlot(
            ui,
            "stage-add",
            { x: r.x + 3 * (w + 6), y: r.y, w, h: 86 },
            { label: "Create new crew", short: "Create", action: () => {} },
          );
        },
      },
      {
        label: "Slots in a low window",
        height: 210,
        draw: (r) => {
          const w = Math.min(224, r.w);
          for (const i of [0, 1])
            slot(i, { x: r.x, y: r.y + i * 67, w, h: 62 });
          drawAddSlot(
            ui,
            "stage-add-low",
            { x: r.x, y: r.y + 134, w, h: 62 },
            {
              label: "Create new crew",
              detail: "1 free slot",
              action: () => {},
            },
          );
        },
      },
    ]);
});

const target = page("target", "Character select pieces", (ui) => {
  let slot = 0;
  const slots = [
    {
      name: "Dastari",
      role: "Explorer",
      level: "Lv. 12",
      image: "recon-helmet",
    },
    {
      name: "Nova",
      role: "Engineer",
      level: "Lv. 8",
      image: "engineer-helmet",
    },
    {
      name: "Rook",
      role: "Security",
      level: "Lv. 6",
      image: "security-helmet",
    },
  ];
  const details = (): CrewDetails => ({
    name: slots[slot].name,
    level: slots[slot].level,
    quote: "Further tomorrows, together.",
    facts: [
      { icon: "helm", label: "Role", value: slots[slot].role },
      { icon: "ship", label: "Ship", value: "Wren" },
    ],
    vitals: [
      {
        label: "Health",
        icon: "heart",
        value: 100,
        maximum: 100,
        color: colors.health,
      },
      {
        label: "Shield",
        icon: "shield",
        value: 256,
        maximum: 320,
        color: colors.shield,
      },
      {
        label: "Energy",
        icon: "bolt",
        value: 108,
        maximum: 150,
        color: colors.energy,
      },
      {
        label: "Stamina",
        icon: "stamina",
        value: 92,
        maximum: 120,
        color: colors.stamina,
      },
    ],
    loadout: [
      {
        slot: "Primary",
        name: "Pistol",
        detail: "Versatile sidearm",
        icon: "pistol",
      },
      {
        slot: "Secondary",
        name: "Multi-tool",
        detail: "Build, repair and interact",
        icon: "repair",
      },
    ],
    equipment: [
      {
        id: "jetpack",
        name: "Jetpack",
        icon: "jetpack",
        media: componentImage(ui, "engineer-back"),
      },
      { id: "scanner", name: "Scanner", icon: "scan" },
      { id: "mask", name: "Oxygen mask", icon: "oxygen" },
      { id: "instinct", name: "Explorer's instinct", icon: "crosshair" },
    ],
    footer: "New places. Brighter people.",
  });
  let detailHeight = 660;
  return ({ area }) => {
    const narrow = area.w < 780;
    const slotH = narrow ? 78 : 84;
    const list = { x: area.x, y: area.y, w: narrow ? area.w : 378, h: 0 };
    list.h = 62 + 4 * (slotH + 8) + 8;
    ui.panel(list);
    drawSectionHeading(
      ui,
      { x: list.x + 20, y: list.y + 14, w: list.w - 40, h: 22 },
      "Crew slots",
      { caption: "Select a crew member", size: 21 },
    );
    slots.forEach((entry, i) =>
      drawCrewSlot(
        ui,
        "slot-" + i,
        {
          x: list.x + 11,
          y: list.y + 66 + i * (slotH + 8),
          w: list.w - 22,
          h: slotH,
        },
        { ...entry, number: i + 1, portrait: componentImage(ui, entry.image) },
        slot === i,
        () => {
          slot = i;
          ui.invalidate();
        },
      ),
    );
    drawAddSlot(
      ui,
      "slot-new",
      {
        x: list.x + 11,
        y: list.y + 66 + 3 * (slotH + 8),
        w: list.w - 22,
        h: slotH - 6,
      },
      { label: "Create new crew", detail: "1 slot free", action: () => {} },
    );
    const panel = narrow
      ? { x: area.x, y: list.y + list.h + 16, w: area.w, h: detailHeight }
      : {
          x: area.x + 402,
          y: area.y,
          w: Math.min(372, area.w - 402),
          h: detailHeight,
        };
    ui.panel(panel, true);
    detailHeight = drawCrewDetails(
      ui,
      "crew-details",
      panel,
      details(),
      () => {},
    );
    const top = Math.max(list.y + list.h, panel.y + detailHeight) + 16;
    const actions = [
      {
        id: "play",
        label: "Play",
        icon: "play" as KitIcon,
        primary: true,
        action: () => {},
      },
      {
        id: "new",
        label: "New character",
        icon: "add" as KitIcon,
        action: () => {},
      },
      {
        id: "customize",
        label: "Customize",
        icon: "repair" as KitIcon,
        action: () => {},
      },
      {
        id: "back",
        label: "Back",
        icon: "chevron-left" as KitIcon,
        action: () => {},
      },
    ];
    const height = area.w >= 900 ? 84 : 120;
    drawActionFooter(
      ui,
      { x: area.x, w: area.w, bottom: top + height },
      actions,
      {
        prompt: ["Select a crew member", "to continue."],
      },
    );
    return top + height - area.y + 12;
  };
});

export const displayPages: readonly KitPage[] = [
  identity,
  cards,
  loading,
  text,
  media,
  status,
  hud,
  layout,
  lines,
  stage,
  target,
];
