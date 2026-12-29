/** The other tabs in the language of direction A: the same ship, a few large figures, the rest behind "Details". */
import type { Rect } from "../../packages/canvas-ui/src/layout";
import {
  palette,
  rgba,
  type CanvasUI,
} from "../../packages/canvas-ui/src/toolkit";
import {
  bar,
  button,
  capacitor,
  capacitorBlock,
  ENERGY,
  fill,
  go,
  heading,
  icon,
  kindState,
  LIGHT,
  n,
  nameOf,
  para,
  partPicture,
  press,
  S,
  say,
  toneInk,
  told,
  troubled,
  TROUBLE_WHY,
  WARM,
} from "./common";
import { drawShip, placeShip, type MapView } from "./map";
import { def, flight, loudness, ofKind, part, parts, SAMPLE } from "./ship";

interface Big {
  value: string;
  unit?: string;
  name: string;
  words: string;
  tone?: string;
  tab?: string;
}
/** One large figure with the sentence that makes it useful. No box round it. */
export function tile(ui: CanvasUI, r: Rect, b: Big) {
  const over =
    b.tab &&
    press(ui, `ship-big-${b.name}`, b.name, r, () => go(ui, { tab: b.tab! }));
  fill(ui, { ...r, h: 2 }, over ? LIGHT : "#3a5191");
  say(ui, b.name, r.x, r.y + 14, 17, palette.muted, { width: r.w });
  const w = say(ui, b.value, r.x, r.y + 38, 50, b.tone ?? palette.text, {
    width: r.w,
  });
  if (b.unit)
    say(ui, b.unit, r.x + w + 9, r.y + 62, 22, palette.muted, {
      width: r.w - w - 9,
    });
  para(ui, b.words, r.x, r.y + 98, r.w, 16, palette.text, 3);
}
function page(
  ui: CanvasUI,
  r: Rect,
  view: MapView,
  big: readonly Big[],
  side: (r: Rect) => void,
  extra?: (ship: Rect) => void,
  zoom = 1,
) {
  const sideW = Math.min(440, 350 + r.w * 0.02),
    w = r.w - sideW - 44,
    ship = { x: r.x, y: r.y, w, h: r.h - 176 },
    placed = placeShip(
      { x: ship.x, y: ship.y + 6, w: ship.w, h: ship.h - 12 },
      zoom,
    );
  drawShip(ui, ship, view, placed);
  extra?.(ship);
  const tw = (w - 32 * (big.length - 1)) / big.length;
  big.forEach((b, i) =>
    tile(ui, { x: r.x + i * (tw + 32), y: r.y + r.h - 156, w: tw, h: 156 }, b),
  );
  side({ x: r.x + r.w - sideW, y: r.y, w: sideW, h: r.h });
  return placed;
}
const details = (ui: CanvasUI, r: Rect, words: string) => {
  button(
    ui,
    "ship-details",
    "Details",
    r.x + r.w - 130,
    r.y + r.h - 44,
    130,
    44,
    () => {},
    { icon: "list-ordered" },
  );
  para(ui, words, r.x, r.y + r.h - 42, r.w - 146, 14, palette.muted, 2);
};
function shares(
  ui: CanvasUI,
  x: number,
  y: number,
  w: number,
  rows: readonly {
    name: string;
    kind?: string;
    value: number;
    words: string;
    color: string;
  }[],
  max: number,
) {
  for (const row of rows) {
    if (row.kind) partPicture(ui, row.kind, { x, y: y - 2, w: 42, h: 42 });
    const l = row.kind ? x + 54 : x,
      lw = x + w - l;
    say(ui, row.name, l, y, 16, palette.text, { width: lw - 90 });
    say(ui, row.words, x + w, y, 16, palette.text, { align: "right" });
    bar(ui, { x: l, y: y + 24, w: lw, h: 9 }, row.value / max, row.color);
    y += 52;
  }
  return y;
}
function kindRow(ui: CanvasUI, x: number, y: number, w: number, kind: string) {
  const s = kindState(kind);
  partPicture(ui, kind, { x, y: y - 4, w: 46, h: 46 });
  say(ui, nameOf(kind), x + 58, y, 17, palette.text, { width: w - 58 });
  say(ui, s.words, x + 58, y + 21, 15, toneInk(s.tone));
  return 54;
}
const FUEL = SAMPLE.fuel * 4500;
export function drawTab(ui: CanvasUI, r: Rect) {
  const f = flight(S.state),
    dark = S.state === "dark",
    bad = troubled(),
    used = dark ? 0 : 246.7,
    c = capacitor();
  if (S.tab === "Overview") {
    const head = dark
      ? ["The ship has no power", "#ff6076", "Start a reactor in Engineering."]
      : bad.length
        ? [
            "Ready to fly",
            palette.gold,
            `${bad.length} of 59 parts need repair. None of them stops you.`,
          ]
        : ["Ready to fly", palette.green, "All 59 parts work."];
    page(
      ui,
      r,
      bad.length
        ? {
            layer: "roof",
            rest: 0.8,
            lit: bad.map((id) => ({
              id,
              color: told(part(id)).tone === "danger" ? "#ff5069" : "#ffb43c",
              strong: true,
            })),
          }
        : { layer: "roof" },
      [
        {
          name: "Speed limit",
          value: "200",
          unit: "m/s",
          words: "You reach it in 37 seconds.",
          tab: "Propulsion",
        },
        {
          name: "Shield",
          value: dark ? "0" : "6,500",
          words: dark
            ? "Off without power."
            : "Full. Fills again 6 seconds after a hit.",
          tone: dark ? "#ff6076" : undefined,
          tab: "Systems",
        },
        {
          name: "Fuel",
          value: n(SAMPLE.fuel * 100),
          unit: "%",
          words: `${n(FUEL)} of 4,500 litres.`,
          tab: "Propulsion",
        },
        {
          name: "Power in use",
          value: dark ? "0" : "7",
          unit: "%",
          words: dark ? "Nothing runs." : "3,353 kW to spare.",
          tab: "Power",
        },
        {
          name: "Cooling in use",
          value: dark ? "0" : S.state === "damaged" ? "54" : "50",
          unit: "%",
          words: dark ? "Nothing makes heat." : "Enough, even in a fight.",
          tab: "Heat",
        },
      ],
      (s) => {
        para(ui, head[0]!, s.x, s.y + 4, s.w, 34, head[1]!, 2);
        const y0 = s.y + (dark ? 100 : 54);
        let y = y0 + para(ui, head[2]!, s.x, y0, s.w, 18, palette.text, 3) + 26;
        if (bad.length) {
          y += heading(ui, "Needs attention", s.x, y, s.w);
          for (const id of bad) {
            const p = part(id),
              t = told(p);
            partPicture(ui, p.kind, { x: s.x, y, w: 56, h: 56 });
            say(ui, nameOf(p.kind), s.x + 68, y + 2, 17, palette.text, {
              width: s.w - 68,
            });
            y +=
              24 +
              para(ui, p.place + ".", s.x + 68, y + 25, s.w - 68, 15, LIGHT, 2);
            y +=
              para(
                ui,
                TROUBLE_WHY[id] ?? "Does not run.",
                s.x + 68,
                y + 3,
                s.w - 68,
                15,
                toneInk(t.tone),
                2,
              ) + 18;
          }
          button(
            ui,
            "ship-trouble",
            "Show them on the ship",
            s.x,
            y,
            s.w,
            44,
            () => go(ui, { tab: "Systems", group: "trouble" }),
            { variant: "primary", icon: "eye" },
          );
          y += 66;
        }
        if (!dark) {
          y += heading(ui, "Capacitor", s.x, y, s.w);
          say(ui, `${n(c.share * 100)}%`, s.x, y, 34, ENERGY);
          say(ui, `Enough for ${c.shots} railgun shots`, s.x + 98, y + 2, 16);
          bar(
            ui,
            { x: s.x + 98, y: y + 28, w: s.w - 98, h: 9 },
            c.share,
            ENERGY,
            5,
          );
          y += 68;
        }
        y += heading(ui, "The ship", s.x, y, s.w);
        for (const [a, b] of [
          ["Size", "Class L, 40 × 20 m"],
          ["Weight now", "168.2 t"],
          ["Weight empty", "162.4 t"],
          ["Beds", "7"],
        ]) {
          say(ui, a!, s.x, y, 17, palette.muted);
          say(ui, b!, s.x + s.w, y, 17, palette.text, { align: "right" });
          y += 29;
        }
      },
    );
  }
  if (S.tab === "Propulsion") {
    const engines = parts.filter((p) => def(p.kind).propulsion);
    const placed = page(
      ui,
      r,
      {
        layer: "roof",
        lit: engines.map((p) => ({
          id: p.id,
          color: p.kind === "rcs.md" ? LIGHT : WARM,
        })),
      },
      [
        {
          name: "To full speed",
          value: "37",
          unit: "s",
          words: "From standing still to 200 m/s.",
        },
        {
          name: "To stop: turn round and brake",
          value: "42",
          unit: "s",
          words: "The fast way. It takes 4.7 km.",
          tone: palette.green,
        },
        {
          name: "To stop: brake straight ahead",
          value: "67",
          unit: "s",
          words: "Your nose stays forward. It takes 6.7 km.",
        },
        {
          name: "To turn right round",
          value: "4.8",
          unit: "s",
          words: "A full circle takes 8 seconds.",
        },
      ],
      (s) => {
        let y = s.y + heading(ui, "What pushes", s.x, s.y + 4, s.w) + 8;
        for (const k of ["ion-drive.xl", "thrust-block.lg", "rcs.md"])
          y += kindRow(ui, s.x, y, s.w, k);
        y += 12 + heading(ui, "Fuel", s.x, y + 12, s.w);
        say(ui, `${n(SAMPLE.fuel * 100)}%`, s.x, y, 34);
        say(ui, `${n(FUEL)} of 4,500 l`, s.x + s.w, y + 13, 16, palette.muted, {
          align: "right",
        });
        bar(ui, { x: s.x, y: y + 48, w: s.w, h: 12 }, SAMPLE.fuel, LIGHT);
        y += 84;
        y += heading(ui, "Weight", s.x, y, s.w);
        y +=
          para(
            ui,
            "168.2 t. The weight sits 4.1 m behind the middle of the ship, almost on the centre line.",
            s.x,
            y,
            s.w,
            17,
            palette.text,
          ) + 12;
        details(ui, s, "Thrust in kN, each engine, history");
      },
      undefined,
      0.8,
    );
    const arrow = (
      u: number,
      v: number,
      du: number,
      dv: number,
      a: number,
      words: string,
    ) => {
      const ctx = ui.ctx,
        [x, y] = placed.at(u, v),
        len = 16 + a * 9,
        ex = x + du * len,
        ey = y - dv * len;
      ctx.strokeStyle = ctx.fillStyle = palette.text;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ex + du * 20, ey - dv * 20);
      ctx.lineTo(ex - dv * 13, ey - du * 13);
      ctx.lineTo(ex + dv * 13, ey + du * 13);
      ctx.fill();
      const tx = x + du * (len / 2),
        ty = dv ? ey + (dv > 0 ? -26 : 8) : y + 16;
      say(
        ui,
        words,
        dv ? x + 28 : tx,
        dv ? ty + (dv > 0 ? 10 : -4) : ty,
        17,
        palette.text,
        { align: dv ? "left" : "center" },
      );
      say(
        ui,
        n(a, 1),
        dv ? x + 28 : tx,
        dv ? ty + (dv > 0 ? 32 : -28) : y - 42,
        24,
        palette.text,
        { align: dv ? "left" : "center" },
      );
    };
    say(
      ui,
      "Arrows: metres a second gained in every second",
      r.x,
      r.y + r.h - 196,
      14,
      palette.muted,
    );
    arrow(41.6, 0, 1, 0, 5.4, "Forward");
    arrow(-9, 0, -1, 0, 3, "Backward");
    arrow(21, 11.2, 0, 1, 7.2, "Sideways");
    arrow(21, -11.2, 0, -1, 7.2, "Sideways");
  }
  if (S.tab === "Power") {
    const lit = [
      ...["reactor-p", "reactor-s", "battery"].map((id) => ({
        id,
        color: LIGHT,
      })),
      { id: "capacitor", color: ENERGY, strong: true },
    ];
    page(
      ui,
      r,
      { layer: "inside", lit },
      [
        {
          name: "In use now",
          value: dark ? "0" : "7",
          unit: "%",
          words: `${n(used)} of 3,600 kW from two reactors.`,
        },
        {
          name: "To spare",
          value: dark ? "0" : "3,353",
          unit: "kW",
          words: "Everything at full work together needs 2,656 kW.",
          tone: dark ? "#ff6076" : palette.green,
        },
        {
          name: "If both reactors stop",
          value: dark ? "0" : "40",
          unit: "min",
          words: dark
            ? "The battery is empty."
            : "The battery keeps everything running that runs now.",
        },
      ],
      (s) => {
        let y =
          s.y +
          heading(
            ui,
            "Capacitor, for shields and heavy guns",
            s.x,
            s.y + 4,
            s.w,
          ) +
          8;
        y += capacitorBlock(ui, s.x, y, s.w, true) + 14;
        y += heading(ui, "Battery", s.x, y, s.w);
        say(ui, dark ? "0%" : "100%", s.x, y, 30);
        say(
          ui,
          "160 kWh, gives up to 800 kW",
          s.x + s.w,
          y + 10,
          16,
          palette.muted,
          { align: "right" },
        );
        bar(ui, { x: s.x, y: y + 42, w: s.w, h: 12 }, dark ? 0 : 1, LIGHT);
        details(ui, s, "Every part, every line, history");
      },
      (ship) => tags(ui, ship),
    );
  }
  if (S.tab === "Heat") {
    const sources = f.systems
      .filter((x) => x.thermal > 0)
      .map((x) => ({ ...x, kind: part(x.id.replace(/^mount:/, "")).kind }));
    const by = [...new Set(sources.map((x) => x.kind))]
      .map((kind) => ({
        kind,
        value: sources
          .filter((x) => x.kind === kind)
          .reduce((a, x) => a + x.thermal, 0),
      }))
      .sort((a, b) => b.value - a.value);
    page(
      ui,
      r,
      {
        layer: "roof",
        lit: [
          ...ofKind("radiator.lg").map((p) => ({ id: p.id, color: LIGHT })),
          ...["reactor-p", "reactor-s", "shieldgen", "tractor"].map((id) => ({
            id,
            color: WARM,
          })),
        ],
      },
      [
        {
          name: "Cooling in use",
          value: "50",
          unit: "%",
          words: `${n(f.heat!)} of ${n(f.rejection)} kW.`,
        },
        {
          name: "Room for more",
          value: n(f.rejection - f.heat!),
          unit: "kW",
          words:
            "Everything at full work together makes 2,025 kW. Still enough.",
          tone: palette.green,
        },
        {
          name: "Radiators you can lose",
          value: "3",
          unit: "of 6",
          words:
            "As much as the ship makes now. With a fourth one gone it gets too hot.",
        },
      ],
      (s) => {
        let y =
          s.y +
          heading(
            ui,
            "Where the heat comes from",
            s.x,
            s.y + 4,
            s.w,
            "at full work",
          ) +
          10;
        const top = by.slice(0, 5),
          rest = by.slice(5).reduce((a, x) => a + x.value, 0);
        y =
          shares(
            ui,
            s.x,
            y,
            s.w,
            [
              ...top.map((x) => ({
                name: `${ofKind(x.kind).length > 1 ? ofKind(x.kind).length + " × " : ""}${nameOf(x.kind)}`,
                kind: x.kind,
                value: x.value,
                words: `${n(x.value)} kW`,
                color: WARM,
              })),
              {
                name: "Everything else",
                value: rest,
                words: `${n(rest)} kW`,
                color: "#8a6a4e",
              },
            ],
            by[0]!.value,
          ) + 12;
        y += heading(ui, "Where it goes", s.x, y, s.w) + 4;
        y += kindRow(ui, s.x, y, s.w, "radiator.lg");
        y += kindRow(ui, s.x, y, s.w, "coolant-pump.lg");
        details(ui, s, "Every part, heat of each gun, history");
      },
      (ship) => {
        say(ui, "■ makes heat", ship.x + 4, ship.y + 6, 16, WARM);
        say(ui, "■ gives it away", ship.x + 4, ship.y + 30, 16, LIGHT);
      },
    );
  }
  if (S.tab === "Signature") {
    const sig = f.signal!,
      all = sig.em + sig.thermal + sig.mass,
      still = Math.sqrt(sig.mass) * 6;
    const placed = page(
      ui,
      r,
      {
        layer: "roof",
        rest: 0.75,
        lit: [
          { id: "shieldgen", color: WARM },
          { id: "tractor", color: WARM },
          { id: "reactor-p", color: WARM },
          { id: "reactor-s", color: WARM },
        ],
      },
      [
        {
          name: "You are seen from",
          value: "6.0",
          unit: "km",
          words:
            "By a ship with a sensor dish like yours. That is as far as it can look.",
        },
        {
          name: "With all machines off",
          value: n(still, 1),
          unit: "km",
          words: "Only the hull is left to see.",
          tone: palette.green,
        },
        {
          name: "What gives you away",
          value: "Electronics",
          words:
            "More than heat and size. The reactors and the shield generator are the loudest.",
        },
      ],
      (s) => {
        let y = s.y + heading(ui, "What others notice", s.x, s.y + 4, s.w) + 8;
        y =
          shares(
            ui,
            s.x,
            y,
            s.w,
            [
              {
                name: "Electronics",
                value: sig.em,
                words: `${n((100 * sig.em) / all)}%`,
                color: LIGHT,
              },
              {
                name: "Heat",
                value: sig.thermal,
                words: `${n((100 * sig.thermal) / all)}%`,
                color: WARM,
              },
              {
                name: "Size and weight",
                value: sig.mass,
                words: `${n((100 * sig.mass) / all)}%`,
                color: "#9fb0dd",
              },
            ],
            all,
          ) + 10;
        y += heading(ui, "The loudest parts", s.x, y, s.w) + 6;
        const loud = loudness().by,
          of = (kind: string) =>
            loud
              .filter((q) => q.part.kind === kind)
              .reduce((a, q) => a + q.sum, 0);
        y = shares(
          ui,
          s.x,
          y,
          s.w,
          [
            "reactor.lg",
            "shield-generator.lg",
            "tractor-projector.md",
            "life-support.lg",
          ].map((kind) => ({
            kind,
            name: `${ofKind(kind).length > 1 ? "2 × " : ""}${nameOf(kind)}`,
            value: of(kind),
            words: `${n((100 * of(kind)) / all)}%`,
            color: WARM,
          })),
          all,
        );
        y += 10 + heading(ui, "To be harder to find", s.x, y + 10, s.w);
        y += para(
          ui,
          "One part alone changes nothing. Switch off everything you do not need, then drift.",
          s.x,
          y,
          s.w,
          17,
          palette.text,
          4,
        );
        details(ui, s, "The three signals over time");
      },
      undefined,
      0.36,
    );
    const ctx = ui.ctx,
      [x, y] = placed.at(15.6, 0),
      R = (r.h - 176) / 2 - 6;
    for (const [share, color, words] of [
      [1, WARM, "6.0 km"],
      [still / 6, palette.green, `${n(still, 1)} km`],
    ] as const) {
      ctx.strokeStyle = rgba(color.startsWith("#") ? color : "#ffffff", 0.85);
      ctx.lineWidth = 2.5;
      ctx.setLineDash(share === 1 ? [] : [10, 8]);
      ctx.beginPath();
      ctx.arc(x, y, R * share, 0, 7);
      ctx.stroke();
      const a = -0.6,
        tx = x + Math.cos(a) * R * share,
        ty = y + Math.sin(a) * R * share;
      fill(ui, { x: tx - 40, y: ty - 15, w: 80, h: 30 }, "#0d1a42");
      say(ui, words, tx, ty - 9, 18, color, { align: "center" });
    }
    ctx.setLineDash([]);
    say(
      ui,
      "The ship is drawn far larger than it is beside the circles.",
      r.x,
      r.y + r.h - 196,
      14,
      palette.muted,
    );
  }
  void icon;
}
/** The three stores of power by name: two above the ship, the reactors below it. */
function tags(ui: CanvasUI, ship: Rect) {
  const placed = placeShip({
    x: ship.x,
    y: ship.y + 6,
    w: ship.w,
    h: ship.h - 12,
  });
  for (const [id, words, shift, below] of [
    ["battery", "BATTERY", -90, false],
    ["capacitor", "CAPACITOR", 90, false],
    ["reactor-s", "2 FUSION REACTORS", 0, true],
  ] as const) {
    const b = placed.box(part(id)),
      x = b.x + b.w / 2,
      w = words.length * 10.4 + 24,
      y = below ? ship.y + ship.h - 40 : ship.y + 6,
      tx = x + shift,
      c = ui.ctx;
    c.strokeStyle = id === "capacitor" ? ENERGY : LIGHT;
    c.lineWidth = 2;
    c.beginPath();
    if (below) {
      c.moveTo(tx, y);
      c.lineTo(x, b.y + b.h + 4);
    } else {
      c.moveTo(tx, y + 32);
      c.lineTo(tx, y + 48);
      c.lineTo(x, y + 48);
      c.lineTo(x, b.y - 4);
    }
    c.stroke();
    fill(ui, { x: tx - w / 2, y, w, h: 32 }, "#18285d");
    say(ui, words, tx, y + 7, 16, palette.text, { align: "center" });
  }
}
