/** The phone has pages of its own: the ship on top, one list below it, one thing at a time. */
import { frame } from "../kit/phone/frame";
import { scrollView } from "../kit/overlays/parts";
import { drawBottomTabBar, type NavItem } from "../kit/overlays/tabs";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawShip, onMap, placeShip, type MapView } from "./map";
import {
  inTrouble,
  kindsOf,
  kindState,
  ofKind,
  sideFor,
  type ShipWindowPart,
} from "./model";
import { drawActions, partActions, partDetails, partMeant } from "./part-panel";
import {
  bar,
  capacitorBlock,
  choice,
  energy,
  fill,
  fullName,
  heading,
  icon,
  kindRow,
  para,
  partColor,
  partPicture,
  percent,
  say,
  SHIP_TABS,
  toneInk,
  WARM,
  type ShipPageInput,
  type ShipTab,
} from "./pieces";
import {
  chosen,
  groupRow,
  groupRows,
  partHits,
  searchField,
  shortPlace,
} from "./systems";
import {
  balance,
  batteryBlock,
  fuelBar,
  heatFigures,
  LOUD_ADVICE,
  overviewFigures,
  powerFigures,
  powerParts,
  propulsionFigures,
  shares,
  signatureShares,
  verdict,
  type Big,
} from "./tabs";

const TAB_ICONS: Record<ShipTab, KitIcon> = {
  Overview: "ship",
  Systems: "wrench",
  Propulsion: "thruster",
  Power: "bolt",
  Heat: "snowflake",
  Signature: "eye",
};
const BAR = 62;

/** What lies one step back, or undefined where Back closes the window. */
export function phoneBack(p: ShipPageInput) {
  const { view } = p;
  if (view.details) return () => p.go({ details: false });
  if (view.tab !== "Systems") return undefined;
  if (view.kind) return () => p.go({ kind: "", id: "" });
  if (view.search) return () => p.go({ search: "" });
  if (view.choice !== "all") return () => p.go({ choice: "all" });
  return undefined;
}
function figures(
  ui: CanvasUI,
  list: readonly Big[],
  x: number,
  y: number,
  w: number,
) {
  const top = y;
  for (const b of list) {
    say(ui, b.name, x, y, 15, palette.muted, { width: w });
    const used = say(ui, b.value, x, y + 18, 32, b.tone ?? palette.text, {
      width: w * 0.42,
      least: 18,
    });
    if (b.unit) say(ui, b.unit, x + used + 6, y + 31, 17, palette.muted);
    const lx = x + Math.max(w * 0.42, used + 60),
      h = para(ui, b.words, lx, y + 20, x + w - lx, 15, palette.text, 3);
    y += Math.max(62, 30 + h);
    fill(ui, { x, y: y - 6, w, h: 1 }, palette.line);
    y += 8;
  }
  return y - top;
}
export function drawPhone(
  ui: CanvasUI,
  title: string,
  p: ShipPageInput,
  close: () => void,
  details: (r: Rect) => void,
) {
  const back = phoneBack(p),
    { view, ship } = p,
    r = frame(
      ui,
      {
        id: "ship",
        title: view.details ? `${view.tab}, details` : title,
      },
      back ?? close,
    );
  const nav = { x: r.x, y: r.y + r.h - BAR, w: r.w, h: BAR };
  drawBottomTabBar(ui, "ship-nav", nav, {
    items: SHIP_TABS.map((id): NavItem => ({
      id,
      label: id,
      icon: (ui, r, color) => drawIcon(ui, r, TAB_ICONS[id], { color }),
      marker:
        id === "Systems" && ship.parts.some(inTrouble) ? "error" : undefined,
    })),
    value: view.tab,
    change: (tab) =>
      p.go({ tab: tab as ShipTab, details: false, kind: "", id: "" }),
  });
  const page = { ...r, h: r.h - BAR - 8 };
  if (view.details) return details(page);
  // On its side the ship stands at the left, upright it is on top.
  const flat = page.w > page.h * 1.25,
    { shown, whole, kinds, kind } = chosen(p),
    systems = view.tab === "Systems",
    one = systems && view.kind ? ofKind(shown, kind) : [],
    map = flat
      ? { ...page, w: Math.round(page.w * 0.46) }
      : {
          ...page,
          h: Math.round(
            Math.min(page.h * 0.36, page.w * (one.length ? 0.62 : 0.52)),
          ),
        },
    list = flat
      ? { ...page, x: map.x + map.w + 14, w: page.w - map.w - 14 }
      : { ...page, y: map.y + map.h + 8, h: page.h - map.h - 8 },
    meant = partMeant(one, view.id);
  const bad = ship.parts.filter(inTrouble),
    light = (parts: readonly ShipWindowPart[], color?: string) =>
      parts.map((part) => ({
        part,
        color: partColor(part, color),
        strong: part === meant,
      })),
    looks: Record<ShipTab, () => MapView> = {
      Overview: () => ({
        side: "roof",
        rest: 0.8,
        lit: bad.length ? light(bad) : undefined,
      }),
      Systems: () =>
        whole && !one.length
          ? { side: "roof" }
          : {
              side: sideFor(one.length ? one : shown),
              lit: light(one.length ? one : shown),
            },
      Propulsion: () => ({
        side: "roof",
        lit: light(
          ship.parts.filter((q) => q.drive),
          WARM,
        ),
      }),
      Power: () => ({ side: "inside", lit: powerParts(p) }),
      Heat: () => ({
        side: "roof",
        lit: light(ship.parts.filter((q) => q.group === "cooling")),
      }),
      Signature: () => ({
        side: "roof",
        rest: 0.6,
        lit: light(
          [...ship.parts].sort((a, b) => b.loud - a.loud).slice(0, 5),
          WARM,
        ),
      }),
    };
  const source = { plan: p.flight.plan, picture: p.picture(1300) },
    placed = placeShip(source, map, meant && !flat ? 1.8 : 1, meant);
  onMap(
    ui,
    () => {
      const look = looks[view.tab]();
      drawShip(ui, "ship-map", map, source, look, placed);
      partHits(ui, p, look.lit?.map((l) => l.part) ?? ship.parts, placed, map);
    },
    map,
  );
  if (systems && meant) {
    const used = drawActions(
        ui,
        list,
        partActions(p, meant),
        50,
        !!ship.pending,
      ),
      room = { ...list, h: list.h - used - (used ? 10 : 0) };
    return scrollView(ui, "ship-about", room, view.scroll.about, (at) =>
      partDetails(ui, p, one, at, 84),
    );
  }
  if (systems && whole && !view.search) {
    searchField(ui, p, list);
    return scrollView(
      ui,
      "ship-groups",
      { ...list, y: list.y + 52, h: list.h - 52 },
      view.scroll.rail,
      ({ x, y, w }) => {
        const top = y;
        for (const row of groupRows(ship.parts)) {
          if (row.id === "all") continue;
          groupRow(
            ui,
            row,
            { x, y, w, h: 50 },
            false,
            () => {
              view.scroll.list.offset = 0;
              p.go({ choice: row.id, kind: "", id: "" });
            },
            true,
          );
          y += 55;
        }
        const { capacitor } = ship;
        if (capacitor) {
          choice(
            ui,
            "ship-capacitor",
            "Capacitor, open Power",
            { x, y, w, h: 50 },
            () => p.go({ tab: "Power" }),
            ({ w }) => {
              icon(ui, "bolt", x + 16, y + 13, 24, energy());
              say(ui, "Capacitor", x + 52, y + 16, 18);
              bar(
                ui,
                { x: x + 142, y: y + 20, w: w - 212, h: 12 },
                capacitor.share,
                energy(),
                5,
              );
              say(
                ui,
                `${percent(capacitor.share)}%`,
                x + w - 12,
                y + 15,
                18,
                energy(),
                { align: "right" },
              );
            },
          );
          y += 55;
        }
        return y - top;
      },
    );
  }
  if (systems) {
    const top = view.search ? 52 : 34;
    if (view.search) searchField(ui, p, list);
    else
      say(
        ui,
        groupRows(ship.parts).find((g) => g.id === view.choice)?.name ??
          "The whole ship",
        list.x,
        list.y,
        22,
        palette.text,
        { width: list.w, least: 15 },
      );
    return scrollView(
      ui,
      "ship-kinds",
      { ...list, y: list.y + top, h: list.h - top },
      view.scroll.list,
      ({ x, y, w }) => {
        const start = y;
        for (const id of kinds) {
          const all = ofKind(shown, id),
            state = kindState(all);
          choice(
            ui,
            `ship-kind-${id}`,
            `${fullName(all[0]!)}, ${state.words}`,
            { x, y, w, h: 80 },
            () => {
              view.scroll.about.offset = 0;
              p.go({ kind: id, id: "" });
            },
            ({ w }) => {
              partPicture(ui, all[0]!, { x: x + 8, y: y + 9, w: 62, h: 62 });
              const tx = x + 82,
                tw = w - 122;
              say(ui, fullName(all[0]!), tx, y + 10, 17, palette.text, {
                width: tw,
                least: 12,
              });
              say(ui, state.words, tx, y + 32, 15, toneInk(state.tone), {
                width: tw,
                least: 12,
              });
              say(ui, shortPlace(all), tx, y + 53, 15, palette.muted, {
                width: tw,
                least: 11,
              });
              icon(ui, "chevron-right", x + w - 32, y + 29, 22, palette.muted);
            },
          );
          y += 86;
        }
        if (!kinds.length)
          y += para(
            ui,
            "No part of this ship fits. Try what it does: scrap, crate or beam.",
            x,
            y,
            w,
            16,
          );
        return y - start;
      },
    );
  }
  scrollView(ui, "ship-side", list, view.scroll.about, ({ x, y, w }) => {
    const top = y;
    if (view.tab === "Overview") {
      const v = verdict(p);
      y += para(ui, v.title, x, y, w, 26, v.ink, 2) + 4;
      y += para(ui, v.words, x, y, w, 16, palette.text, 5) + 14;
      if (bad.length) {
        groupRow(
          ui,
          groupRows(ship.parts)[0]!,
          { x, y, w, h: 50 },
          false,
          () => p.go({ tab: "Systems", choice: "trouble", kind: "", id: "" }),
          true,
        );
        y += 64;
      }
      y += figures(ui, overviewFigures(p), x, y, w);
    }
    if (view.tab === "Propulsion") {
      y += figures(ui, propulsionFigures(p), x, y, w) + 6;
      y += fuelBar(ui, p, x, y, w);
      const words = balance(p);
      if (words) {
        y += heading(ui, "Weight", x, y, w);
        y += para(ui, words, x, y, w, 16, palette.text) + 8;
      }
      const drives = ship.parts.filter((q) => q.drive);
      y += heading(ui, "What pushes", x, y, w) + 6;
      for (const id of kindsOf(drives))
        y += kindRow(ui, x, y, w, ofKind(drives, id));
    }
    if (view.tab === "Power") {
      const { capacitor, battery } = ship;
      y += figures(ui, powerFigures(p), x, y, w) + 6;
      if (capacitor) {
        y += heading(ui, "Capacitor, for shields and heavy guns", x, y, w);
        y += capacitorBlock(ui, capacitor, ship.parts, x, y, w) + 12;
      }
      if (battery) {
        y += heading(ui, "Battery", x, y, w);
        y += batteryBlock(ui, p, x, y, w);
      }
    }
    if (view.tab === "Heat") {
      y += figures(ui, heatFigures(p), x, y, w) + 6;
      const cooling = ship.parts.filter((q) => q.group === "cooling");
      if (cooling.length) y += heading(ui, "Where it goes", x, y, w) + 6;
      for (const id of kindsOf(cooling))
        y += kindRow(ui, x, y, w, ofKind(cooling, id));
    }
    if (view.tab === "Signature") {
      y += heading(ui, "What others notice of you", x, y, w) + 8;
      y += shares(ui, x, y, w, signatureShares(p), 1) + 6;
      y += heading(ui, "To be harder to find", x, y, w);
      y += para(ui, LOUD_ADVICE, x, y, w, 16, palette.text, 4) + 8;
    }
    return y - top;
  });
}
