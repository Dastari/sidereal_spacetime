/**
 * The economy of the running world (#876): what each good costs, how much of it lies in the shops, what
 * comes and what goes. Somebody changes one good, a class or everything, sees the new numbers beside the
 * old ones, and lets the server say what would go wrong before it happens. The prices of the shops keep
 * moving with their shelves on top of that.
 */
import {
  balanceColumns,
  balanceLines,
  balanceSections,
} from "./economy-balance";
import { settingHelp } from "./setting-help";
import {
  createDeveloperDefinitions,
  type DefinitionColumn,
  type DefinitionLine,
  type DeveloperBarProps,
} from "@sidereal/canvas-ui/developer";
import {
  iconPainter,
  nameText,
  type ChangeItem,
  type PaletteCommand,
  type PropertyField,
  type PropertyGroup,
  type StatusItem,
} from "@sidereal/canvas-ui/kit";
import {
  ECONOMY_FIELD_IDS,
  ECONOMY_FIELDS,
  economySettings,
  includeEditorSettings,
  withEconomyFactors,
  type EconomyFactors,
  type EconomyField,
} from "@sidereal/content/economy-factors";
import { economySum } from "@sidereal/content/economy-sums";
import { STATION_TRADE } from "@sidereal/content/station-trade";
import type {
  DeveloperChange,
  DeveloperDone,
} from "@sidereal/sim/developer-change";
import {
  applyEconomyEdits,
  ECONOMY_FIELD_NAMES,
  economyGoods,
  EDITS_MOST,
  GOODS_CLASSES,
  settingGroups,
  reactorPreview,
  inScope,
  goodPrice,
  goodShelf,
  shelfAsks,
  shelfPays,
  shelvesOf,
  type EconomyAnswer,
  type EconomyClass,
  type EconomyEdit,
  type EconomyScope,
} from "@sidereal/sim/economy-edit";
import type { Shelf } from "@sidereal/sim/station-economy";
import type { DeveloperEditCalls } from "./editor";

type Ui = Parameters<typeof createDeveloperDefinitions>[0];
type Rect = { x: number; y: number; w: number; h: number };
type Step = { readonly label: string; readonly run: () => void };
export interface EconomyHost {
  readonly may: () => boolean;
  readonly ask: <T>(
    question: (calls: DeveloperEditCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  /** Shows what a change does, and makes it when that is agreed to. */
  readonly live?: (
    change: DeveloperChange,
    title: string,
    accept: string,
  ) => void;
  readonly steps: () => { undo?: Step; redo?: Step } | undefined;
}

const REFRESH_MS = 10_000;
const TABS = {
  shelves: "Shops",
  settings: "Settings",
  balance: "Balance",
  sums: "Pay and fees",
  all: "Prices",
  changed: "Changed",
} as const;
type Tab = keyof typeof TABS;
// A starting point for balance passes. IDs reference real rows and never copy a price.
const COMMON = [
  "sum:patrol-federation:credits",
  "setting:patrol-wait",
  "sum:new-character",
  "sum:gate-fare",
  "sum:chit",
  "ship-fuel-litre",
  "setting:fuel:use",
  "setting:fuel:free",
  "setting:fuel:litres",
  "setting:mining:chunkUnits",
  "setting:mining:rate",
  "setting:fields:respawn",
  "setting:fields:richness",
  "setting:repairs:cell",
  "setting:repairs:component",
  "setting:recovery:kept",
  "setting:build-prices:structure",
  "setting:build-prices:machine",
  "setting:yard-ships:kgAnHour",
  "setting:workshop:technology",
  "setting:workshop:time",
  "setting:lab:study",
  "setting:lab:make",
  "setting:progression:base",
  "setting:progression:perLevel",
  "setting:progression:hourlyLimit",
  "setting:progression:patrol",
  "setting:supply:everyHours",
  "setting:shop_purse:aDay",
];
const SECTIONS: Record<string, readonly string[]> = {
  Jobs: ["Jobs", "Pay and fees", "Arena", "Fines"],
  Fuel: ["Fuel"],
  Mining: ["Mining", "Asteroid fields"],
  Repairs: ["Repairs", "Recycling", "Build drones"],
  Recipes: [
    "Recipe inputs",
    "Recipe outputs",
    "Recipe times",
    "Recipe waste",
    "Crafting times",
  ],
  Technology: [
    "Technology",
    "Grades",
    "Technology plans",
    "Materials and technology",
  ],
  Building: [
    "Building",
    "Buildings",
    "Factory building",
    "Ship materials",
    "Shipyard",
    "Structure",
    "Cranes",
    "Service lines",
    "Gantries",
  ],
  Trade: [
    "Shop prices",
    "Shop funds",
    "Resale",
    "Stock",
    "Shop orders",
    "Haul contracts",
    "Restricted trade",
    "Residents",
    "Quality prices",
  ],
  Supply: [
    "Supply origins",
    "Pirate supplies",
    "Route safety",
    "Trading captains",
    "Flight encounters",
    "Deliveries",
    "Workshop deliveries",
    "Station smelter",
    "Station workshops",
  ],
  Research: ["Hull plans", "Research", "Study materials", "Armour materials"],
  Progress: ["Level curve", "Experience", "Ship rewards"],
  Loot: ["Loot", "Rarity", "Salvage"],
};
const sectionOf = (group: string) =>
  Object.keys(SECTIONS).find((name) => SECTIONS[name]!.includes(group)) ??
  group;
const priorities = new Map(COMMON.map((id, n) => [id, n]));

const NUMBER = { number: true } as const;
const scopeKey = (of: EconomyScope) =>
  "all" in of ? "all" : "class" in of ? `class:${of.class}` : `good:${of.good}`;
const readScope = (key: string): EconomyScope => {
  const at = key.indexOf(":"),
    id = key.slice(at + 1);
  return at < 0
    ? { all: true }
    : key.startsWith("class:")
      ? { class: id as EconomyClass }
      : { good: id };
};
const defaultsOnly: EconomyFactors = {};
const hundredths = (n: number) => Math.round(n * 100) / 100;
const percent = (factor: number) => Math.round(factor * 1000) / 10;
const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^(SenderError|Error): /,
    "",
  );

interface Place {
  readonly id: string;
  readonly name: string;
  readonly asks?: number;
  readonly pays?: number;
  readonly has?: number;
  readonly full?: number;
  readonly came: number;
  readonly went: number;
}
/** One good in one station, at the factors that hold while this is asked. */
function placeOf(
  station: EconomyAnswer["stations"][number],
  id: string,
): Place {
  const shelves = shelvesOf(station.planId, id),
    has = ({ shop }: Shelf) =>
      station.shelves.find(([s, good]) => s === shop.id && good === id)?.[2] ??
      0,
    // Sold at the counter first; the same good may also only be bought somewhere else.
    shelf = shelves.find(({ offer }) => offer.price > 0) ?? shelves[0],
    [came, went] = station.flow[id] ?? [0, 0],
    of = { id: station.id, name: station.name, came, went };
  if (!shelf) return of;
  const quantity = has(shelf),
    { full, price } = shelf.offer;
  return {
    ...of,
    ...(price > 0 && { asks: shelfAsks(shelf, quantity) }),
    pays: shelfPays(shelf, quantity),
    ...{ has: quantity, full },
  };
}
const sum = (places: readonly Place[], of: "has" | "full" | "came" | "went") =>
  places.some((p) => p[of] !== undefined)
    ? hundredths(places.reduce((n, p) => n + (p[of] ?? 0), 0))
    : undefined;
/** What a good had without its own factor in one field, so that a wished number gives the factor. */
const written = (
  factors: EconomyFactors,
  id: string,
  field: "price" | "stock",
) =>
  withEconomyFactors(
    { ...factors, [id]: { ...factors[id], [field]: 1 } },
    () =>
      field === "price" ? goodPrice(id) : (goodShelf(id)?.offer.full ?? 0),
  );

export function createEconomyRoom(ui: Ui, host: EconomyHost) {
  const view = createDeveloperDefinitions(ui, "developer-economy");
  let removePrivate: (() => void) | undefined;
  let tab: Tab = "shelves",
    scope: EconomyScope | undefined,
    answer: EconomyAnswer | undefined,
    edits: readonly EconomyEdit[] = [],
    draft: EconomyFactors = {},
    trouble = "",
    invalid = "",
    reason = "",
    asking = false,
    timer: ReturnType<typeof setInterval> | undefined;
  let section = "Common";
  let balanceSection = "Income";
  const lines = new Map<string, readonly DefinitionLine[]>();
  // Index metadata once per catalogue. A visit to Common builds only the displayed rows.
  const grouped = new Map<string, string[]>();
  const indexSettings = () => {
    grouped.clear();
    const groups = new Map<string, string>();
    for (const [id] of economyGoods())
      if (id.startsWith("sum:")) groups.set(id, "Pay and fees");
    groups.set("ship-fuel-litre", "Fuel");
    for (const setting of economySettings.values())
      groups.set(setting.id, setting.group);
    for (const [id, g] of groups) {
      const name = sectionOf(g);
      if (!grouped.has(name)) grouped.set(name, []);
      grouped.get(name)!.push(id);
    }
    grouped.set(
      "Common",
      COMMON.filter((id) => groups.has(id)),
    );
  };

  // The section can cover several independently adjustable groups.
  const firstGroup = () => {
    if (section !== "Common")
      for (const id of grouped.get(section) ?? []) {
        const setting = economySettings.get(id);
        if (setting) return setting.group;
      }
    return "Jobs";
  };
  const reckon = () => {
    lines.clear();
    try {
      draft = answer ? applyEconomyEdits(answer.factors, edits) : {};
      invalid = "";
    } catch (error) {
      draft = answer?.factors ?? {};
      invalid = words(error);
    }
    ui.invalidate();
  };
  const load = async () => {
    if (asking || !host.may()) return;
    asking = true;
    try {
      const next = await host.ask<EconomyAnswer>((c) => c.economy());
      if (next && timer && host.may()) {
        economyGoods();
        if (!removePrivate) {
          removePrivate = includeEditorSettings(next.privateSettings ?? []);
          indexSettings();
        }
        answer = next;
        trouble = "";
        reckon();
      }
    } catch (error) {
      trouble = words(error);
      ui.invalidate();
    } finally {
      asking = false;
    }
  };
  const rest = () => {
    clearInterval(timer);
    timer = undefined;
    removePrivate?.();
    removePrivate = undefined;
    grouped.clear();
    answer = undefined;
    draft = {};
    lines.clear();
  };
  const setEdits = (next: readonly EconomyEdit[]) => {
    edits = next;
    reckon();
  };
  const same = (a: EconomyEdit, of: EconomyScope, field: EconomyField) =>
    a.field === field && scopeKey(a.of) === scopeKey(of);
  const without = (of: EconomyScope, field: EconomyField) =>
    setEdits(edits.filter((e) => !same(e, of, field)));
  /** A number of one good counts from now on, so it goes last. A percentage keeps its place. */
  const put = (edit: EconomyEdit) => {
    const at = edits.findIndex((e) => same(e, edit.of, edit.field));
    setEdits(
      at < 0 || edit.to !== undefined
        ? [...edits.filter((_, i) => i !== at), edit]
        : edits.map((e, i) => (i === at ? edit : e)),
    );
  };
  const choose = (next: EconomyScope | undefined) => {
    scope = next;
    ui.invalidate();
  };

  const groupName = (key: EconomyClass) =>
    GOODS_CLASSES[key] ?? key.slice("settings:".length);
  const scopeName = (of: EconomyScope) =>
    "all" in of
      ? "Everything"
      : "class" in of
        ? groupName(of.class)
        : (economySettings.get(of.good)?.name ??
          economyGoods().get(of.good)?.name ??
          of.good);

  // ---------------------------------------------------------------- the table
  /** One station of each plan has a column; the form names them all. */
  const columnStations = () =>
    Object.keys(STATION_TRADE).flatMap(
      (planId) => answer?.stations.find((s) => s.planId === planId) ?? [],
    );
  const columns = (): DefinitionColumn[] =>
    tab === "balance"
      ? balanceColumns
      : tab === "settings"
        ? [
            { id: "price", title: "Value", ...NUMBER, width: 112 },
            { id: "base", title: "Default", ...NUMBER, width: 96 },
            { id: "unit", title: "Unit", width: 100 },
            { id: "class", title: "Group", choice: true, width: 208 },
          ]
        : [
            { id: "class", title: "Class", choice: true, width: 196 },
            {
              id: "price",
              title: tab === "changed" ? "Value" : "Base price",
              ...NUMBER,
              width: 116,
            },
            { id: "base", title: "Default", ...NUMBER, width: 96 },
            { id: "unit", title: "Unit", width: 80 },
            ...columnStations().map((s) => ({
              ...{ id: `at:${s.id}`, title: s.name, ...NUMBER, width: 124 },
            })),
            { id: "has", title: "In stock", ...NUMBER, width: 84 },
            { id: "full", title: "Full shelf", ...NUMBER, width: 116 },
            { id: "came", title: "In an hour", ...NUMBER, width: 88 },
            { id: "went", title: "Out an hour", ...NUMBER, width: 92 },
          ];
  const valuesOf = (id: string) => {
    const places = answer!.stations.map((s) => placeOf(s, id));
    return {
      price: goodPrice(id),
      ...Object.fromEntries(
        places.map((p) => [
          `at:${p.id}`,
          p.asks ?? (p.pays === undefined ? undefined : `pays ${p.pays}`),
        ]),
      ),
      ...{ has: sum(places, "has"), full: sum(places, "full") },
      ...{ came: sum(places, "came"), went: sum(places, "went") },
    };
  };
  const linesOf = (of: Tab, which = section): readonly DefinitionLine[] => {
    const key =
      of === "settings"
        ? "settings:" + which
        : of === "balance"
          ? "balance:" + balanceSection
          : of;
    const known = lines.get(key);
    if (known || !answer) return known ?? [];
    if (of === "balance") {
      const all =
        lines.get("balance") ??
        balanceLines(answer, edits.length ? draft : undefined);
      lines.set("balance", all);
      const made = all.filter((row) => row.values.section === balanceSection);
      lines.set(key, made);
      return made;
    }
    const { factors } = answer;
    const subset =
      of === "settings" && which !== "*"
        ? (grouped.get(which) ?? [])
        : undefined;
    const goods =
      of === "settings"
        ? (
            subset ??
            [...economyGoods().keys()].filter(
              (id) => id.startsWith("sum:") || id === "ship-fuel-litre",
            )
          ).flatMap((id) => economyGoods().get(id) ?? [])
        : [...economyGoods().values()].filter(({ id, class: kind }) =>
            of === "all"
              ? true
              : of === "sums"
                ? kind === "sums"
                : of === "changed"
                  ? !!factors[id] || !!draft[id]
                  : answer!.stations.some(
                      (s) => shelvesOf(s.planId, id).length,
                    ),
          );
    const now = withEconomyFactors(factors, () =>
        goods.map(({ id }) => valuesOf(id)),
      ),
      next = edits.length
        ? withEconomyFactors(draft, () => goods.map(({ id }) => valuesOf(id)))
        : undefined;
    const defaults = withEconomyFactors(defaultsOnly, () =>
      goods.map(({ id }) => goodPrice(id)),
    );
    const made = goods.map(({ id, name, class: kind }, i): DefinitionLine => {
      const differs = ECONOMY_FIELD_IDS.some(
        (f) => (factors[id]?.[f] ?? 1) !== (draft[id]?.[f] ?? 1),
      );
      return {
        ...{ id, name },
        state: differs
          ? { label: "New", tone: "warning" }
          : factors[id]
            ? { label: "Changed", tone: "primary" }
            : { label: "As written", tone: "neutral" },
        values: {
          class: GOODS_CLASSES[kind],
          base: defaults[i],
          unit: economySum(id)?.unit ?? "credits",
          ...(next ?? now)[i],
        },
        ...(next && { before: { ...now[i], base: defaults[i] } }),
      };
    });
    if (of === "settings" || of === "changed") {
      const settings = subset
        ? subset.flatMap((id) => economySettings.get(id) ?? [])
        : economySettings.values();
      for (const setting of settings) {
        const { id, name, unit, base, group } = setting;
        if (of === "changed" && !draft[id] && !factors[id]) continue;
        const was = setting.read(factors),
          price = setting.read(draft);
        made.push({
          id,
          name,
          decimals: setting.decimals,
          values: { price, base, unit, class: group },
          ...(was !== price && { before: { price: was, base } }),
          state:
            was !== price
              ? { label: "New", tone: "warning" }
              : factors[id]
                ? { label: "Changed", tone: "primary" }
                : { label: "As written", tone: "neutral" },
        });
      }
      if (of === "settings" && which === "Common")
        made.sort((a, b) => priorities.get(a.id)! - priorities.get(b.id)!);
      else
        made.sort(
          (a, b) =>
            String(a.values.class).localeCompare(String(b.values.class)) ||
            a.name.localeCompare(b.name),
        );
    }
    lines.set(key, made);
    return made;
  };

  // ---------------------------------------------------------------- the form
  const goodFields = (of: { good: string }): PropertyField[] => {
    const id = of.good,
      setting = economySettings.get(id);
    if (setting) {
      const { min, max, unit, decimals = 0 } = setting;
      return [
        {
          id: "price",
          kind: "number",
          label: "Value",
          min,
          max,
          unit,
          step: 10 ** -decimals,
          value: setting.read(draft),
          description: settingHelp(setting),
          onChange: (value) =>
            put({
              of,
              field: "price",
              to: setting.factor(Math.min(max, Math.max(min, value))),
            }),
          ...(edits.some((e) => same(e, of, "price")) && {
            onReset: () => without(of, "price"),
          }),
        },
      ];
    }
    const number = (
        field: EconomyField,
        label: string,
        description: string,
        value: number,
        unit: string,
        toFactor: (value: number) => number,
      ): PropertyField => {
        const changed = edits.some((e) => same(e, of, field));
        return {
          ...{ id: field, label, description, unit },
          kind: "number",
          value,
          min: 0,
          onChange: (v) => {
            const { least, most } = ECONOMY_FIELDS[field],
              to = Math.min(most, Math.max(least, toFactor(v)));
            put({ of, field, to: Math.round(to * 1e4) / 1e4 });
          },
          ...(changed && { onReset: () => without(of, field) }),
        };
      },
      share = (field: EconomyField, label: string, description: string) =>
        number(
          ...([field, label, description] as const),
          percent(draft[id]?.[field] ?? 1),
          "%",
          (v) => v / 100,
        );
    const sum = economySum(id),
      price = withEconomyFactors(draft, () => goodPrice(id)),
      full = withEconomyFactors(draft, () => goodShelf(id)?.offer.full);
    return [
      number(
        "price",
        sum ? "Now" : "Base price",
        sum?.note ??
          "What one costs from a full shelf. What shops pay follows it.",
        price,
        sum?.unit ?? "credits",
        (v) => v / (written(draft, id, "price") || 1),
      ),
      ...(full === undefined
        ? []
        : [
            number(
              "stock",
              "Full shelf",
              "The price is the base price when so many are there.",
              full,
              "units",
              (v) => v / (written(draft, id, "stock") || 1),
            ),
            share(
              "swing",
              "Reaction to scarcity",
              "How far an empty shelf moves the price. 0: never.",
            ),
            share("comes", "Supply", "What ships bring and the station makes."),
            share(
              "goes",
              "Use by residents",
              "What the people of the station buy.",
            ),
          ]),
    ];
  };
  const manyFields = (of: EconomyScope): PropertyField[] =>
    ECONOMY_FIELD_IDS.filter(
      (field) =>
        field === "price" ||
        !(
          "class" in of &&
          (of.class === "sums" || of.class.startsWith("settings:"))
        ),
    ).map((field): PropertyField => {
      const edit = edits.find((e) => same(e, of, field)),
        name =
          "class" in of && of.class.startsWith("settings:")
            ? "Multiply group"
            : ECONOMY_FIELD_NAMES[field];
      return {
        ...{ id: field, unit: "%", min: 0, max: 1000 },
        kind: "number",
        label: name[0]!.toUpperCase() + name.slice(1),
        description: "100: as it is now. 110: a tenth more for each of them.",
        value: percent(edit?.to ?? edit?.times ?? 1),
        onChange: (v) =>
          v === 100
            ? without(of, field)
            : put({ of, field, times: Math.round(v * 100) / 1e4 }),
        ...(edit && { onReset: () => without(of, field) }),
      };
    });
  const nowGroups = (id: string): PropertyGroup[] =>
    answer!.stations.flatMap((station) => {
      if (!shelvesOf(station.planId, id).length && !station.flow[id]) return [];
      const [was, is] = [answer!.factors, draft].map((f) =>
        withEconomyFactors(f, () => placeOf(station, id)),
      ) as [Place, Place];
      const fact = (
        ...[key, label, unit]: [
          "asks" | "pays" | "has" | "full" | "came" | "went",
          string,
          string,
        ]
      ): PropertyField[] =>
        is[key] === undefined
          ? []
          : [
              {
                ...{ id: `${station.id}:${key}`, label, kind: "fact" },
                value:
                  was[key] === is[key]
                    ? `${is[key]} ${unit}`
                    : `${was[key]} → ${is[key]} ${unit}`,
                ...(was[key] !== is[key] && { tone: "warning" as const }),
              },
            ];
      return [
        {
          ...{ id: station.id, title: nameText(station.name) },
          fields: [
            ...fact("asks", "Asks now", "credits"),
            ...fact("pays", "Pays now", "credits"),
            ...fact("has", "In stock", "units"),
            ...fact("full", "Full shelf", "units"),
            ...fact("came", "Came", "an hour"),
            ...fact("went", "Went", "an hour"),
          ],
        },
      ];
    });
  const changes = (): ChangeItem[] =>
    edits.map((e) => {
      const { of, field } = e,
        id = `${scopeKey(of)}|${field}`,
        name =
          ("class" in of && of.class.startsWith("settings:")) ||
          ("good" in of && economySettings.has(of.good))
            ? "value"
            : ECONOMY_FIELD_NAMES[field],
        label = `${nameText(scopeName(of))}: ${name}`;
      if (!("good" in of))
        return {
          ...{ id, label: `${label} (${inScope(of).length} values)` },
          before: e.to === undefined ? "100%" : "as it is",
          after: e.to === undefined ? `${percent(e.times!)}%` : "as written",
        };
      const say = (factors: EconomyFactors) =>
        withEconomyFactors(factors, () =>
          field === "price"
            ? String(
                economySettings.get(of.good)?.read(factors) ??
                  goodPrice(of.good),
              )
            : field === "stock"
              ? String(goodShelf(of.good)?.offer.full ?? "")
              : `${percent(factors[of.good]?.[field] ?? 1)}%`,
        );
      return { id, label, before: say(answer!.factors), after: say(draft) };
    });
  const publish = () =>
    host.live?.(
      { do: "economy", edits, ...(reason.trim() && { reason: reason.trim() }) },
      `Change ${edits.length === 1 ? nameText(scopeName(edits[0]!.of)) : `${edits.length} numbers`} in the running world?`,
      "Change the economy",
    );
  const preview = (): PropertyGroup => {
    const was = reactorPreview(answer!.factors),
      next = reactorPreview(draft);
    const rows = [
      ["kg", "Inputs", "kg"],
      ["credits", "Material and energy", "credits"],
      ["hours", "At patrol pay", "h"],
    ] as const;
    return {
      id: "reactor",
      title: "Small reactor · one unit",
      fields: rows.map(([key, label, unit]) => ({
        id: "reactor-" + key,
        label,
        kind: "fact",
        value:
          (was[key] === next[key] ? "" : was[key] + " → ") +
          next[key] +
          " " +
          unit,
        ...(was[key] !== next[key] && { tone: "warning" as const }),
      })),
    };
  };
  const form = () => {
    if (!scope || !answer) return undefined;
    const of = scope,
      good = "good" in of ? inScope(of)[0] : undefined,
      setting = good && economySettings.get(good.id),
      count = inScope(of).length;
    return {
      title: nameText(scopeName(of)),
      detail: good ? groupName(good.class) : `${count} values`,
      icon: "credits" as const,
      close: () => choose(undefined),
      tools: [
        {
          id: "written",
          label: "Restore defaults",
          icon: iconPainter("refresh"),
          text: true,
          ...(!inScope(of).some(({ id }) => draft[id]) && {
            disabledReason: "Nothing here was changed",
          }),
          action: () =>
            setEdits([
              ...edits.filter((e) => scopeKey(e.of) !== scopeKey(of)),
              ...ECONOMY_FIELD_IDS.filter((field) =>
                inScope(of).some(({ id }) => draft[id]?.[field] !== undefined),
              ).map((field) => ({ of, field, to: 1 })),
            ]),
        },
      ],
      groups: [
        {
          ...{ id: "change", title: "Change" },
          fields: [
            {
              id: "scope",
              label: "Of",
              kind: "choice" as const,
              value: scopeKey(of),
              options: [
                ...(good
                  ? [{ value: scopeKey(of), label: nameText(good.name) }]
                  : []),
                { value: "all", label: "All goods" },
                ...Object.entries({ ...GOODS_CLASSES, ...settingGroups() }).map(
                  ([id, label]) => ({
                    value: `class:${id}`,
                    label: `All: ${label}`,
                  }),
                ),
              ],
              onChange: (key: string) => choose(readScope(key)),
            },
            ...("good" in of ? goodFields(of) : manyFields(of)),
            ...(good
              ? [
                  {
                    id: "default",
                    label: "Default",
                    kind: "fact" as const,
                    value: setting
                      ? `${setting.base} ${setting.unit}`
                      : `${withEconomyFactors(defaultsOnly, () => goodPrice(good.id))} ${economySum(good.id)?.unit ?? "credits"}`,
                  },
                ]
              : []),
            {
              id: "reason",
              label: "Reason",
              kind: "text" as const,
              value: reason,
              max: 160,
              onChange: (value: string) => {
                reason = value;
                ui.invalidate();
              },
            },
          ],
        },
        preview(),
        ...(good && !setting ? nowGroups(good.id) : []),
      ],
      problems:
        edits.length > EDITS_MOST
          ? [`Change at most ${EDITS_MOST} numbers at a time`]
          : invalid || trouble
            ? [invalid || trouble]
            : [],
      changes: changes(),
      ...(edits.length && {
        discard: () => setEdits([]),
        publish: {
          label: "See what it does",
          run: publish,
          ...(edits.length > EDITS_MOST && { blocked: "Too many numbers" }),
          ...(invalid && { blocked: invalid }),
        },
      }),
    };
  };

  return {
    any: () => host.may(),
    open() {
      if (!host.may()) return;
      void load();
      timer ??= setInterval(() => void load(), REFRESH_MS);
    },
    rest,
    close: rest,
    /** After a change in the running world. What was asked for here has happened then. */
    refresh(done?: DeveloperDone) {
      if (done?.kind === "goods" && !done.undoes) {
        edits = [];
        reason = "";
      }
      if (timer) void load();
    },
    steps: () => host.steps() ?? { undo: undefined, redo: undefined },
    stop() {
      if (!scope) return false;
      choose(undefined);
      return true;
    },
    key: () => false,
    commands: (): PaletteCommand[] =>
      [...economyGoods().values()].map(({ id, name, class: kind }) => ({
        ...{ id: `economy:${id}`, label: nameText(name), group: "Economy" },
        detail: GOODS_CLASSES[kind],
        icon: iconPainter("credits"),
        run: () => choose({ good: id }),
      })),
    badge: (): Pick<DeveloperBarProps, "world" | "access"> => ({
      world: { label: "LIVE ECONOMY", tone: "danger" },
      access: edits.length
        ? `${edits.length} not applied yet`
        : "Prices move with the shelves",
    }),
    status: (): StatusItem[] => {
      const hours = Math.max(...(answer?.stations.map((s) => s.hours) ?? [1]));
      return [
        {
          id: "economy-hours",
          icon: "history",
          label: "In and out",
          value:
            hours > 1 ? `from the last ${hours} hours` : "from the last hour",
        },
        ...(edits.length
          ? [
              {
                ...{ id: "economy-edits", icon: "credits" as const },
                label: "Not applied yet",
                value: String(edits.length),
                tone: "warning" as const,
              },
            ]
          : []),
      ];
    },
    draw(r: Rect) {
      const shown = linesOf(tab);
      view.draw(r, {
        tabs: Object.entries(TABS).map(([id, label]) => ({
          ...{ id, label },
          ...(id === "changed" && {
            count: linesOf("changed").length,
            ...(edits.length && { marker: "unsaved" as const }),
          }),
        })),
        ...{
          tab,
          title: "Economy",
          icon: "credits",
          things:
            tab === "balance"
              ? "estimates"
              : tab === "settings"
                ? section === "Common"
                  ? "all settings"
                  : "this group"
                : "goods",
        },
        openTab: (id) => {
          if (tab !== id) scope = undefined;
          tab = id as Tab;
          ui.invalidate();
        },
        ...(tab === "balance" &&
          answer && {
            sections: {
              value: balanceSection,
              items: balanceSections.map((id) => ({ id, label: id })),
              change: (id: string) => {
                balanceSection = id;
                choose(undefined);
              },
            },
          }),
        ...(tab === "settings" &&
          answer && {
            sections: {
              value: section,
              items: [
                ...new Set([
                  "Common",
                  ...Object.keys(SECTIONS),
                  ...grouped.keys(),
                ]),
              ].flatMap((id) =>
                grouped.has(id)
                  ? [
                      {
                        id,
                        label: id,
                        ...(id === "Common" && {
                          count: grouped.get(id)!.length,
                        }),
                      },
                    ]
                  : [],
              ),
              change: (id: string) => {
                section = id;
                choose(undefined);
              },
              ...(section === "Common" && {
                searchRows: () => linesOf("settings", "*"),
              }),
            },
          }),
        detail:
          tab === "balance"
            ? "Hours played · estimates"
            : tab === "settings"
              ? `${section} · ${shown.length}`
              : `${shown.length} goods`,
        ...{ columns: columns(), lines: shown },
        selected: scope && "good" in scope ? scope.good : undefined,
        select: (id) => {
          const key =
            tab === "balance"
              ? shown.find((row) => row.id === id)?.values.setting
              : id;
          choose(typeof key === "string" ? { good: key } : undefined);
        },
        ...(!answer && {
          status: trouble
            ? {
                kind: "error" as const,
                title: "The economy did not come",
                detail: trouble,
                action: { label: "Ask again", run: () => void load() },
              }
            : { kind: "loading" as const, label: "Asking for the shelves" },
        }),
        ...(answer &&
          tab !== "balance" && {
            add: {
              label: "Change a group",
              run: () =>
                choose(
                  tab === "settings"
                    ? {
                        class: `settings:${firstGroup()}`,
                      }
                    : { all: true },
                ),
            },
          }),
        form: form(),
      });
    },
  };
}
