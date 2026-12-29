/** What the designs share: words, figures and small pieces, all drawn with the interface kit. */
import {
  drawButton,
  buttonWidth,
} from "../../packages/canvas-ui/src/kit/display/button";
import {
  drawIcon,
  type KitIcon,
} from "../../packages/canvas-ui/src/kit/display/icon";
import {
  clampLines,
  drawText,
  textWidth,
  type TextOptions,
} from "../../packages/canvas-ui/src/kit/display/text";
import { requestIcon } from "../../packages/canvas-ui/src/inventory";
import type { Rect } from "../../packages/canvas-ui/src/layout";
import {
  palette,
  rgba,
  type CanvasUI,
} from "../../packages/canvas-ui/src/toolkit";
import {
  def,
  DOES,
  GROUPS,
  ofKind,
  parts,
  readings,
  SAMPLE,
  type GroupId,
  type Part,
  type StateId,
} from "./ship";

export const S = {
  view: "a",
  tab: "Systems",
  state: "well" as StateId,
  group: "cargo" as GroupId | "all" | "trouble",
  kind: "",
  id: "",
  search: "",
  scroll: 0,
};
export const go = (ui: CanvasUI, next: Partial<typeof S>) => {
  Object.assign(S, next);
  ui.invalidate();
};
export const LIGHT = "#6fd8ff",
  ENERGY = "#ffd25e",
  WARM = "#ff9a4a",
  IVORY = "#f3ecdb",
  NAVY = "#101d47",
  CRIMSON = "#d3213f";
export const n = (v: number, digits = 0) =>
  v.toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
export const say = (
  ui: CanvasUI,
  words: string,
  x: number,
  y: number,
  size = 16,
  color = palette.text,
  more: TextOptions = {},
) => drawText(ui, words, x, y, { size, color, ...more });
export function para(
  ui: CanvasUI,
  words: string,
  x: number,
  y: number,
  w: number,
  size = 16,
  color = palette.muted,
  lines = 6,
) {
  const all = clampLines(
    ui,
    words.replace(/(\d) (?=(m|t|kW|km|s)\b)/g, "$1\u00a0"),
    w,
    lines,
    size,
    "label",
  ).lines;
  all.forEach((line, i) =>
    say(ui, line, x, y + i * Math.round(size * 1.35), size, color),
  );
  return all.length * Math.round(size * 1.35);
}
export function heading(
  ui: CanvasUI,
  words: string,
  x: number,
  y: number,
  w: number,
  trailing = "",
) {
  say(ui, words, x, y, 15, palette.muted, { width: w });
  if (trailing)
    say(ui, trailing, x + w, y, 15, palette.muted, { align: "right" });
  ui.ctx.fillStyle = rgba("#3a5191", 0.8);
  ui.ctx.fillRect(x, y + 22, w, 1);
  return 34;
}
export const icon = (
  ui: CanvasUI,
  name: KitIcon,
  x: number,
  y: number,
  size: number,
  color: string,
) => drawIcon(ui, { x, y, w: size, h: size }, name, { color });
export function partPicture(
  ui: CanvasUI,
  kind: string,
  r: Rect,
  faint = false,
) {
  const i = requestIcon(ui, `/assets/ship-components/icons-r001/${kind}.webp`);
  if (!i?.complete || !i.naturalWidth) return;
  const s = Math.min(r.w / i.naturalWidth, r.h / i.naturalHeight),
    w = i.naturalWidth * s,
    h = i.naturalHeight * s;
  ui.ctx.save();
  ui.ctx.globalAlpha *= faint ? 0.4 : 1;
  ui.ctx.imageSmoothingQuality = "high";
  ui.ctx.drawImage(i, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
  ui.ctx.restore();
}
export const fill = (ui: CanvasUI, r: Rect, color: string) => {
  ui.ctx.fillStyle = color;
  ui.ctx.fillRect(r.x, r.y, r.w, r.h);
};
/** Something to press without a look of its own. */
export function press(
  ui: CanvasUI,
  id: string,
  label: string,
  rect: Rect,
  action: () => void,
) {
  ui.hits.push({ id, label, rect, action } as never);
  return ui.hover === id || ui.focus === id;
}
export function bar(
  ui: CanvasUI,
  r: Rect,
  share: number,
  color: string,
  cells = 0,
) {
  fill(ui, r, "#1b2c63");
  fill(ui, { ...r, w: r.w * Math.max(0, Math.min(1, share)) }, color);
  for (let i = 1; i < cells; i++)
    fill(
      ui,
      { x: r.x + (r.w * i) / cells - 1, y: r.y, w: 2, h: r.h },
      "#0d1a42",
    );
}
export const button = (
  ui: CanvasUI,
  id: string,
  label: string,
  x: number,
  y: number,
  w: number,
  h: number,
  run: () => void,
  options = {},
) =>
  drawButton(
    ui,
    id,
    label,
    { x, y, w: w || buttonWidth(ui, label, options) + 24, h },
    run,
    options,
  );
export { textWidth };

// ---- what the parts say

export const read = () => readings(S.state);
export type Tone = "good" | "warning" | "danger" | "idle";
export const toneInk = (t: Tone) =>
  t === "good"
    ? palette.green
    : t === "warning"
      ? palette.gold
      : t === "danger"
        ? "#ff6076"
        : palette.muted;
/** One state for one part, in words a player uses. */
export function told(p: Part): { tone: Tone; words: string } {
  const r = read().get(p.id);
  if (S.state === "damaged" && p.id === "rad-5")
    return { tone: "warning", words: "Damaged, works at 55%" };
  if (!r) return { tone: "idle", words: "In place" };
  if (r.tone === "danger")
    return {
      tone: "danger",
      words: r.state === "No power" ? "No power" : r.state,
    };
  if (S.state === "dark" && def(p.kind).power.generationKw)
    return { tone: "danger", words: "Does not run" };
  if (p.kind === "capacitor.lg")
    return {
      tone: S.state === "dark" ? "danger" : "good",
      words:
        S.state === "fight"
          ? "43% charged"
          : S.state === "dark"
            ? "Empty"
            : "100% charged",
    };
  const words: Record<string, string> = {
    "In place": "Works",
    On: "Ready",
    Runs: "Works",
  };
  return {
    tone: r.tone === "warning" ? "warning" : "good",
    words: words[r.state] ?? r.state,
  };
}
export const TROUBLE_WHY: Record<string, string> = {
  "rcs-e": "The ship turns a little slower to one side.",
  "rad-5": "It gives away 220 instead of 400 kW of heat.",
};
export const troubled = () =>
  S.state === "damaged"
    ? ["rcs-e", "rad-5"]
    : S.state === "dark"
      ? ["reactor-p", "reactor-s"]
      : [];
export function kindState(kind: string): { tone: Tone; words: string } {
  const all = ofKind(kind).map((p) => told(p)),
    bad = all.filter((t) => t.tone !== "good" && t.tone !== "idle");
  if (all.length === 1) return all[0]!;
  if (bad.length)
    return {
      tone: bad.some((b) => b.tone === "danger") ? "danger" : "warning",
      words:
        bad[0]!.tone === "warning"
          ? `${bad.length} of ${all.length} damaged`
          : bad[0]!.words === "Destroyed"
            ? `${bad.length} of ${all.length} destroyed`
            : `${all.length - bad.length} of ${all.length} work`,
    };
  return { tone: "good", words: `${all.length} of ${all.length} work` };
}
export const kindsShown = () => {
  const s = S.search.trim().toLowerCase();
  if (s)
    return [...new Set(parts.map((p) => p.kind))].filter((k) =>
      `${def(k).name} ${DOES[k]}`.toLowerCase().includes(s),
    );
  if (S.group === "trouble")
    return [
      ...new Set(troubled().map((id) => parts.find((p) => p.id === id)!.kind)),
    ];
  return S.group === "all" ? [] : GROUPS.find((g) => g.id === S.group)!.kinds;
};
export const nameOf = (kind: string) => def(kind).name.toUpperCase();

/** The figures that say what a part can do. All from the catalogue or from what the player's own ship reports. */
export function facts(kind: string): [string, string][] {
  const d = def(kind),
    { idleKw, activeKw } = d.power,
    needs: [string, string][] =
      activeKw && !d.power.generationKw
        ? [
            [
              "Power",
              idleKw === activeKw
                ? `${n(activeKw, activeKw % 1 ? 1 : 0)} kW`
                : `${n(idleKw, idleKw % 1 ? 1 : 0)} kW at rest, ${n(activeKw)} kW at work`,
            ],
          ]
        : [],
    ammo = SAMPLE.ammo[kind];
  const more: Record<string, [string, string][]> = {
    "tractor-projector.md": [
      ["Reach", "220 m"],
      ["Pulls", "up to 40 t"],
    ],
    "railgun.lg": [
      ["Reach", "4,200 m"],
      ["Each shot", "2,400 kJ from the capacitor"],
    ],
    "missile-pod.md": [["Reach", "4,000 m"]],
    "flak-cannon.md": [["Reach", "800 m"]],
    "point-defense.md": [["Reach", "800 m"]],
    "shield-generator.lg": [
      ["Shield", "6,500, full"],
      ["Refills", "150 a second, 6 s after a hit"],
    ],
    "reactor.lg": [["Makes", "up to 1,800 kW each"]],
    "battery.lg": [
      ["Holds", "160 kWh"],
      ["Gives", "up to 800 kW"],
    ],
    "radiator.lg": [["Cooling", "400 kW each"]],
    "sensor-dish.md": [["Reach", "6,000 m"]],
    "drone-bay.lg": [
      ["Drones", "4"],
      ["Reach", "3,500 m"],
    ],
    "fuel-tank.lg": [["Fuel", `${n(SAMPLE.fuel * 4500)} of 4,500 l`]],
    "ion-drive.xl": [["Share of the thrust", "see Propulsion"]],
  };
  return [
    ...(more[kind] ?? []),
    ...(ammo
      ? [["Rounds", `${n(ammo[0])} of ${n(ammo[1])}`] as [string, string]]
      : []),
    ...needs,
  ].filter(([, v]) => !v.startsWith("see"));
}

// ---- the capacitor

const FULL_KJ = 12_600;
export const charge = () =>
  S.state === "fight" ? 0.43 : S.state === "dark" ? 0 : 1;
export function capacitor() {
  const kj = FULL_KJ * charge();
  return {
    share: charge(),
    kj,
    full: FULL_KJ,
    shots: Math.floor(kj / 2400),
    refill: (FULL_KJ - kj) / 1000,
    /** Below zero it is being drawn from. The reading exists for the own ship. */
    flow: S.state === "fight" ? -1240 : 0,
  };
}
export const CONSUMERS: readonly {
  kind: string;
  name: string;
  words: string;
  short: string;
  now?: string;
  none?: boolean;
}[] = [
  {
    kind: "shield-generator.lg",
    name: "SHIELD",
    words: "Fills again after a hit, up to 520 kW",
    short: "up to 520 kW",
    now: "Filling",
  },
  {
    kind: "railgun.lg",
    name: "2 RAILGUNS",
    words: "2,400 kJ for each shot",
    short: "2,400 kJ a shot",
    now: "Firing",
  },
  {
    kind: "ion-drive.xl",
    name: "2 ION DRIVES",
    words: "At full thrust, up to 480 kW each",
    short: "up to 480 kW each",
    now: "Cruising",
  },
  {
    kind: "tractor-projector.md",
    name: "TRACTOR BEAM",
    words: "While it pulls, up to 160 kW",
    short: "up to 160 kW",
    now: "Off",
  },
  {
    kind: "",
    name: "BIG LASERS",
    words: "None on this ship",
    short: "none on this ship",
    none: true,
  },
];
/** The charge with everything that lives from it. */
export function capacitorBlock(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  big = false,
) {
  const c = capacitor(),
    tone = c.share > 0.5 ? ENERGY : c.share > 0.2 ? palette.gold : "#ff6076",
    top = y;
  say(ui, `${n(c.share * 100)}%`, x, y, big ? 46 : 36, tone);
  const shots = c.shots
    ? `Enough for ${c.shots} railgun shots`
    : "Too little for a railgun shot";
  const lx = x + (big ? 122 : 100);
  say(ui, shots, lx, y + (big ? 6 : 2), 17, palette.text, {
    width: w - (lx - x),
  });
  say(
    ui,
    c.share === 0
      ? "Fills when a reactor runs"
      : c.share === 1
        ? "Full"
        : `Full again in ${Math.ceil(c.refill)} s of rest`,
    lx,
    y + (big ? 29 : 23),
    15,
    palette.muted,
    { width: w - (lx - x) },
  );
  y += big ? 60 : 48;
  bar(ui, { x, y, w, h: 16 }, c.share, tone, 5);
  y += 24;
  say(ui, `${n(c.kj)} of ${n(c.full)} kJ`, x, y, 15, palette.muted);
  say(
    ui,
    c.flow
      ? `▼ ${n(-c.flow)} kW going out`
      : c.share
        ? "Nothing draws now"
        : "",
    x + w,
    y,
    15,
    c.flow ? tone : palette.muted,
    { align: "right" },
  );
  y += 32;
  y += heading(ui, "Draws from it", x, y, w);
  for (const u of CONSUMERS) {
    const on =
        S.state === "fight" && (u.now === "Filling" || u.now === "Firing"),
      ink = u.none ? palette.muted : palette.text;
    if (u.kind) partPicture(ui, u.kind, { x, y: y - 3, w: 40, h: 40 });
    else icon(ui, "crosshair", x + 8, y + 5, 24, palette.muted);
    say(ui, u.name, x + 52, y - 1, 16, ink);
    say(ui, u.words, x + 52, y + 18, 14, palette.muted, { width: w - 52 });
    if (on) say(ui, u.now!, x + w, y - 1, 15, ENERGY, { align: "right" });
    y += 47;
  }
  return y - top;
}
