/**
 * The room for definitions (#876): items, weapons, machines and whatever else has a kind. What
 * somebody types is a draft on the server a moment later; nobody else sees it before it is
 * published, and things that already exist follow only when that is asked for.
 */
import {
  createDeveloperDefinitions,
  createDeveloperNameDialog,
  createDeveloperReview,
  type DefinitionColumn,
  type DefinitionLine,
} from "@sidereal/canvas-ui/developer";
import { createCrewFigure } from "@sidereal/canvas-ui/crew-figure";
import { drawItemPicture, drawSlot } from "@sidereal/canvas-ui/inventory";
import { itemCard } from "@sidereal/canvas-ui/item-details";
import {
  iconPainter,
  nameText,
  type KitIcon,
  type NavItem,
  type PaletteCommand,
  type StatusItem,
  type ToolbarItem,
} from "@sidereal/canvas-ui/kit";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import {
  AUTHORED_ITEM_TAGS,
  ITEM_TAGS,
  itemTags,
} from "@sidereal/content/item-tags";
import { FACILITY_NAMES } from "@sidereal/content/factory";
import type { Facility } from "@sidereal/content/industry-core";
import { itemModel, wornModel } from "@sidereal/content/item-models";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import type { WeaponDefinition } from "@sidereal/content/weapons";
import type { ItemPreview } from "@sidereal/render/item-preview";
import type { DeveloperChange } from "@sidereal/sim/developer-change";
import {
  definitionDifferences,
  type DefinitionDetail,
  type DefinitionKindRow,
  type DefinitionRow,
} from "@sidereal/sim/developer-definitions";
import {
  DEFINITION_ID_PATTERN,
  DEFINITION_KIND_SPECS,
  publishBlocker,
  retireBlocker,
  revisionIssues,
  validateDefinition,
  type DefinitionCapability,
  type DefinitionKind,
} from "@sidereal/sim/content-definitions";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import { definitionGroups, type Payload } from "./definition-form";
import { besideOthers, createItemForge, iconPlaces } from "./item-forge";
import {
  sourceGroup,
  sourceWarning,
  sourceWords,
  type ItemSource,
  type SourceTable,
} from "./sources";

type Ui = Parameters<typeof createDeveloperReview>[0];
type Rect = { x: number; y: number; w: number; h: number };
interface Named {
  readonly kind: string;
  readonly definitionId: string;
  readonly expectedRevision: bigint;
  readonly operationId: string;
}
export interface DefinitionCalls {
  definitionKinds(): Promise<string>;
  definitions(args: { kind: string }): Promise<string>;
  definition(args: { kind: string; id: string }): Promise<string>;
  saveDefinition(args: Named & { payloadJson: string }): Promise<unknown>;
  discardDefinition(args: Named): Promise<unknown>;
  publishDefinition(
    args: Named & { expectedDraftSha256: string },
  ): Promise<unknown>;
  retireDefinition(args: Named & { revision: bigint }): Promise<unknown>;
}
export interface DefinitionsHost {
  readonly ask: <T>(
    question: (calls: DefinitionCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  /** Brings existing things to a revision; undefined without the right to change the world. */
  readonly live?: (change: DeveloperChange, title: string, ok: string) => void;
  /** One of a list, in the search of the tool. */
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
  /** Where things come from (#1045). Without it the room says nothing about that. */
  readonly sources?: SourceTable;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

const KEPT = "sidereal.developer.definitions.v1",
  SAVE_MS = 900,
  /** Edited in the Stories room instead of the generic definitions table. */
  STORY_KINDS = new Set(["dialogue", "behaviour", "quest"]);
const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^(SenderError|Error): /,
    "",
  );
const read = (json: string | undefined) =>
  json ? (JSON.parse(json) as Payload) : undefined;
const NUMBER = { number: true } as const;
const COLUMNS: Partial<Record<DefinitionKind, readonly DefinitionColumn[]>> = {
  weapon: [
    { id: "damage", title: "Damage", ...NUMBER },
    { id: "rate", title: "Shots per min", ...NUMBER, width: 124 },
    { id: "rangeMeters", title: "Range", unit: "m", ...NUMBER },
    { id: "capacity", title: "Magazine", ...NUMBER },
  ],
  item: [
    { id: "category", title: "Category" },
    { id: "equipSlot", title: "Worn on" },
    { id: "massKg", title: "Weight", unit: "kg", ...NUMBER },
    { id: "space", title: "Space", width: 90 },
  ],
  component: [
    { id: "family", title: "Family", width: 130 },
    { id: "sizeClass", title: "Size", width: 80 },
    { id: "massKg", title: "Weight", unit: "kg", ...NUMBER },
  ],
  facility: [
    { id: "speed", title: "Speed", unit: "×", ...NUMBER, width: 90 },
    { id: "powerKw", title: "Power", unit: "kW", ...NUMBER },
    { id: "heatKw", title: "Heat", unit: "kW", ...NUMBER },
    { id: "fuelKw", title: "Fuel", unit: "kW", ...NUMBER },
    { id: "bufferUnits", title: "Room", ...NUMBER },
  ],
};
/** One set of numbers for every machine of a kind: no copies, no sources, and no new ones here. */
const MACHINES = "facility" satisfies DefinitionKind;
const SOURCE: DefinitionColumn = { id: "source", title: "Source", width: 104 };
const ICONS: Partial<Record<DefinitionKind, KitIcon>> = {
  weapon: "crosshair",
  item: "package",
  component: "wrench",
  facility: "settings",
};
/** What the table shows of one, from the draft if there is one. */
export function definitionLine(
  kind: DefinitionKind,
  row: DefinitionRow,
  payload: Payload,
  sources?: readonly ItemSource[],
): DefinitionLine {
  const item =
      kind === "weapon"
        ? itemDefinitionOf({ definitionId: row.id })
        : undefined,
    cooldown = Number(payload.cooldownMs);
  return {
    id: row.id,
    name: String(
      payload.name ??
        item?.name ??
        (kind === MACHINES ? FACILITY_NAMES[row.id as Facility] : undefined) ??
        row.id,
    ),
    state: row.draft
      ? {
          label: row.latest ? "Draft" : "New",
          tone: "warning",
        }
      : row.current
        ? { label: "Published", tone: "success" }
        : { label: "Retired", tone: "neutral" },
    values: {
      ...Object.fromEntries(
        Object.entries(payload).filter(
          ([, v]) => typeof v === "number" || typeof v === "string",
        ),
      ),
      rate: cooldown > 0 ? Math.round(60_000 / cooldown) : undefined,
      source: sources && sourceWords(sources),
      space: payload.width ? `${payload.width} × ${payload.height}` : undefined,
    } as DefinitionLine["values"],
  };
}

interface Work {
  readonly kind: DefinitionKind;
  readonly id: string;
  value: Payload;
  readonly before: { value: Payload; label: string }[];
  readonly after: { value: Payload; label: string }[];
}

export function createDefinitionsRoom(ui: Ui, host: DefinitionsHost) {
  const view = createDeveloperDefinitions(ui, "developer-definitions"),
    review = createDeveloperReview(ui, "developer-publish"),
    naming = createDeveloperNameDialog(ui, "developer-new-definition"),
    figure = createCrewFigure(ui, "developer-figure"),
    forge = createItemForge(ui);
  let kinds: readonly DefinitionKindRow[] = [],
    kind: DefinitionKind | undefined,
    trouble = "",
    closed = false;
  const rows = new Map<DefinitionKind, readonly DefinitionRow[]>();
  let lines: {
    of?: readonly DefinitionRow[];
    work?: Payload;
    all: DefinitionLine[];
  } = {
    all: [],
  };
  let work: Work | undefined,
    detail: DefinitionDetail | undefined,
    saving = false,
    saveTimer: ReturnType<typeof setTimeout> | undefined,
    savedAt = 0,
    notSaved = "";
  let look = "model",
    preview: ItemPreview | undefined,
    loadingPreview = false;
  let asking:
    | {
        title: string;
        lines: string[];
        warnings: string[];
        accept: string;
        run: () => Promise<void>;
        pending?: boolean;
        blocked?: string;
      }
    | undefined;
  let naming_: { value: string; from?: Payload } | undefined;
  const operation = () => `dev-${crypto.randomUUID()}`;
  const may = (capability: DefinitionCapability) =>
    !!kinds.find((k) => k.kind === kind)?.may.includes(capability);
  const rowOf = (id = work?.id) =>
    kind && rows.get(kind)?.find((r) => r.id === id);

  // ------------------------------------------------------------ what was typed and not yet saved
  const kept = (): Record<string, Payload> => {
    try {
      return JSON.parse(host.storage?.getItem(KEPT) ?? "{}");
    } catch {
      return {};
    }
  };
  const keep = (w: Work, value: Payload | undefined) => {
    const all = kept(),
      key = `${w.kind}:${w.id}`;
    if (value) all[key] = value;
    else delete all[key];
    try {
      host.storage?.setItem(KEPT, JSON.stringify(all));
    } catch {
      // The server has everything that is valid.
    }
  };

  // ------------------------------------------------------------ reading
  const load = async (which: DefinitionKind) => {
    try {
      const got = await host.ask<DefinitionRow[]>((c) =>
        c.definitions({ kind: which }),
      );
      if (got) rows.set(which, got);
      trouble = "";
    } catch (error) {
      trouble = words(error);
    }
    ui.invalidate();
  };
  const loadKinds = async () => {
    try {
      const got = await host.ask<DefinitionKindRow[]>((c) =>
        c.definitionKinds(),
      );
      if (got) kinds = got.filter((k) => !STORY_KINDS.has(k.kind));
      trouble = "";
      kind ??= kinds.find((k) => k.kind === "weapon")?.kind ?? kinds[0]?.kind;
    } catch (error) {
      trouble = words(error);
    }
    ui.invalidate();
    if (kind) await load(kind);
  };
  const loadDetail = async () => {
    const mine = work;
    if (!mine) return;
    try {
      const got = await host.ask<DefinitionDetail>((c) =>
        c.definition({ kind: mine.kind, id: mine.id }),
      );
      if (work === mine) detail = got;
    } catch {
      // A new one has no past yet.
    }
    ui.invalidate();
  };
  const select = (id: string | undefined, start?: Payload) => {
    if (!kind || (id === work?.id && !start)) return;
    void saveNow();
    detail = undefined;
    notSaved = "";
    const row = rowOf(id),
      value =
        id &&
        (kept()[`${kind}:${id}`] ??
          start ??
          read(row?.draft) ??
          read(row?.published));
    work = id && value ? { kind, id, value, before: [], after: [] } : undefined;
    void loadDetail();
    ui.invalidate();
  };
  const openKind = (next: string) => {
    if (next === kind) return;
    select(undefined);
    kind = next as DefinitionKind;
    void load(kind);
    ui.invalidate();
  };

  // ------------------------------------------------------------ writing
  const stored = () => {
    const row = rowOf();
    return row?.draft ?? row?.published;
  };
  const unsaved = () => !!work && stableStringify(work.value) !== stored();
  const problems = (w = work) => {
    if (!w) return [];
    const checked = validateDefinition(w.kind, w.id, w.value);
    if (!checked.ok) return checked.issues;
    const last = detail?.past[0]?.payload;
    return last ? revisionIssues(w.kind, last, checked.canonical) : [];
  };
  const saveNow = async (toPublish = false) => {
    clearTimeout(saveTimer);
    const w = work,
      row = w && rowOf(w.id),
      // A copy of what a lost database had: the server offers it and does not have it yet.
      offered = !!row?.draft && !row.draftSha256;
    if (
      !w ||
      saving ||
      !(unsaved() || (toPublish && offered)) ||
      !may("definition.write")
    )
      return;
    const checked = validateDefinition(w.kind, w.id, w.value);
    if (!checked.ok) return;
    // Typed back to what is published: there is nothing left to draft.
    const back = !!row?.draft && checked.canonical === row.published;
    if (back && offered) return;
    saving = true;
    ui.invalidate();
    try {
      await host.ask(async (c) => {
        const named = {
          ...{ kind: w.kind, definitionId: w.id, operationId: operation() },
          expectedRevision: BigInt(row?.revision ?? 0),
        };
        await (back
          ? c.discardDefinition(named)
          : c.saveDefinition({ ...named, payloadJson: checked.canonical }));
        return "null";
      });
      notSaved = "";
      savedAt = performance.now();
      if (stableStringify(w.value) === checked.canonical) keep(w, undefined);
      await load(w.kind);
    } catch (error) {
      notSaved = words(error);
      // Somebody else may have saved in between. What is typed stays.
      await load(w.kind);
    } finally {
      saving = false;
    }
    if (!notSaved && work === w && unsaved()) saveSoon();
    ui.invalidate();
  };
  const saveSoon = () => {
    clearTimeout(saveTimer);
    if (!closed) saveTimer = setTimeout(() => void saveNow(), SAVE_MS);
  };
  const put = (value: Payload) => {
    if (!work) return;
    work.value = value;
    keep(work, value);
    saveSoon();
    ui.invalidate();
  };
  const change = (value: Payload, label: string) => {
    if (!work || stableStringify(value) === stableStringify(work.value)) return;
    work.before.push({ value: work.value, label });
    work.after.length = 0;
    put(value);
  };
  const step = (from: Work["before"], to: Work["before"]) => {
    const last = from.at(-1);
    return (
      last && {
        label: last.label,
        run: () => {
          if (!work || !from.pop()) return;
          to.push({ value: work.value, label: last.label });
          put(last.value);
        },
      }
    );
  };

  // ------------------------------------------------------------ asking first
  const agree = (next: NonNullable<typeof asking>) => {
    asking = next;
    review.open();
    ui.invalidate();
  };
  const settle = async () => {
    const mine = asking;
    if (!mine || mine.pending) return;
    mine.pending = true;
    ui.invalidate();
    try {
      await mine.run();
      asking = undefined;
      review.close();
    } catch (error) {
      mine.pending = false;
      mine.blocked = words(error);
    }
    ui.invalidate();
  };
  const older = () =>
    Object.entries(detail?.uses ?? {}).reduce(
      (n, [revision, count]) =>
        Number(revision) === rowOf()?.current ? n : n + count,
      0,
    );
  const exist = (n: number) =>
    n === 1 ? "The one that exists" : `The ${n} that exist`;
  const publish = () => {
    const w = work,
      row = rowOf();
    if (!w || !row) return;
    const lacks = originOf(w)?.warning,
      weapon = asWeapon(),
      odd = weapon && besideOthers(w.id, weapon)?.warning;
    const inUse = Object.values(detail?.uses ?? {}).reduce((a, b) => a + b, 0);
    agree({
      title: `Publish ${lineOf(row).name}, revision ${row.latest + 1}?`,
      lines: [
        ...differences().map(
          (d) =>
            `${d.label}: ${d.before ?? "nothing"} → ${d.after ?? "nothing"}`,
        ),
        ...(w.kind === MACHINES
          ? [
              inUse
                ? `${inUse === 1 ? "The one that stands works" : `The ${inUse} that stand work`} by it at once`
                : "None stands anywhere yet",
              "Batches that run now end as they began. Prices do not follow",
            ]
          : ["Everything made from now on follows it"]),
        ...(inUse && w.kind !== MACHINES
          ? [
              `${exist(inUse)} ${inUse === 1 ? "stays" : "stay"} as ${inUse === 1 ? "it is" : "they are"}, until you change that too`,
            ]
          : []),
      ],
      warnings: [
        "A published revision cannot be edited, only followed by another",
        ...(lacks
          ? [`${lacks}. Give it a source before it goes into the game`]
          : []),
        ...(odd ? [odd] : []),
      ],
      accept: `Publish revision ${row.latest + 1}`,
      run: async () => {
        await saveNow(true);
        const now = rowOf(w.id);
        if (!now?.draftSha256) throw Error(notSaved || "There is no draft");
        await host.ask(async (c) => {
          await c.publishDefinition({
            ...{ kind: w.kind, definitionId: w.id, operationId: operation() },
            expectedRevision: BigInt(now.revision),
            expectedDraftSha256: now.draftSha256!,
          });
          return "null";
        });
        w.before.length = w.after.length = 0;
        await load(w.kind);
        await loadDetail();
      },
    });
  };
  const discard = () => {
    const w = work,
      row = rowOf();
    if (!w || !row) return;
    agree({
      title: `Throw away the draft of ${lineOf(row).name}?`,
      lines: [
        row.published
          ? `It is what revision ${row.current || row.latest} says again`
          : "It was never published, so it is gone",
      ],
      warnings: [],
      accept: "Throw it away",
      run: async () => {
        clearTimeout(saveTimer);
        const now = rowOf(w.id);
        if (now?.draftSha256)
          await host.ask(async (c) => {
            await c.discardDefinition({
              ...{ kind: w.kind, definitionId: w.id },
              ...{
                operationId: operation(),
                expectedRevision: BigInt(now.revision),
              },
            });
            return "null";
          });
        keep(w, undefined);
        await load(w.kind);
        const left = rowOf(w.id);
        work = undefined;
        if (left) select(w.id);
      },
    });
  };
  /** Some tags follow from the id of an item. A copy has another one, so it says them itself. */
  const copyOf = (w: { kind: DefinitionKind; value: Payload }): Payload => {
    const d = w.kind === "item" && asItem();
    if (!d) return w.value;
    const tags = [...itemTags(d)].filter((t) => AUTHORED_ITEM_TAGS.includes(t));
    return { ...w.value, tags };
  };
  const makeNew = (from?: Payload) => {
    naming_ = { value: "", from };
    naming.open();
    ui.invalidate();
  };
  const retire = (revision: number) => {
    const w = work,
      row = rowOf();
    if (!w || !row) return;
    const inUse = detail?.uses?.[revision] ?? 0;
    agree({
      title: `Retire revision ${revision} of ${lineOf(row).name}?`,
      lines: [
        revision === row.current
          ? "New things follow the newest revision that is left"
          : "Nothing new follows it",
        ...(inUse
          ? [
              `${exist(inUse)} with it ${inUse === 1 ? "stays" : "stay"} as ${inUse === 1 ? "it is" : "they are"}`,
            ]
          : []),
      ],
      warnings: ["It cannot be brought back, only published again"],
      accept: `Retire revision ${revision}`,
      run: async () => {
        await saveNow();
        await host.ask(async (c) => {
          await c.retireDefinition({
            ...{ kind: w.kind, definitionId: w.id, operationId: operation() },
            expectedRevision: BigInt(rowOf(w.id)?.revision ?? 0),
            revision: BigInt(revision),
          });
          return "null";
        });
        await load(w.kind);
        await loadDetail();
      },
    });
  };
  const revisions = () => {
    const w = work,
      past = detail?.past ?? [];
    if (!w) return;
    const words_ = (p: DefinitionDetail["past"][number]) =>
      [
        p.by && `by ${p.by}`,
        Number(p.micros) &&
          new Date(Number(p.micros) / 1000).toLocaleDateString(undefined, {
            ...{ day: "numeric", month: "short", year: "numeric" },
          }),
        `${detail?.uses?.[p.revision] ?? 0} exist`,
        p.retired && "retired",
      ]
        .filter(Boolean)
        .join(" · ");
    host.choose("Which revision?", [
      ...(may("definition.write")
        ? past.map((p) => ({
            id: `use-${p.revision}`,
            label: `Take the values of revision ${p.revision}`,
            detail: words_(p),
            group: "Into the draft",
            icon: iconPainter("history"),
            run: () => change(read(p.payload)!, `Revision ${p.revision}`),
          }))
        : []),
      ...(may("definition.publish") && rowOf()?.revision !== "0"
        ? past
            .filter(
              (p) =>
                !p.retired &&
                !retireBlocker(
                  w.kind,
                  w.id,
                  past.map((q) => ({
                    revision: BigInt(q.revision),
                    status: q.retired ? "retired" : "published",
                  })),
                  BigInt(p.revision),
                ),
            )
            .map((p) => ({
              id: `retire-${p.revision}`,
              label: `Retire revision ${p.revision}`,
              detail: words_(p),
              group: "For good",
              icon: iconPainter("remove"),
              run: () => retire(p.revision),
            }))
        : []),
    ]);
  };
  const nameTaken = (id: string) => !!rowOf(id);

  // ------------------------------------------------------------ pictures
  /** What the table of sources knows: the thing as its kind stores it, or the item of a weapon. */
  const known = (of: DefinitionKind, id: string, value: Payload) => ({
    ...(of === "weapon" ? itemDefinitionOf({ definitionId: id }) : value),
    id,
  });
  const originOf = (w: Work) => {
    const table = w.kind === MACHINES ? undefined : host.sources,
      thing = known(w.kind, w.id, w.value);
    if (!table) return undefined;
    const sources = table.of(thing);
    return {
      sources,
      warning: table.hasOrigin(thing) ? undefined : sourceWarning(sources),
    };
  };
  const columnsOf = (of: DefinitionKind | undefined) => [
    ...((of && COLUMNS[of]) ?? []),
    ...(host.sources && of !== MACHINES ? [SOURCE] : []),
  ];
  /** The table is made again with every letter typed; only the row in the form can have changed. */
  const origins = new WeakMap<
    DefinitionRow,
    readonly ItemSource[] | undefined
  >();
  const lineOf = (row: DefinitionRow) => {
    const typed = work?.id === row.id ? work.value : undefined,
      value = typed ?? read(row.draft ?? row.published) ?? {};
    if (typed || !origins.has(row))
      origins.set(row, host.sources?.of(known(kind!, row.id, value)));
    return definitionLine(kind!, row, value, origins.get(row));
  };
  const differences = () => {
    const row = rowOf();
    return work
      ? definitionDifferences(work.kind, read(row?.published), work.value)
      : [];
  };
  /** The item as it would be with this draft. */
  const asItem = (): InventoryDefinition | undefined => {
    if (!work) return undefined;
    if (work.kind === "weapon")
      return itemDefinitionOf({ definitionId: work.id });
    const { id, name, width, height, massKg } = work.value;
    return work.kind === "item" &&
      [id, name].every((v) => typeof v === "string") &&
      [width, height, massKg].every((v) => typeof v === "number")
      ? (work.value as unknown as InventoryDefinition)
      : undefined;
  };
  /** The weapon with this draft, when its numbers can be used. */
  const asWeapon = () =>
    work?.kind === "weapon" &&
    ["damage", "cooldownMs", "capacity", "shotCost"].every(
      (key) => typeof work!.value[key] === "number",
    )
      ? (work.value as unknown as WeaponDefinition)
      : undefined;
  /** The picture where players meet it. */
  const drawIcons = (r: Rect, d: InventoryDefinition) => {
    const rarity = forge.copy(d, asWeapon())?.quality;
    for (const { label, box, below } of iconPlaces(d, r)) {
      drawSlot(ui, box, { rarity });
      const edge = Math.min(4, box.w * 0.08);
      drawItemPicture(ui, d, {
        ...{ x: box.x + edge, y: box.y + edge },
        ...{ w: box.w - edge * 2, h: box.h - edge * 2 },
      });
      ui.ctx.save();
      ui.ctx.textAlign = "center";
      ui.text(label, box.x + box.w / 2, below, 13, "#8fb3d9");
      ui.ctx.restore();
    }
  };
  /** False: there is no picture of it (yet). */
  const paintModel = (r: Rect, d: InventoryDefinition) => {
    if (!preview) {
      if (!loadingPreview) {
        loadingPreview = true;
        void import("@sidereal/render/item-preview").then(
          ({ createItemPreview }) => {
            if (closed) return;
            preview = createItemPreview(() => ui.invalidate());
            ui.invalidate();
          },
          () => {},
        );
      }
      return false;
    }
    preview.show(d);
    preview.render(r.w * 1.5, r.h * 1.5);
    if (preview.status !== "ready") return false;
    ui.ctx.drawImage(preview.canvas, r.x, r.y, r.w, r.h);
    return true;
  };
  const drawModel = (r: Rect, d: InventoryDefinition) => {
    if (!paintModel(r, d))
      return say(
        r,
        preview?.status === "error"
          ? "It has no model yet"
          : "Loading the model…",
      );
    ui.drag("developer-item-turn", "Turn the model", r, (dx, dy) =>
      preview?.turn(dx * 0.012, dy * 0.012),
    );
  };
  const say = (r: Rect, text: string) => {
    const c = ui.ctx;
    c.save();
    c.fillStyle = "#8fb3d9";
    c.font = "15px Rajdhani, sans-serif";
    c.textAlign = "center";
    c.fillText(text, r.x + r.w / 2, r.y + r.h / 2);
    c.restore();
  };
  const cardOf = (d: InventoryDefinition, width: number) => {
    const w = Math.min(width - 20, 660);
    return {
      w,
      ...itemCard(
        ui,
        d,
        w,
        {
          icon: (_, item, box) => void paintModel(box, item),
          weapon: asWeapon(),
          roll: forge.copy(d, asWeapon()),
        },
        Infinity,
        // Two columns are too narrow to read in a small panel.
        w >= 520,
      ),
    };
  };
  const looks = () => {
    const d = asItem();
    if (!d) return undefined;
    const carried = !!d.crewItemId || !!wornModel(d),
      options = [
        ...(carried || itemModel(d) || d.assetId
          ? [{ value: "model", label: "Model" }]
          : []),
        ...(carried ? [{ value: "worn", label: "On somebody" }] : []),
        { value: "icon", label: "Icon" },
        { value: "card", label: "Card" },
      ],
      value = options.some((o) => o.value === look) ? look : options[0]!.value;
    return {
      ...{ value, options },
      change: (next: string) => {
        look = next;
        ui.invalidate();
      },
      height:
        value === "card"
          ? (width: number) => cardOf(d, width).height + 12
          : undefined,
      draw: (r: Rect) => {
        const c = ui.ctx;
        c.save();
        const sky = c.createLinearGradient(0, r.y, 0, r.y + r.h);
        sky.addColorStop(0, "#1b2a4a");
        sky.addColorStop(1, "#0a1122");
        c.fillStyle = sky;
        c.fillRect(r.x, r.y, r.w, r.h);
        c.beginPath();
        c.rect(r.x, r.y, r.w, r.h);
        c.clip();
        if (value === "model") drawModel(r, d);
        else if (value === "icon") drawIcons(r, d);
        else if (value === "worn")
          figure.draw(
            r,
            [
              {
                ...{ id: "sample", definitionId: d.id },
                equipmentSlot: d.equipSlot,
              },
            ] as unknown as Parameters<typeof figure.draw>[1],
            undefined,
          );
        else {
          const card = cardOf(d, r.w),
            // On a small screen it is drawn smaller, so all of it can be read.
            scale = Math.min(1, (r.h - 12) / card.height);
          c.translate(
            r.x + (r.w - card.w * scale) / 2,
            r.y + Math.max(6, (r.h - card.height * scale) / 2),
          );
          c.scale(scale, scale);
          card.draw({ x: 0, y: 0, w: card.w, h: card.height });
        }
        c.restore();
      },
    };
  };

  // ------------------------------------------------------------ drawing
  const toolsOf = (row: DefinitionRow | undefined): ToolbarItem[] => {
    const n = older(),
      w = work!,
      d = asItem();
    return [
      ...(d && forge.copy(d, asWeapon())
        ? [
            {
              id: "another",
              label: "Another copy",
              icon: iconPainter("refresh"),
              action: () => {
                look = "card";
                forge.another();
              },
            },
          ]
        : []),
      ...(may("definition.write") && w.kind !== MACHINES
        ? [
            {
              id: "copy",
              label: "Make a copy",
              icon: iconPainter("add"),
              text: true,
              action: () => makeNew(copyOf(w)),
            },
          ]
        : []),
      ...(detail?.past.length
        ? [
            {
              id: "revisions",
              label: `Revisions: ${detail.past.length}`,
              icon: iconPainter("history"),
              text: true,
              action: revisions,
            },
          ]
        : []),
      ...(host.live &&
      n &&
      row?.current &&
      (w.kind === "item" || w.kind === "weapon")
        ? [
            {
              id: "bring",
              label: `Change ${n} that ${n === 1 ? "exists" : "exist"} to revision ${row.current}`,
              icon: iconPainter("wrench"),
              text: true,
              action: () =>
                host.live!(
                  {
                    do: "revise",
                    ...{ kind: w.kind as "item" | "weapon", id: w.id },
                    revision: row.current,
                  },
                  `Change every ${lineOf(row).name} in the world?`,
                  "Change them",
                ),
            },
          ]
        : []),
    ];
  };
  /** What copies get, and how strong the weapon is beside others. */
  const forged = (w: Work) => {
    const d = asItem(),
      weapon = asWeapon();
    return [
      ...(d
        ? [
            {
              ...{ id: "tags-found", title: "For lockers, racks and storage" },
              fields: [
                {
                  ...{ id: "tags-all", label: "All its tags" },
                  kind: "fact" as const,
                  value: [...itemTags(d)]
                    .map((tag) => ITEM_TAGS[tag]?.label ?? tag)
                    .join(", "),
                },
              ],
            },
            forge.group(d, weapon),
          ]
        : []),
      ...(weapon ? [forge.strength(w.id, weapon)] : []),
    ].filter((group) => !!group);
  };
  const form = () => {
    const w = work;
    if (!w) return undefined;
    const row = rowOf(),
      spec = DEFINITION_KIND_SPECS[w.kind],
      issues = problems(),
      changed = differences(),
      blocker = publishBlocker(w.kind),
      drafted = !!row?.draft || unsaved(),
      origin = originOf(w),
      shown = new Map<string, number>();
    const say_ = (path: string) => {
      const [key] = path.split(/[.[]/);
      return spec.fields.find((f) => f.key === key)?.label ?? path;
    };
    for (const i of issues) shown.set(i.path, (shown.get(i.path) ?? 0) + 1);
    return {
      title: nameText(row ? lineOf(row).name : w.id),
      detail: !row?.published
        ? "New, never published"
        : drafted
          ? `Draft from revision ${row.draftFrom ?? row.current}`
          : `Revision ${row.current || row.latest}`,
      icon: ICONS[w.kind] ?? ("book" as const),
      close: () => select(undefined),
      tools: toolsOf(row),
      looks: looks(),
      groups: [
        ...(origin
          ? [sourceGroup(origin.sources, origin.warning, host.sources!)]
          : []),
        ...forged(w),
        ...definitionGroups({
          ...{ fields: spec.fields, value: w.value, issues },
          base: read(row?.published),
          title: "Values",
          change: may("definition.write") ? change : undefined,
        }),
      ],
      problems: [
        ...(notSaved ? [`Not saved: ${notSaved}`] : []),
        ...issues.map((i) =>
          i.path ? `${say_(i.path)}: ${i.message}` : i.message,
        ),
      ],
      changes: row?.published
        ? changed.map((d) => ({
            ...{ id: d.path, label: d.label },
            ...{ before: d.before, after: d.after },
            delta:
              d.change === undefined
                ? undefined
                : `${d.change > 0 ? "+" : ""}${d.change}${d.unit ? ` ${d.unit}` : ""}`,
          }))
        : [],
      discard:
        (row?.draftSha256 || unsaved()) && may("definition.write")
          ? discard
          : undefined,
      publish:
        drafted && may("definition.publish")
          ? {
              label: `Publish revision ${(row?.latest ?? 0) + 1}…`,
              run: publish,
              blocked:
                blocker ??
                (issues.length ? "Put right what is red first" : undefined) ??
                (saving || unsaved() ? "Saving the draft…" : undefined),
            }
          : undefined,
    };
  };
  return {
    /** `at`: `kind:id` of the one to show. */
    open: (at?: string) => {
      const [of, id] = at?.split(":") ?? [];
      if (of && id)
        void loadKinds()
          .then(() => {
            openKind(of);
            return load(of as DefinitionKind);
          })
          .then(() => select(id));
      else void loadKinds();
    },
    /** Whether this account may read any definition at all; the server says which. */
    any: () => kinds.length > 0,
    /** Another connection, or something changed in the world. */
    refresh() {
      if (kind) void load(kind);
      void loadDetail();
    },
    close() {
      void saveNow();
      closed = true;
      clearTimeout(saveTimer);
      figure.release();
      preview?.dispose();
      preview = undefined;
    },
    /** The room is not on the screen: its pictures give their memory back. */
    rest() {
      void saveNow();
      figure.release();
      preview?.dispose();
      preview = undefined;
      loadingPreview = false;
    },
    steps: () => ({
      undo: work && step(work.before, work.after),
      redo: work && step(work.after, work.before),
    }),
    /** True: there was something to let go of. */
    stop() {
      if (!work) return false;
      select(undefined);
      return true;
    },
    select(of: string, id: string) {
      openKind(of);
      void load(of as DefinitionKind).then(() => select(id));
    },
    commands: (): PaletteCommand[] =>
      (kind ? (rows.get(kind) ?? []) : []).map((row) => ({
        id: `definition-${kind}-${row.id}`,
        label: lineOf(row).name,
        detail: row.id,
        group: DEFINITION_KIND_SPECS[kind!].label,
        icon: iconPainter(ICONS[kind!] ?? "book"),
        run: () => select(row.id),
      })),
    status: (): StatusItem[] => [
      notSaved
        ? { id: "draft", label: "Draft", value: "not saved", tone: "danger" }
        : saving || unsaved()
          ? {
              id: "draft",
              label: "Draft",
              value: problems().length ? "not saved yet" : "saving",
            }
          : savedAt
            ? { id: "draft", label: "Draft", value: "saved", tone: "success" }
            : { id: "draft", label: "Drafts", value: "nobody else sees them" },
    ],
    draw(r: Rect) {
      const all = kind && rows.get(kind);
      if (all && (lines.of !== all || lines.work !== work?.value))
        lines = {
          of: all,
          work: work?.value,
          all: all.map(lineOf).sort((a, b) => a.name.localeCompare(b.name)),
        };
      const spec = kind && DEFINITION_KIND_SPECS[kind],
        drafts = all?.filter((d) => d.draft).length ?? 0;
      view.draw(r, {
        tabs: kinds.map((k): NavItem => ({
          ...{ id: k.kind, count: rows.get(k.kind)?.length ?? k.count },
          label: DEFINITION_KIND_SPECS[k.kind].label,
          marker:
            (rows.get(k.kind)?.some((d) => d.draft) ?? k.drafts > 0)
              ? "unsaved"
              : undefined,
        })),
        tab: kind ?? "",
        openTab: openKind,
        title: spec?.label ?? "Definitions",
        icon: (kind && ICONS[kind]) ?? "book",
        detail: drafts ? `${drafts} draft${drafts === 1 ? "" : "s"}` : "",
        columns: columnsOf(kind),
        lines: all ? lines.all : [],
        selected: work?.id,
        select,
        status: trouble
          ? {
              kind: "error",
              title: "The definitions cannot be read",
              detail: trouble,
            }
          : !all
            ? { kind: "loading", label: "Reading the definitions" }
            : undefined,
        add:
          may("definition.write") && kind !== MACHINES
            ? { label: "Make a new one", run: () => makeNew() }
            : undefined,
        form: form(),
      });
      if (asking)
        review.draw({
          title: asking.title,
          plan: asking,
          acceptLabel: asking.accept,
          pending: asking.pending,
          accept: () => void settle(),
          again: () => {
            if (asking) asking.blocked = undefined;
            ui.invalidate();
          },
          closed: () => {
            if (!asking?.pending) asking = undefined;
          },
        });
      if (naming_) {
        const n = naming_;
        naming.draw({
          title: "Which ID does it get?",
          ...{ value: n.value, max: 80, acceptLabel: "Make a draft" },
          change: (value) => {
            n.value = value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
            ui.invalidate();
          },
          accept: () => {
            const id = n.value;
            if (!kind || !DEFINITION_ID_PATTERN.test(id) || nameTaken(id))
              return;
            const start = n.from ?? DEFINITION_KIND_SPECS[kind].template(id);
            select(id, "id" in start ? { ...start, id } : start);
            if (work) keep(work, work.value);
            saveSoon();
          },
          closed: () => {},
        });
      }
    },
  };
}
export type DefinitionsRoom = ReturnType<typeof createDefinitionsRoom>;
