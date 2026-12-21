import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import type { KitPage } from "../gallery-page";
import { createActivityFeed } from "./activity-feed";
import { createDataTable } from "./data-table";
import { createChangeList, type ChangeItem } from "./diff-view";
import { drawDetailTile, drawFactList, type DetailTile } from "./facts";
import {
  cargoLots,
  credits,
  crew,
  levelTone,
  type CargoLot,
  type CrewMember,
} from "./fixtures";
import { shipLog } from "./gallery-messages";
import { missionSteps } from "./gallery-inspect";
import { cargoColumns } from "./gallery-table";
import { drawRowContent } from "./list-row";
import { drawQuestSteps, type QuestStep } from "./milestone-track";
import {
  createNodeCanvas,
  type GraphLink,
  type GraphNode,
} from "./node-canvas";
import {
  boxText,
  colors,
  drawBadge,
  drawHeading,
  drawIconTile,
  drawLevel,
  drawLines,
  wrapLines,
  type DataBadge,
  type DataTone,
} from "./paint";
import { createRecordPane } from "./record-pane";
import { createScrollArea } from "./scroll-area";
import type { Selection } from "./selection";
import { createVirtualList } from "./virtual-list";

/** Tiles in as many equal columns as fit. Returns the height used. */
function tiles(ui: CanvasUI, id: string, r: Rect, list: readonly DetailTile[]) {
  const gap = 8,
    columns = Math.max(
      2,
      Math.min(list.length, Math.floor((r.w + gap) / (124 + gap))),
    );
  const w = (r.w - gap * (columns - 1)) / columns,
    h = 74;
  list.forEach((tile, i) =>
    drawDetailTile(
      ui,
      `${id}-${i}`,
      {
        x: r.x + (i % columns) * (w + gap),
        y: r.y + Math.floor(i / columns) * (h + gap),
        w,
        h,
      },
      tile,
    ),
  );
  return Math.ceil(list.length / columns) * (h + gap);
}
/** Title block of a record. Returns the height used. */
function heading(
  ui: CanvasUI,
  r: Rect,
  title: string,
  detail: string,
  badge?: DataBadge,
) {
  boxText(ui, title, { ...r, h: 26 }, 22, colors.text, "start", "title");
  let x = r.x;
  if (badge) x += drawBadge(ui, x, r.y + 32, badge, { max: r.w * 0.5 }) + 10;
  boxText(
    ui,
    detail,
    { x, y: r.y + 32, w: r.x + r.w - x, h: 19 },
    14,
    colors.textSecondary,
  );
  return 62;
}
const pageHeight = (viewport: Rect, least: number) =>
  Math.max(least, viewport.h - 14);

export const manifestPage: KitPage = {
  id: "cargo-manifest",
  title: "Cargo manifest",
  create: (ui) => {
    let lots = cargoLots(640, 21);
    let selected: Selection = new Set(["L-00003"]);
    const table = createDataTable<CargoLot>(ui, "hold", {
      label: "Cargo manifest",
      columns: cargoColumns,
      keyOf: (l) => l.id,
    });
    let from: unknown,
      sum = { units: 0, mass: 0, value: 0, held: 0 };
    return ({ area, viewport }) => {
      if (from !== lots) {
        from = lots;
        sum = { units: 0, mass: 0, value: 0, held: 0 };
        for (const l of lots) {
          sum.units += l.units;
          sum.mass += l.mass;
          sum.value += l.value;
          if (l.status === "Held" || l.status === "Damaged") sum.held++;
        }
      }
      const h = pageHeight(viewport, 560);
      const used = tiles(ui, "hold-total", area, [
        {
          label: "Hold",
          icon: "cargo",
          value: "82",
          unit: "%",
          level: 0.82,
          tone: "warning",
        },
        {
          label: "Mass",
          value: Math.round(sum.mass / 1000).toLocaleString("en-AU"),
          unit: "kt",
        },
        {
          label: "Declared value",
          value: (sum.value / 1e6).toFixed(1),
          unit: "M cr",
        },
        {
          label: "Held or damaged",
          value: String(sum.held),
          unit: "lots",
          tone: "danger",
        },
      ]);
      table.draw(
        { x: area.x, y: area.y + used + 4, w: area.w, h: h - used - 4 },
        {
          rows: lots,
          mode: "check",
          selected,
          onSelect: (next) => {
            selected = next;
          },
          totals: true,
          rowTone: (l) =>
            l.status === "Damaged"
              ? "danger"
              : l.status === "Held"
                ? "warning"
                : undefined,
          onEdit: ({ row, column, value }) => {
            lots = lots.map((l) => (l === row ? { ...l, [column]: value } : l));
          },
        },
      );
      return h;
    };
  },
};

interface ShipOffer {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly price: number;
  readonly mass: number;
  readonly cargo: number;
  readonly crew: number;
  readonly thrust: number;
  readonly stock: DataBadge;
  readonly text: string;
}
const offers: readonly ShipOffer[] = (
  [
    [
      "Wren",
      "Courier",
      84_000,
      184,
      40,
      4,
      62,
      "In dock",
      "success",
      "Small, quick and cheap to run. One deck, two cabins and a hold for light freight.",
    ],
    [
      "Heron",
      "Freighter",
      212_000,
      620,
      480,
      6,
      71,
      "In dock",
      "success",
      "Four container bays along a single spine. Slow to turn when loaded.",
    ],
    [
      "Kite",
      "Survey",
      156_000,
      240,
      60,
      5,
      58,
      "2 days",
      "primary",
      "Long range array, drone bay and tanks for a month away from port.",
    ],
    [
      "Shrike",
      "Escort",
      298_000,
      310,
      24,
      5,
      96,
      "Licence",
      "warning",
      "Two turret mounts and heavy bow plate. Needs a hull licence from the yard.",
    ],
    [
      "Pelican",
      "Tanker",
      264_000,
      890,
      900,
      5,
      64,
      "Sold out",
      "neutral",
      "Bulk fuel carrier with pumps on both sides.",
    ],
  ] as const
).map(
  ([name, role, price, mass, cargo, people, thrust, label, tone, text]) => ({
    id: name.toLowerCase(),
    name,
    role,
    price,
    mass,
    cargo,
    crew: people,
    thrust,
    stock: { label, tone: tone as DataTone },
    text,
  }),
);
const compare = (a: ShipOffer, b: ShipOffer): ChangeItem[] => {
  const row = (
    id: string,
    label: string,
    before: number,
    after: number,
    unit: string,
    more: boolean,
  ): ChangeItem => ({
    id,
    label,
    before: `${before} ${unit}`,
    after: `${after} ${unit}`,
    delta:
      after === before
        ? undefined
        : `${after > before ? "+" : "−"}${Math.abs(after - before)}`,
    better: after === before ? undefined : after > before === more,
  });
  return [
    row("cargo", "Cargo", a.cargo, b.cargo, "t", true),
    row("thrust", "Thrust", a.thrust, b.thrust, "kN", true),
    row("mass", "Hull mass", a.mass, b.mass, "t", false),
    row("crew", "Crew needed", a.crew, b.crew, "", false),
  ];
};

export const marketPage: KitPage = {
  id: "ship-market",
  title: "Ship market",
  create: (ui) => {
    const list = createVirtualList<ShipOffer>(ui, "offers", {
      label: "Ships for sale",
    });
    const pane = createRecordPane(ui, "market", { label: "Ships for sale" });
    const detail = createScrollArea(ui, "offer", { label: "Ship" });
    const changes = createChangeList(ui, "offer-changes", {
      label: "Compared with your ship",
    });
    const wallet = 240_000;
    let open: string | undefined,
      wide = true,
      ordered = "";
    const differences = new Map(
      offers.map((o) => [o.id, compare(offers[0], o)]),
    );
    return ({ area, viewport }) => {
      const h = pageHeight(viewport, 520);
      wide = area.w >= 600;
      const ship =
        offers.find((o) => o.id === (open ?? (wide ? "heron" : ""))) ??
        undefined;
      pane.draw(
        { ...area, h },
        {
          open: !!ship,
          title: ship?.name,
          onBack: () => {
            open = undefined;
          },
          list: (r) => {
            drawHeading(ui, "Meridian Yard", r.x, r.y + 4, r.w * 0.55, 15);
            boxText(
              ui,
              credits(wallet),
              { ...r, h: 24 },
              15,
              colors.text,
              "end",
            );
            list.draw(
              { ...r, y: r.y + 34, h: r.h - 34 },
              {
                items: offers,
                rowHeight: 62,
                gap: 6,
                keyOf: (o) => o.id,
                labelOf: (o) => o.name,
                mode: "single",
                selected: new Set(ship ? [ship.id] : []),
                onSelect: (_next, key) => {
                  open = key;
                },
                describe: (o) => ({
                  description: `${o.role}, ${credits(o.price)}, ${o.stock.label}`,
                }),
                render: (o, at, state) =>
                  drawRowContent(
                    ui,
                    `offers:${o.id}`,
                    at,
                    {
                      card: true,
                      title: o.name,
                      detail: o.role,
                      icon: "ship",
                      meta: credits(o.price),
                      metaDetail:
                        o.price > wallet ? "Too expensive" : undefined,
                      badge: at.w > 300 ? o.stock : undefined,
                    },
                    state,
                  ),
              },
            );
          },
          detail: (r) => {
            const o = ship!;
            const foot = 50;
            detail.draw({ ...r, h: r.h - foot }, (view) => {
              const x = view.x,
                w = view.w - 4;
              let y = view.y;
              y += heading(
                ui,
                { x, y, w, h: 0 },
                o.name,
                `${o.role}, crew of ${o.crew}`,
                o.stock,
              );
              y +=
                drawLines(
                  ui,
                  wrapLines(ui, o.text, w, 15, "body"),
                  x,
                  y,
                  w,
                  15,
                  colors.textSecondary,
                  "body",
                  21,
                ) + 10;
              y +=
                tiles(ui, "offer-tile", { x, y, w, h: 0 }, [
                  {
                    label: "Cargo",
                    icon: "cargo",
                    value: String(o.cargo),
                    unit: "t",
                    level: o.cargo / 900,
                  },
                  {
                    label: "Thrust",
                    icon: "flame",
                    value: String(o.thrust),
                    unit: "kN",
                    level: o.thrust / 100,
                  },
                  {
                    label: "Hull mass",
                    value: String(o.mass),
                    unit: "t",
                    level: o.mass / 900,
                  },
                ]) + 8;
              drawHeading(ui, "Compared with your Wren", x, y, w, 14);
              changes.draw(
                { x, y: y + 22, w, h: w < 460 ? 206 : 142 },
                { changes: differences.get(o.id)! },
              );
              return y + 22 + (w < 460 ? 206 : 142) - view.y;
            });
            const short = o.price > wallet;
            const blocked =
              short || !["success", "primary"].includes(o.stock.tone!);
            const y = r.y + r.h - 40;
            boxText(
              ui,
              ordered === o.id
                ? "Ordered"
                : short
                  ? `${credits(o.price - wallet)} short`
                  : credits(o.price),
              { x: r.x, y, w: r.w - 150, h: 36 },
              17,
              short ? colors.danger : colors.text,
            );
            ui.button(
              "offer-buy",
              ordered === o.id ? "Cancel order" : "Buy ship",
              { x: r.x + r.w - 140, y, w: 140, h: 36 },
              () => {
                ordered = ordered === o.id ? "" : o.id;
              },
              {
                disabled: blocked,
                variant: ordered === o.id ? "secondary" : "primary",
              },
            );
          },
        },
      );
      return h;
    };
  },
};

interface Mission {
  readonly id: string;
  readonly title: string;
  readonly giver: string;
  readonly group: "Active" | "Offered" | "Finished";
  readonly reward: number;
  readonly due?: string;
  readonly tone?: DataTone;
  readonly steps: readonly QuestStep[];
  readonly text: string;
}
const missions: readonly Mission[] = [
  {
    id: "wreck",
    title: "Wreck of the Orion Crest",
    giver: "Meridian Yard",
    group: "Active",
    reward: 42_000,
    due: "2 d 6 h",
    steps: missionSteps,
    text: "The Orion Crest broke up in the outer ring nine days ago. The yard wants its sealed cargo back before salvage crews reach it.",
  },
  {
    id: "plates",
    title: "Armour for Ceres",
    giver: "Ceres Anchorage",
    group: "Active",
    reward: 18_500,
    due: "5 h",
    tone: "warning",
    text: "The dock wall needs plate before the next convoy.",
    steps: [
      {
        id: "p1",
        title: "Make armour plates",
        state: "active",
        count: { value: 96, of: 180 },
      },
      { id: "p2", title: "Deliver to pad 4", state: "waiting" },
    ],
  },
  {
    id: "survey",
    title: "Chart the inner ring",
    giver: "Kestrel Reach",
    group: "Offered",
    reward: 9_000,
    text: "Fly the marked path with the survey dish active.",
    steps: [
      { id: "s1", title: "Fit a survey dish", state: "waiting" },
      { id: "s2", title: "Fly the marked path", state: "waiting" },
    ],
  },
  {
    id: "escort",
    title: "Escort the ice convoy",
    giver: "Meridian Yard",
    group: "Finished",
    reward: 27_000,
    tone: "success",
    text: "Three tankers reached the yard without loss.",
    steps: [
      { id: "e1", title: "Meet the convoy", state: "done" },
      { id: "e2", title: "Bring all three tankers in", state: "done" },
    ],
  },
];
type MissionRow = { readonly heading: string } | { readonly mission: Mission };

export const missionPage: KitPage = {
  id: "mission-log",
  title: "Mission log",
  create: (ui) => {
    const list = createVirtualList<MissionRow>(ui, "missions", {
      label: "Missions",
    });
    const pane = createRecordPane(ui, "mission-pane", { label: "Missions" });
    const body = createScrollArea(ui, "mission", { label: "Mission" });
    const feed = createActivityFeed(ui, "mission-feed", {
      label: "Mission activity",
    });
    const rows: MissionRow[] = [];
    for (const mission of missions) {
      const last = rows.at(-1);
      if (!last || ("mission" in last && last.mission.group !== mission.group))
        rows.push({ heading: mission.group });
      rows.push({ mission });
    }
    const events = shipLog.slice(1, 5);
    const now = shipLog[0].at! + 20_000;
    let open: string | undefined;
    return ({ area, viewport }) => {
      const h = pageHeight(viewport, 560);
      const mission = missions.find(
        (m) => m.id === (open ?? (area.w >= 600 ? "wreck" : "")),
      );
      pane.draw(
        { ...area, h },
        {
          open: !!mission,
          title: mission?.title,
          onBack: () => {
            open = undefined;
          },
          list: (r) =>
            list.draw(r, {
              items: rows,
              rowHeight: (row) => ("heading" in row ? 32 : 62),
              gap: 4,
              keyOf: (row) =>
                "heading" in row ? `heading-${row.heading}` : row.mission.id,
              labelOf: (row) =>
                "heading" in row ? row.heading : row.mission.title,
              isHeading: (row) => "heading" in row,
              mode: "single",
              selected: new Set(mission ? [mission.id] : []),
              onSelect: (_next, key) => {
                open = key;
              },
              render: (row, at, state) => {
                if ("heading" in row)
                  return drawHeading(
                    ui,
                    row.heading,
                    at.x + 2,
                    at.y + 10,
                    at.w - 4,
                    14,
                  );
                const m = row.mission,
                  done = m.steps.filter((s) => s.state === "done").length;
                drawRowContent(
                  ui,
                  `missions:${m.id}`,
                  at,
                  {
                    card: true,
                    title: m.title,
                    detail: m.giver,
                    tone: m.tone,
                    meta: m.due ?? credits(m.reward),
                    metaDetail: `${done} of ${m.steps.length} steps`,
                  },
                  state,
                );
              },
            }),
          detail: (r) => {
            const m = mission!;
            const foot = m.group === "Finished" ? 0 : 48;
            body.draw({ ...r, h: r.h - foot }, (view) => {
              const x = view.x,
                w = view.w - 4;
              let y = view.y;
              y += heading(ui, { x, y, w, h: 0 }, m.title, m.giver, {
                label: m.group,
                tone:
                  m.group === "Finished"
                    ? "success"
                    : m.group === "Active"
                      ? "primary"
                      : "neutral",
              });
              y +=
                drawLines(
                  ui,
                  wrapLines(ui, m.text, w, 15, "body"),
                  x,
                  y,
                  w,
                  15,
                  colors.textSecondary,
                  "body",
                  21,
                ) + 8;
              y +=
                drawFactList(
                  ui,
                  { x, y, w, h: 0 },
                  [
                    { label: "Reward", value: credits(m.reward) },
                    {
                      label: "Time left",
                      value: m.due,
                      tone: m.tone === "warning" ? "warning" : undefined,
                    },
                  ],
                  { columns: 2 },
                ) + 14;
              drawHeading(ui, "Objectives", x, y, w, 14);
              y += 22;
              y += drawQuestSteps(
                ui,
                "mission-steps",
                { x, y, w, h: 0 },
                {
                  steps: m.steps,
                },
              );
              if (m.id === "wreck") {
                y += 10;
                drawHeading(ui, "Activity", x, y, w, 14);
                y += 22;
                feed.draw(
                  { x, y, w, h: 170 },
                  { events, now, variant: "timeline" },
                );
                y += 170;
              }
              return y - view.y;
            });
            if (foot)
              ui.button(
                "mission-act",
                m.group === "Offered" ? "Accept" : "Show on map",
                { x: r.x + r.w - 150, y: r.y + r.h - 38, w: 150, h: 36 },
                () => {},
                {
                  variant: m.group === "Offered" ? "primary" : "secondary",
                },
              );
          },
        },
      );
      return h;
    };
  },
};

const skills: Record<string, readonly [string, number][]> = {
  Pilot: [
    ["Flight", 0.9],
    ["Docking", 0.76],
    ["Gunnery", 0.32],
  ],
  Engineer: [
    ["Reactors", 0.84],
    ["Hull repair", 0.61],
    ["Electronics", 0.7],
  ],
  Medic: [
    ["Surgery", 0.88],
    ["Chemistry", 0.52],
    ["First aid", 0.95],
  ],
};

export const rosterPage: KitPage = {
  id: "crew-roster",
  title: "Crew roster",
  create: (ui) => {
    const list = createVirtualList<CrewMember>(ui, "roster", {
      label: "Crew",
    });
    const pane = createRecordPane(ui, "roster-pane", { label: "Crew" });
    const body = createScrollArea(ui, "member", { label: "Crew member" });
    let open: string | undefined;
    return ({ area, viewport }) => {
      const h = pageHeight(viewport, 520);
      const member = crew.find(
        (m) => m.id === (open ?? (area.w >= 600 ? "nova" : "")),
      );
      pane.draw(
        { ...area, h },
        {
          open: !!member,
          title: member?.name,
          onBack: () => {
            open = undefined;
          },
          list: (r) => {
            drawHeading(ui, "Crew", r.x, r.y + 4, r.w * 0.6, 15);
            boxText(
              ui,
              `${crew.length} of 10`,
              { ...r, h: 24 },
              15,
              colors.textSecondary,
              "end",
            );
            list.draw(
              { ...r, y: r.y + 32, h: r.h - 32 },
              {
                items: crew,
                rowHeight: 58,
                gap: 4,
                keyOf: (m) => m.id,
                labelOf: (m) => m.name,
                mode: "single",
                selected: new Set(member ? [member.id] : []),
                onSelect: (_next, key) => {
                  open = key;
                },
                describe: (m) => ({
                  description: `${m.role}, level ${m.level}, ${m.badge.label}, health ${Math.round(m.health * 100)}%`,
                }),
                render: (m, at, state) =>
                  drawRowContent(
                    ui,
                    `roster:${m.id}`,
                    at,
                    {
                      card: true,
                      title: m.name,
                      detail: m.role,
                      icon: "heart",
                      iconTone: levelTone(m.health),
                      badge: m.badge,
                      meta: `Lv ${m.level}`,
                      level: m.health,
                      levelTone: levelTone(m.health),
                    },
                    state,
                  ),
              },
            );
          },
          detail: (r) => {
            const m = member!;
            body.draw(r, (view) => {
              const x = view.x,
                w = view.w - 4;
              let y = view.y;
              const tile = 62;
              drawIconTile(
                ui,
                { x, y, w: tile, h: tile },
                "heart",
                m.health < 0.35 ? colors.danger : colors.primary,
              );
              y +=
                heading(
                  ui,
                  { x: x + tile + 14, y: y + 3, w: w - tile - 14, h: 0 },
                  m.name,
                  `${m.role}, level ${m.level}`,
                  m.badge,
                ) + 14;
              y +=
                tiles(ui, "member-tile", { x, y, w, h: 0 }, [
                  {
                    label: "Health",
                    icon: "heart",
                    value: String(Math.round(m.health * 100)),
                    unit: "%",
                    tone: levelTone(m.health),
                    level: m.health,
                  },
                  {
                    label: "Rest",
                    icon: "stamina",
                    value: "64",
                    unit: "%",
                    level: 0.64,
                  },
                  {
                    label: "Suit air",
                    icon: "oxygen",
                    value: "38",
                    unit: "min",
                    level: 0.9,
                  },
                ]) + 6;
              drawHeading(ui, "Skills", x, y, w, 14);
              y += 24;
              const nameW = Math.min(150, w * 0.4);
              for (const [name, value] of skills[m.role] ?? skills.Engineer) {
                boxText(
                  ui,
                  name,
                  { x, y, w: nameW, h: 20 },
                  14,
                  colors.textSecondary,
                );
                drawLevel(
                  ui,
                  { x: x + nameW, y: y + 8, w: w - nameW - 44, h: 5 },
                  value,
                );
                boxText(
                  ui,
                  String(Math.round(value * 100)),
                  { x, y, w, h: 20 },
                  14,
                  colors.text,
                  "end",
                );
                y += 26;
              }
              y += 10;
              drawHeading(ui, "Assignment", x, y, w, 14);
              y += 20;
              y += drawFactList(ui, { x, y, w, h: 0 }, [
                { label: "Post", value: m.post },
                { label: "Watch", value: "08:00 to 16:00" },
                { label: "Cabin", value: "A3" },
                { label: "Pay", value: "1,200 cr a week" },
              ]);
              return y - view.y;
            });
          },
        },
      );
      return h;
    };
  },
};

interface Tech {
  readonly id: string;
  readonly title: string;
  readonly needs: readonly string[];
  readonly cost: number;
  readonly icon: GraphNode["icon"];
  readonly text: string;
}
const tech: readonly Tech[] = (
  [
    [
      "alloys",
      "Ship alloys",
      "",
      100,
      "gear",
      "Stronger plate for hulls and doors.",
    ],
    [
      "fusion",
      "Fusion basics",
      "",
      120,
      "bolt",
      "Reactors that run on deuterium.",
    ],
    [
      "optics",
      "Survey optics",
      "",
      80,
      "scan",
      "Longer range for survey dishes.",
    ],
    [
      "armour",
      "Layered armour",
      "alloys",
      260,
      "shield",
      "Plate that spreads an impact.",
    ],
    [
      "frames",
      "Heavy frames",
      "alloys",
      320,
      "ship",
      "Medium hulls with two mounts on each side.",
    ],
    [
      "drives",
      "Pulse drives",
      "alloys fusion",
      380,
      "flame",
      "Main drives with 30% more thrust.",
    ],
    [
      "shields",
      "Field shields",
      "fusion",
      340,
      "shield",
      "Shields that hold 320 MJ.",
    ],
    [
      "radar",
      "Active radar",
      "optics",
      200,
      "crosshair",
      "Tracks contacts through dust.",
    ],
    [
      "turrets",
      "Tracking turrets",
      "armour radar",
      460,
      "guns",
      "Turrets that follow a target alone.",
    ],
    [
      "cruisers",
      "Cruiser hulls",
      "frames drives",
      900,
      "ship",
      "The largest hulls a yard can build.",
    ],
    [
      "phase",
      "Phase shields",
      "shields drives",
      820,
      "shield",
      "Shields that recharge under fire.",
    ],
    [
      "swarm",
      "Drone swarms",
      "radar",
      540,
      "ship",
      "Four drones under one controller.",
    ],
  ] as const
).map(([id, title, needs, cost, icon, text]) => ({
  id,
  title,
  needs: needs ? needs.split(" ") : [],
  cost,
  icon,
  text,
}));
const techLinks: readonly GraphLink[] = tech.flatMap((t) =>
  t.needs.map((from) => ({
    id: `${from}-${t.id}`,
    from: { node: from },
    to: { node: t.id },
  })),
);

export const techPage: KitPage = {
  id: "tech-tree",
  title: "Tech tree",
  create: (ui) => {
    const tree = createNodeCanvas(ui, "tech", {
      label: "Tech tree",
      nodeWidth: 176,
    });
    let known = new Set(["alloys", "fusion", "optics", "armour"]);
    let active = "drives",
      selected: string | undefined = "drives";
    const describe = () => {
      const nodes: GraphNode[] = tech.map((t) => {
        const done = known.has(t.id),
          ready = t.needs.every((n) => known.has(n));
        return {
          id: t.id,
          title: t.title,
          icon: t.icon,
          tone: done ? "success" : ready ? "primary" : "muted",
          locked: !done && !ready,
          detail: done ? "Known" : `${t.cost} points`,
          badge:
            t.id === active ? { label: "62%", tone: "primary" } : undefined,
          level: t.id === active ? 0.62 : done ? 1 : 0,
        };
      });
      const links = techLinks.map((l) => {
        const from = known.has(l.from.node),
          to = known.has(l.to.node);
        return {
          ...l,
          dashed: !from,
          tone: from && to ? ("success" as const) : undefined,
          flowing: from && l.to.node === active,
        };
      });
      return { nodes, links };
    };
    let shown = describe();
    return ({ area, viewport }) => {
      const h = pageHeight(viewport, 540);
      const wide = area.w >= 760;
      const item = tech.find((t) => t.id === selected);
      const side = item ? (wide ? 260 : 196) : 0;
      const canvas = wide
        ? { ...area, w: area.w - (side ? side + 14 : 0), h }
        : { ...area, h: h - (side ? side + 10 : 0) };
      tree.draw(canvas, {
        ...shown,
        selected,
        onSelect: (id) => {
          selected = id;
        },
      });
      if (!item) return h;
      const r = wide
        ? { x: area.x + area.w - side, y: area.y, w: side, h }
        : { x: area.x, y: area.y + h - side, w: area.w, h: side };
      const done = known.has(item.id),
        missing = item.needs.filter((n) => !known.has(n));
      let y = r.y;
      y += heading(ui, { ...r, y }, item.title, `${item.cost} points`, {
        label: done
          ? "Known"
          : item.id === active
            ? "In progress"
            : missing.length
              ? "Locked"
              : "Available",
        tone: done ? "success" : missing.length ? "neutral" : "primary",
      });
      y +=
        drawLines(
          ui,
          wrapLines(ui, item.text, r.w, 15, "body"),
          r.x,
          y,
          r.w,
          15,
          colors.textSecondary,
          "body",
          21,
        ) + 8;
      const name = (id: string) => tech.find((t) => t.id === id)!.title;
      if (wide || r.y + r.h - y > 100)
        drawFactList(ui, { ...r, y }, [
          {
            label: "Needs",
            value: item.needs.map(name).join(", ") || "Nothing",
            tone: missing.length ? "warning" : undefined,
          },
          ...(wide
            ? [
                {
                  label: "Leads to",
                  value:
                    tech
                      .filter((t) => t.needs.includes(item.id))
                      .map((t) => t.title)
                      .join(", ") || "Nothing yet",
                },
              ]
            : []),
        ]);
      ui.button(
        "tech-start",
        item.id === active ? "Finish research" : "Research",
        { x: r.x, y: r.y + r.h - 40, w: r.w, h: 38 },
        () => {
          if (item.id === active) {
            known = new Set([...known, item.id]);
            active = "";
          } else active = item.id;
          shown = describe();
        },
        { disabled: done || !!missing.length, variant: "primary" },
      );
      return h;
    };
  },
};
