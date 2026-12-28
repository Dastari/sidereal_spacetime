/**
 * The room for star systems (#876): star, planets, moons, asteroid fields and zones on one map. It
 * shows what is live, and a draft to work on that nobody else sees. Every step is on the server a
 * moment later; the world changes only through "Go live", which shows first what will be different.
 */
import {
  createDeveloperNameDialog,
  createDeveloperSystem,
  type DeveloperBarProps,
  type SystemHandle,
  type SystemPreviewDot,
  type SystemThingMark,
} from "@sidereal/canvas-ui/developer";
import {
  createToasts,
  iconPainter,
  nameText,
  type PaletteCommand,
  type StatusItem,
  type ToolbarItem,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  isProceduralField,
  type FieldBrushOp,
  type FieldBrushStroke,
} from "@sidereal/content/asteroid-fields";
import { CELESTIAL_ASSETS } from "@sidereal/content/celestial-assets";
import { starKind } from "@sidereal/content/stars";
import {
  mapBodyOutline,
  moveMapBody,
  newAsteroidField,
  newMapGate,
  systemCenter,
} from "@sidereal/content/system-map";
import { newMapZone } from "@sidereal/content/zones";
import { FIELD_LIMITS, fieldOrigin } from "@sidereal/sim/asteroid-fields";
import { spaceRegion, type SpaceRegion } from "@sidereal/sim/space-background";
import {
  liveDraftId,
  type DraftChange,
  type DraftDetail,
  type DraftList,
} from "@sidereal/sim/developer-draft";
import type { DeveloperChange } from "@sidereal/sim/developer-change";
import {
  editSystemMap,
  newStarSystem,
  systemCommands,
  systemDifference,
  UNNAMED_SYSTEM,
  type SystemCommand,
  type SystemList,
} from "@sidereal/sim/system-draft";
import { fieldBounds, fieldCount } from "@sidereal/sim/system-map";
import { setZoneHandle, splitZoneEdge } from "@sidereal/sim/zone-path";
import { ambienceGroups, type HasAmbience } from "./ambience-form";
import {
  areaGroups,
  bodyGroups,
  depotGroups,
  gateGroups,
  holesOf,
  keepCount,
  lying,
  outlineOf,
  previewDotsOf,
  systemGroups,
  type Body,
  type Depot,
  type Doc,
  type Field,
  type FieldBrushConfig,
  type Gate,
  type Zone,
} from "./system-form";

type Ui = Parameters<typeof createDeveloperSystem>[0];
type Rect = { x: number; y: number; w: number; h: number };
type Place = { readonly x: number; readonly y: number };
export interface DraftCalls {
  draftList(args: { kind: string }): Promise<string>;
  draft(args: { id: string }): Promise<string>;
  draftChange(args: {
    draftId: string;
    operationId: string;
    expectedRevision: bigint;
    changeJson: string;
  }): Promise<unknown>;
}
export interface SystemsHost {
  readonly ask: <T>(
    question: (calls: DraftCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  readonly may: () => boolean;
  /** Tries a change of the world out and asks; undefined without the right to change it. */
  readonly live?: (change: DeveloperChange, title: string, ok: string) => void;
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
  readonly systemId: () => string;
  /** Ships and stations that are there now. */
  readonly things: (
    systemId: string,
    middle: Place,
  ) => Promise<readonly SystemThingMark[]>;
  /** Flies there in the world. */
  readonly show: (body: {
    id: string;
    at: Place & { systemId: string };
  }) => void;
  /** Puts the camera there in the world and stays in this room. */
  readonly visit?: (at: Place & { systemId: string }) => void;
  /** The map that is seen in the world is another one now. */
  readonly seen?: () => void;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly files?: SystemFiles;
}
export interface SystemFiles {
  save(name: string, text: string): void | Promise<void>;
  pick(): Promise<string | undefined>;
}

const KEPT = "sidereal.developer.system.v1";
const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^(SenderError|Error): /,
    "",
  );
const FILE_MOST = 300_000;
type FilePickers = {
  showSaveFilePicker?(options: object): Promise<{
    createWritable(): Promise<{
      write(text: string): Promise<void>;
      close(): Promise<void>;
    }>;
  }>;
  showOpenFilePicker?(options: object): Promise<{ getFile(): Promise<File> }[]>;
};
const jsonFiles = (description: string) => [
  { description, accept: { "application/json": [".json"] } },
];
const NO_PICKER = "This browser cannot open files. Use Chrome or Edge for this";
/** The window of the operating system for files; everything else of the tool is on the canvas. */
export const browserFiles = (description: string): SystemFiles => ({
  async save(name, text) {
    const w = window as unknown as FilePickers;
    if (!w.showSaveFilePicker) throw Error(NO_PICKER);
    const file = await w.showSaveFilePicker({
        suggestedName: name,
        types: jsonFiles(description),
      }),
      out = await file.createWritable();
    await out.write(text);
    await out.close();
  },
  async pick() {
    const w = window as unknown as FilePickers;
    if (!w.showOpenFilePicker) throw Error(NO_PICKER);
    const [picked] = await w.showOpenFilePicker({
      types: jsonFiles(description),
    });
    if (!picked) return undefined;
    const file = await picked.getFile();
    return file.size > FILE_MOST ? "" : file.text();
  },
});
/** Closing the window of the operating system is no fault. */
export const wasClosed = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError";
/** How a map is kept in the project's files: equal maps are equal text. */
export const mapFile = (d: Doc) => ({
  name: `${d.id}.json`,
  text: `${JSON.stringify(d, null, 2)}\n`,
});

type NewThing = "planet" | "moon" | "star" | "fields" | "zones" | "gates";
const NEW: Readonly<Record<NewThing, string>> = {
  planet: "planet",
  moon: "moon",
  star: "star",
  fields: "asteroid field",
  zones: "zone",
  gates: "jump gate",
};
const nodeOf = (list: SystemList, id: string) => `${list}:${id}`;
const readNode = (node: string | undefined) => {
  const [, list, id] =
    /^(bodies|fields|zones|gates|depots):(.+)$/.exec(node ?? "") ?? [];
  return list && id ? { list: list as SystemList, id } : undefined;
};
const middle = (values: readonly number[], otherwise: number) =>
  values.length
    ? [...values].sort((a, b) => a - b)[values.length >> 1]!
    : otherwise;

/** Procedural ring starter defaults: flies on the ship plane, clamped inside the system sphere. */
export function addThing(
  d: Doc,
  kind: NewThing,
  at: Place,
  id: string,
  near?: Body,
  /** From the middle of the picture to its edge. */
  reachM = d.radius,
) {
  if (kind === "fields") {
    const center = systemCenter(d);
    const room = Math.max(
      120,
      d.radius - Math.hypot(at.x - center.x, at.y - center.y) - 100,
    );
    const outer = Math.round(
      Math.max(120, Math.min(room, Math.max(800, reachM * 0.25), 5000)),
    );
    const inner = Math.round(Math.max(0, Math.min(outer - 50, outer * 0.45)));
    const f: Field = {
      ...newAsteroidField(id, at.x, at.y),
      procedural: true,
      shape: "ring",
      height: 0,
      width: outer * 2,
      length: outer * 2,
      depth: 12,
      innerRadius: inner,
      outerRadius: outer,
      arcStartRad: 0,
      arcSweepRad: Math.PI * 2,
      density: 30,
      edgeFalloff: 0.25,
      minRadius: 3,
      maxRadius: 12,
      sizeDistribution: "small-heavy",
      materials: [
        {
          materialId: "iron-ore",
          chancePct: 60,
          richness: { small: 8, medium: 14, large: 24 },
        },
      ],
      finds: [],
      dangerLevel: 0,
      policeLevel: 0,
      respawnSeconds: DEFAULT_FIELD_RESPAWN_SECONDS,
    };
    d.fields.push(f);
    return nodeOf(kind, id);
  }
  if (kind === "zones") {
    const across = Math.max(1, reachM * 0.4);
    (d.zones ??= []).push({
      ...newMapZone(id, at.x, at.y),
      ...{ width: across, length: across, height: systemCenter(d).height },
    });
    return nodeOf(kind, id);
  }
  if (kind === "gates") {
    const gate = newMapGate(id, at.x, at.y),
      gates = (d.gates ??= []);
    // Two gates are often placed one after the other, and then chosen by name.
    for (let n = 2; gates.some(({ name }) => name === gate.name); n++)
      gate.name = `New jump gate ${n}`;
    gates.push(gate);
    return nodeOf(kind, id);
  }
  const alike = d.bodies.filter(
      (b) =>
        b.kind === kind ||
        (kind === "moon" &&
          d.bodies.some((p) => p.id === b.parentId && p.kind !== "star")),
    ),
    look = CELESTIAL_ASSETS.find((a) =>
      kind === "star"
        ? a.kind === "star"
        : a.kind !== "star" && (a.style === "moon") === (kind === "moon"),
    )!,
    radius = middle(
      alike.map((b) => b.radius),
      { star: starKind(look.id)?.radiusM ?? 72, planet: 30, moon: 7 }[kind],
    );
  d.bodies.push({
    ...{ id, name: `New ${kind}`, kind, radius, x: at.x, y: at.y },
    height: lying(radius),
    appearance: look.id,
    seed: look.seed ?? 1,
    parentId:
      kind === "star"
        ? null
        : kind === "moon"
          ? (near?.id ?? null)
          : (d.primaryStarId ?? null),
  });
  if (kind === "star" && !d.primaryStarId) d.primaryStarId = id;
  return nodeOf("bodies", id);
}

export function createSystemsRoom(ui: Ui, host: SystemsHost) {
  const view = createDeveloperSystem(ui, "developer-system"),
    naming = createDeveloperNameDialog(ui, "developer-system-name"),
    toasts = createToasts(ui, "developer-system-toast"),
    files = host.files ?? browserFiles("Star system");
  let list: DraftList | undefined,
    open: DraftDetail<Doc> | undefined,
    /** The live map of the same system; undefined when it is not in the world. */
    live: DraftDetail<Doc> | undefined,
    trouble = "",
    selected: string | undefined,
    /** Shown while something is being dragged. */
    preview: Doc | undefined,
    placing:
      | NewThing
      | { list: "fields"; source: Field }
      | { list: "zones"; source: Zone }
      | undefined,
    point: number | undefined,
    brushOp: FieldBrushOp = "add",
    brushRadiusM = 600,
    brushWeight = 0.8,
    painting = false,
    strokeBuf: { fieldId: string; added: FieldBrushStroke[] } | undefined,
    things: readonly SystemThingMark[] = [],
    renaming: string | undefined,
    readings = 0,
    waiting = 0,
    closed = false,
    fitted = false,
    /** The world is seen behind the form, as this map makes it. */
    world = false,
    shown: { of?: Doc; region?: SpaceRegion } = {};
  let tree: { of?: Doc; nodes: readonly TreeItem[]; total: number } = {
    ...{ nodes: [], total: 0 },
  };
  let differs: { of?: Doc; from?: Doc; lines: readonly string[] } = {
    lines: [],
  };
  let dotCache: {
    of?: Doc;
    selected?: string;
    dots: readonly SystemPreviewDot[];
  } = { dots: [] };
  const doc = () => preview ?? open?.document;
  const isLive = () => !!open && open.revision === "0";
  const draft = () => (open && !isLive() ? open : undefined);
  const say = (title: string, error?: unknown) => {
    toasts.push({
      ...{ id: "said", title, duration: error ? 9000 : 4000 },
      ...(error
        ? { detail: words(error), tone: "danger", icon: "warning" }
        : { tone: "success", icon: "check" }),
    });
    ui.invalidate();
  };

  // ------------------------------------------------------------ reading
  const readList = async () => {
    const got = await host.ask<DraftList>((c) =>
      c.draftList({ kind: "system" }),
    );
    if (got) list = got;
  };
  const readOne = (id: string) =>
    host.ask<DraftDetail<Doc>>((c) => c.draft({ id }));
  const readThings = async (d: Doc) => {
    try {
      const got = await host.things(d.id, systemCenter(d));
      if (open?.document.id === d.id) things = got;
    } catch {
      // Only for seeing what is near.
      things = [];
    }
    ui.invalidate();
  };
  /** Opens a draft or a live map. The camera moves only for another one. */
  const show = async (id: string) => {
    const mine = ++readings,
      other = id !== open?.id;
    try {
      const got = await readOne(id);
      if (!got || mine !== readings || closed) return;
      if (!list || other) await readList();
      const system = got.document.id,
        known = list?.designs.some((d) => d.id === system);
      const now =
        got.revision === "0"
          ? got
          : known
            ? await readOne(liveDraftId("system", system))
            : undefined;
      if (mine !== readings || closed) return;
      open = got;
      live = now;
      preview = undefined;
      trouble = "";
      if (other) {
        ({ selected, point, placing } = {
          ...{ selected: undefined, point: undefined, placing: undefined },
        });
        painting = false;
        strokeBuf = undefined;
        fitted = false;
        things = [];
        void readThings(got.document);
      }
      try {
        if (isLive()) host.storage?.removeItem(KEPT);
        else host.storage?.setItem(KEPT, id);
      } catch {
        // It is only opened again next time.
      }
    } catch (error) {
      if (mine !== readings) return;
      if (open) say("The map cannot be read", error);
      else trouble = words(error);
    }
    ui.invalidate();
  };
  const start = async () => {
    try {
      await readList();
      const last = host.storage?.getItem(KEPT),
        found = list?.drafts.find((d) => d.id === last && !d.dropped);
      const here =
        list?.designs.find((d) => d.id === host.systemId()) ?? list?.designs[0];
      if (found) await show(found.id);
      else if (here) await show(liveDraftId("system", here.id));
      else trouble = "There is no star system in the world";
    } catch (error) {
      trouble = words(error);
    }
    ui.invalidate();
  };

  // ------------------------------------------------------------ changing a draft
  let queue: Promise<unknown> = Promise.resolve();
  /** The revision each draft has once everything that waits is done. */
  const ahead = new Map<string, { n: bigint; waits: number; bad?: true }>();
  /** One after the other, each on the revision that the one before made. */
  const send = (
    id: string,
    change: DraftChange<Doc, SystemCommand>,
    title: string,
  ) => {
    waiting++;
    let own = ahead.get(id);
    if (!own?.waits || own.bad) {
      own = { n: BigInt(open?.id === id ? open.revision : "0"), waits: 0 };
      ahead.set(id, own);
    }
    const line = own;
    line.waits++;
    const done = queue.then(async () => {
      // What came after a refused step was built on it.
      if (line.bad) return false;
      try {
        await host.ask<unknown>(async (c) => {
          await c.draftChange({
            draftId: id,
            operationId: `dev-${crypto.randomUUID()}`,
            expectedRevision: line.n,
            changeJson: JSON.stringify(change),
          });
          return "null";
        });
        line.n++;
        return true;
      } catch (error) {
        line.bad = true;
        say(title, error);
        return false;
      }
    });
    queue = done.then(async () => {
      waiting--;
      line.waits--;
      if (!line.waits && open?.id === id && !closed) await show(id);
    });
    ui.invalidate();
    return done;
  };
  /** A slider that still moves. It becomes one step when it rests or something else is done. */
  let moving:
    | {
        key: string;
        run: (map: Doc) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  const settle = () => {
    if (!moving) return;
    const { run, timer } = moving;
    clearTimeout(timer);
    moving = undefined;
    edit(run);
  };
  const soon = (key: string, run: (map: Doc) => void) => {
    if (moving && moving.key !== key) settle();
    clearTimeout(moving?.timer);
    moving = { key, run, timer: setTimeout(settle, 400) };
    during(false, run);
  };
  /** Shows the step at once and sends it. False: it is not possible, and why has been said. */
  const edit = (run: (map: Doc) => void) => {
    settle();
    preview = undefined;
    const now = draft();
    if (!now) return false;
    const next = structuredClone(now.document);
    run(next);
    const commands = systemCommands(now.document, next);
    ui.invalidate();
    if (!commands.length) return true;
    try {
      const { document } = editSystemMap(now.document, commands);
      open = { ...now, document };
    } catch (error) {
      say("That is not possible", error);
      return false;
    }
    void send(now.id, { do: "edit", commands }, "The step was not saved");
    return true;
  };
  const newDraft = async (
    from: { design: string } | { document: Doc },
    name: string,
  ) => {
    const id = crypto.randomUUID();
    if (
      await send(
        id,
        { do: "open", kind: "system", name, ...from },
        "There is no draft",
      )
    )
      await show(id);
  };
  const draftOfLive = () => {
    if (!open) return;
    const { name } = open.document,
      n = (list?.drafts ?? []).filter((d) => d.name.startsWith(name)).length;
    void newDraft(
      { design: open.document.id },
      `${name}, draft ${n + 1}`.slice(-40),
    );
  };
  /** A star with nothing round it, in a free place between the systems that are there. */
  const newSystem = async () => {
    try {
      await readList();
      const others = await Promise.all(
          (list?.designs ?? []).map(({ id }) =>
            readOne(liveDraftId("system", id)),
          ),
        ),
        n = (list?.drafts ?? []).filter((d) =>
          d.name.startsWith(UNNAMED_SYSTEM),
        ).length;
      if (closed) return;
      await newDraft(
        {
          document: newStarSystem(
            crypto.randomUUID(),
            crypto.randomUUID(),
            others.flatMap((o) =>
              o
                ? [
                    {
                      center: systemCenter(o.document),
                      radius: o.document.radius,
                    },
                  ]
                : [],
            ),
          ),
        },
        n ? `${UNNAMED_SYSTEM} ${n + 1}` : UNNAMED_SYSTEM,
      );
      select("system");
    } catch (error) {
      say("There is no new star system", error);
    }
  };
  const readFile = async () => {
    let text: string | undefined;
    try {
      text = await files.pick();
    } catch (error) {
      if (!wasClosed(error)) say("The file was not opened", error);
      return;
    }
    if (text === undefined || closed) return;
    try {
      const document = JSON.parse(text) as Doc;
      await newDraft(
        { document },
        `${String(document.name).slice(0, 28)} from file`,
      );
    } catch (error) {
      say("This file is not a map of a star system", error);
    }
  };
  const drop = () => {
    const now = draft();
    if (!now) return;
    const { id, document } = now;
    void send(id, { do: "drop" }, "The draft is still there").then((done) => {
      if (!done) return;
      toasts.push({
        ...{
          id: "said",
          title: `${now.name} is removed`,
          icon: iconPainter("trash"),
        },
        action: {
          label: "Bring it back",
          run: () => void bring(id, BigInt(now.revision) + 1n),
        },
      });
      void readList().then(() =>
        list?.designs.some((d) => d.id === document.id)
          ? show(liveDraftId("system", document.id))
          : start(),
      );
    });
  };
  const bring = async (id: string, from: bigint) => {
    try {
      await host.ask<unknown>(async (c) => {
        await c.draftChange({
          ...{ draftId: id, operationId: `dev-${crypto.randomUUID()}` },
          expectedRevision: from,
          changeJson: JSON.stringify({ do: "bring" }),
        });
        return "null";
      });
      await show(id);
    } catch (error) {
      say("The draft was not brought back", error);
    }
  };
  const chooseMap = () => {
    if (!list) return;
    void readList().catch(() => {});
    const { designs, drafts } = list,
      icon = iconPainter("galaxy");
    host.choose("Which map? A live one, or a draft", [
      ...drafts
        .filter((d) => !d.dropped)
        .map((d) => ({
          ...{ id: d.id, label: nameText(d.name), group: "Drafts" },
          ...{ detail: d.by && `Last changed by ${d.by}`, icon },
          run: () => void show(d.id),
        })),
      ...designs.map((d) => ({
        ...{ id: `live-${d.id}`, label: nameText(d.name), icon },
        ...{ group: "Live maps", detail: d.detail },
        run: () => void show(liveDraftId("system", d.id)),
      })),
      {
        ...{ id: "new-system", label: "New star system", group: "New" },
        ...{ detail: "One star. Nobody sees it before it goes live", icon },
        run: () => void newSystem(),
      },
      {
        ...{ id: "file", label: "Read a map from a file", group: "Files" },
        icon: iconPainter("upload"),
        run: () => void readFile(),
      },
      ...drafts
        .filter((d) => d.dropped)
        .map((d) => ({
          ...{ id: d.id, label: `Bring back ${d.name}`, group: "Removed" },
          icon: iconPainter("undo"),
          run: () => void bring(d.id, BigInt(d.revision)),
        })),
    ]);
  };
  const lines = () => {
    if (
      open &&
      live &&
      (differs.of !== open.document || differs.from !== live.document)
    )
      differs = {
        ...{ of: open.document, from: live.document },
        lines: systemDifference(live.document, open.document),
      };
    return live ? differs.lines : [];
  };
  const goLive = async () => {
    // What was done last is saved first.
    await queue;
    const now = draft();
    if (!now || !host.live || closed) return;
    host.live(
      { do: "map", draftId: now.id, revision: Number(now.revision) },
      live
        ? `Change ${now.document.name} for everybody?`
        : `Put ${now.document.name} into the world?`,
      "Go live",
    );
  };

  // ------------------------------------------------------------ what is selected
  const chosen = () => {
    const at = readNode(selected),
      item =
        at &&
        (doc()?.[at.list] ?? []).find((i: { id: string }) => i.id === at.id);
    if (!at || !item) return undefined;
    if (at.list === "bodies") return { list: at.list, item: item as Body };
    if (at.list === "gates") return { list: at.list, item: item as Gate };
    if (at.list === "depots") return { list: at.list, item: item as Depot };
    return { list: at.list, item: item as Field | Zone };
  };
  const select = (node: string | undefined) => {
    // A press on a heading only opens it.
    if (node && node !== "system" && !readNode(node)) return;
    if (node === selected) return;
    settle();
    selected = node;
    point = undefined;
    painting = false;
    strokeBuf = undefined;
    ui.invalidate();
  };
  const moveTo = (d: Doc, node: string, to: Place) => {
    const at = readNode(node);
    if (at?.list === "bodies") {
      const body = d.bodies.find((b) => b.id === at.id);
      if (body) moveMapBody(d, at.id, { ...to, height: body.height });
    } else if (at?.list === "fields") {
      const f = d.fields.find((a) => a.id === at.id);
      if (!f) return;
      const anchor = f.anchorBodyId
        ? d.bodies.find((b) => b.id === f.anchorBodyId)
        : undefined;
      if (anchor) {
        f.x = to.x - anchor.x;
        f.y = to.y - anchor.y;
      } else {
        Object.assign(f, to);
      }
    } else if (at) {
      const area = d[at.list]?.find((a) => a.id === at.id);
      if (area) Object.assign(area, to);
    }
  };
  /** Shows it while the pointer is down, and keeps it when it is let go. */
  const during = (done: boolean, run: (map: Doc) => void) => {
    if (done) return void edit(run);
    const now = draft();
    if (!now) return;
    preview = structuredClone(now.document);
    run(preview);
    ui.invalidate();
  };
  const TWO_PI = Math.PI * 2;
  const handles = (d: Doc, area: Field | Zone): SystemHandle[] => {
    const isField = "seed" in area;
    const o = isField ? fieldOrigin(area, d.bodies) : area;
    if (area.shape === "polygon" || area.shape === "belt") {
      const bent = area.shape === "polygon" && area.vertices[point ?? -1];
      return [
        ...area.vertices.map((v, i) => ({
          ...{ id: `point-${i}`, x: o.x + v.x, y: o.y + v.y },
          ...{ label: `Point ${i + 1}`, chosen: i === point },
        })),
        // How the line bends on its way to the chosen point and away from it.
        ...(["in", "out"] as const).flatMap((side) => {
          const pull = bent && bent[side];
          if (!bent || !pull) return [];
          const from = { x: o.x + bent.x, y: o.y + bent.y };
          return [
            {
              ...{ id: `bend-${side}`, from },
              ...{ x: from.x + pull.x, y: from.y + pull.y },
              label: `Bend ${side === "in" ? "before" : "after"} point ${point! + 1}`,
            },
          ];
        }),
      ];
    }
    if (area.shape === "ring") {
      const f = area as Field;
      const inner = Math.max(0, f.innerRadius ?? 0);
      const outer = Math.max(
        inner + 10,
        f.outerRadius ?? Math.max(f.width, f.length) / 2,
      );
      const start = f.arcStartRad ?? 0;
      const sweep = Math.min(TWO_PI, Math.max(0.05, f.arcSweepRad ?? TWO_PI));
      const midAngle = start + sweep / 2;
      const midR = (inner + outer) / 2;
      const out: SystemHandle[] = [
        {
          id: "outer",
          x: o.x + Math.cos(midAngle) * outer,
          y: o.y + Math.sin(midAngle) * outer,
          label: "Outer radius",
        },
        {
          id: "inner",
          x: o.x + Math.cos(midAngle) * inner,
          y: o.y + Math.sin(midAngle) * inner,
          label: "Inner radius",
        },
      ];
      if (sweep < TWO_PI - 1e-3) {
        out.push(
          {
            id: "arc-start",
            x: o.x + Math.cos(start) * midR,
            y: o.y + Math.sin(start) * midR,
            label: "Arc start",
          },
          {
            id: "arc-end",
            x: o.x + Math.cos(start + sweep) * midR,
            y: o.y + Math.sin(start + sweep) * midR,
            label: "Arc end",
          },
        );
      }
      return out;
    }
    if (area.shape === "disc") {
      const f = area as Field;
      const outer = Math.max(
        10,
        f.outerRadius ?? Math.max(f.width, f.length) / 2,
      );
      return [{ id: "outer", x: o.x + outer, y: o.y, label: "Radius" }];
    }
    if (area.shape === "ellipse") {
      const rot = (area as Field).rotationRad ?? 0;
      const c = Math.cos(rot),
        s = Math.sin(rot);
      return [
        {
          id: "width",
          x: o.x + (area.width / 2) * c,
          y: o.y + (area.width / 2) * s,
          label: "Width",
        },
        {
          id: "length",
          x: o.x - (area.length / 2) * s,
          y: o.y + (area.length / 2) * c,
          label: "Length",
        },
      ];
    }
    if (area.shape === "blob") return [];
    return [
      {
        id: "width",
        x: area.x + area.width / 2,
        y: area.y,
        label: "Width",
      },
      {
        ...{ id: "length", x: area.x, y: area.y + area.length / 2 },
        label: "Length",
      },
    ];
  };
  const reshape = (handle: string, to: Place, done: boolean) => {
    const at = readNode(selected);
    if (!at || (at.list !== "fields" && at.list !== "zones")) return;
    const { list } = at;
    during(done, (map) => {
      const a = map[list]?.find((a) => a.id === at.id) as Field;
      if (!a) return;
      const o = list === "fields" ? fieldOrigin(a, map.bodies) : a;
      const dx = to.x - o.x;
      const dy = to.y - o.y;
      const run = () => {
        const corner = /^point-(\d+)$/.exec(handle);
        if (corner) {
          const v = a.vertices[Number(corner[1])];
          if (v) Object.assign(v, { x: dx, y: dy });
        } else if (handle === "bend-in" || handle === "bend-out") {
          const v = a.vertices[point ?? -1];
          if (v)
            setZoneHandle(v, handle === "bend-in" ? "in" : "out", {
              x: dx - v.x,
              y: dy - v.y,
            });
        } else if (handle === "outer") {
          const r = Math.max(10, Math.hypot(dx, dy));
          a.outerRadius =
            a.shape === "ring" ? Math.max((a.innerRadius ?? 0) + 10, r) : r;
        } else if (handle === "inner") {
          const outer = a.outerRadius ?? Math.max(a.width, a.length) / 2;
          a.innerRadius = Math.max(0, Math.min(outer - 10, Math.hypot(dx, dy)));
        } else if (handle === "arc-start") {
          const end = (a.arcStartRad ?? 0) + (a.arcSweepRad ?? TWO_PI);
          const nextStart = Math.atan2(dy, dx);
          let sweep = (end - nextStart) % TWO_PI;
          if (sweep < 0) sweep += TWO_PI;
          a.arcStartRad = nextStart;
          a.arcSweepRad = Math.max(0.1, Math.min(TWO_PI, sweep));
        } else if (handle === "arc-end") {
          const start = a.arcStartRad ?? 0;
          let sweep = (Math.atan2(dy, dx) - start) % TWO_PI;
          if (sweep < 0) sweep += TWO_PI;
          a.arcSweepRad = Math.max(0.1, Math.min(TWO_PI, sweep));
        } else if (handle === "width") {
          if (a.shape === "ellipse") {
            const rot = a.rotationRad ?? 0;
            const proj = Math.abs(dx * Math.cos(rot) + dy * Math.sin(rot));
            a.width = Math.max(10, proj * 2);
          } else {
            a.width = Math.max(1, Math.abs(dx) * 2);
          }
        } else {
          if (a.shape === "ellipse") {
            const rot = a.rotationRad ?? 0;
            const proj = Math.abs(-dx * Math.sin(rot) + dy * Math.cos(rot));
            a.length = Math.max(10, proj * 2);
          } else {
            a.length = Math.max(1, Math.abs(dy) * 2);
          }
        }
      };
      if (list === "fields" && !isProceduralField(a)) keepCount(a, run);
      else run();
    });
  };
  const morePoints = (list: "fields" | "zones", id: string) =>
    edit((map) => {
      const a = map[list]!.find((a) => a.id === id)! as Field,
        { vertices: v } = a;
      if (a.shape === "belt") {
        if (v.length >= FIELD_LIMITS.maxBeltVertices) return;
        const last = v[v.length - 1] ?? { x: 0, y: 0 };
        const prev = v[v.length - 2] ?? { x: last.x - 400, y: last.y };
        v.push({
          x: last.x + (last.x - prev.x) * 0.5,
          y: last.y + (last.y - prev.y) * 0.5,
        });
        point = v.length - 1;
        return;
      }
      const far = v.map((p, i) => {
          const q = v[(i + 1) % v.length]!;
          return Math.hypot(p.x - q.x, p.y - q.y);
        }),
        // After the chosen point, else in the longest side.
        at = point ?? far.indexOf(Math.max(...far));
      const run = () => splitZoneEdge(v, at);
      if (list === "fields" && !isProceduralField(a)) keepCount(a, run);
      else run();
      point = at + 1;
    });
  const fewerPoints = (list: "fields" | "zones", id: string) => {
    const at = point;
    if (at === undefined) return;
    point = undefined;
    edit((map) => {
      const a = map[list]!.find((a) => a.id === id)! as Field & Zone,
        run = () => void a.vertices.splice(at, 1);
      if (list === "fields" && !isProceduralField(a)) keepCount(a, run);
      else run();
    });
  };
  /** Accumulate brush strokes during drag and commit as ONE undoable edit step on release. */
  const paintStroke = (at: Place, phase: "start" | "move" | "end") => {
    const now = draft();
    const sel = chosen();
    if (!now || sel?.list !== "fields" || sel.item.shape !== "blob") {
      strokeBuf = undefined;
      return;
    }
    const fieldId = sel.item.id;
    const baseField = now.document.fields.find((f) => f.id === fieldId);
    if (!baseField) return;
    const origin = fieldOrigin(baseField, now.document.bodies);
    const lx = Number((at.x - origin.x).toFixed(1));
    const ly = Number((at.y - origin.y).toFixed(1));
    const dab = (): FieldBrushStroke => ({
      x: lx,
      y: ly,
      radius: Math.max(5, Math.round(brushRadiusM)),
      weight:
        brushOp === "density"
          ? Math.max(0.1, Math.min(2, Number(brushWeight.toFixed(2))))
          : Math.max(0.1, Math.min(1, Number(brushWeight.toFixed(2)))),
      op: brushOp,
    });

    if (phase === "start") {
      const existing = baseField.strokes?.length ?? 0;
      if (existing >= FIELD_LIMITS.maxStrokes) {
        say(
          "Brush limit reached",
          `A painted field holds at most ${FIELD_LIMITS.maxStrokes} strokes`,
        );
        return;
      }
      strokeBuf = { fieldId, added: [dab()] };
      preview = structuredClone(now.document);
      const pf = preview.fields.find((f) => f.id === fieldId)!;
      pf.strokes = [...(pf.strokes ?? []), ...strokeBuf.added];
      ui.invalidate();
      return;
    }
    if (phase === "move") {
      if (!strokeBuf || strokeBuf.fieldId !== fieldId) return;
      const existing = baseField.strokes?.length ?? 0;
      if (existing + strokeBuf.added.length >= FIELD_LIMITS.maxStrokes) return;
      const last = strokeBuf.added.at(-1);
      const minSpacing = Math.max(20, brushRadiusM * 0.35);
      if (last && Math.hypot(lx - last.x, ly - last.y) < minSpacing) return;
      strokeBuf.added.push(dab());
      preview = structuredClone(now.document);
      const pf = preview.fields.find((f) => f.id === fieldId)!;
      pf.strokes = [...(pf.strokes ?? []), ...strokeBuf.added];
      ui.invalidate();
      return;
    }
    // phase === "end": idempotent commit of the whole stroke as one undoable step.
    const finished = strokeBuf;
    strokeBuf = undefined;
    if (!finished || finished.fieldId !== fieldId || !finished.added.length) {
      preview = undefined;
      ui.invalidate();
      return;
    }
    const added = finished.added;
    edit((map) => {
      const f = map.fields.find((item) => item.id === fieldId);
      if (!f) return;
      const list = [...(f.strokes ?? [])];
      for (const st of added) {
        if (list.length >= FIELD_LIMITS.maxStrokes) break;
        list.push(st);
      }
      f.strokes = list;
    });
  };
  const remove = () => {
    const now = chosen();
    if (!now) return;
    const { list, item } = now,
      before = selected;
    selected = undefined;
    if (
      !edit((map) => {
        if (list === "bodies" && map.primaryStarId === item.id) {
          const { x, y, height } = item as Body;
          map.center = { x, y, height };
          delete map.primaryStarId;
        }
        const all = map[list]!;
        all.splice(
          all.findIndex((i) => i.id === item.id),
          1,
        );
        if (
          (list === "zones" || list === "gates" || list === "depots") &&
          !all.length &&
          !live?.document[list]
        )
          delete map[list];
      })
    )
      selected = before;
  };
  const put = (at: Place) => {
    const tool = placing;
    if (!tool) return;
    const kind = typeof tool === "string" ? tool : tool.list;
    const near = moonOf(),
      prefix =
        kind === "fields"
          ? "field"
          : kind === "zones"
            ? "zone"
            : kind === "gates"
              ? "gate"
              : "body",
      id = `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
    let node: string | undefined;
    placing = undefined;
    const reach = view.middle()?.reachM;
    if (
      edit((map) => {
        if (typeof tool === "string") {
          node = addThing(map, kind, at, id, near, reach);
          return;
        }
        // Preserve local outlines, density strokes, and any parent-relative coordinates.
        const name = tool.source.name.slice(0, 70) + " copy";
        if (tool.list === "fields")
          map.fields.push({ ...structuredClone(tool.source), id, name });
        else
          (map.zones ??= []).push({
            ...structuredClone(tool.source),
            id,
            name,
          });
        node = nodeOf(tool.list, id);
        moveTo(map, node, at);
      })
    ) {
      select(node);
      // It is a dot on the map of a system.
      if (kind === "fields") focus(node!);
    }
    // Still in the hand, so the next click can be a better place.
    else placing = tool;
    ui.invalidate();
  };
  /** The planet that a new moon goes round. */
  const moonOf = () => {
    const now = chosen(),
      d = doc();
    if (!d || now?.list !== "bodies" || now.item.kind === "star")
      return undefined;
    const parent = d.bodies.find((b) => b.id === now.item.parentId);
    return parent && parent.kind !== "star" ? parent : now.item;
  };
  const begin = (kind: NewThing) => {
    placing = placing === kind ? undefined : kind;
    ui.invalidate();
  };

  // ------------------------------------------------------------ the picture
  const nodes = (d: Doc): TreeItem[] => {
    const bodyNode = (b: Body): TreeItem => {
      const children = d.bodies
        .filter((c) => c.parentId === b.id && b.kind !== "star")
        .map(bodyNode);
      return {
        ...{ id: nodeOf("bodies", b.id), label: nameText(b.name) },
        icon: iconPainter(b.kind === "star" ? "star" : "planet"),
        ...(children.length ? { children } : {}),
      };
    };
    // Planets stand beside their star, so the list is short and open at once.
    const worlds = mapBodyOutline(d.bodies).filter((b) => {
      const parent = d.bodies.find((p) => p.id === b.parentId);
      return !parent || parent.kind === "star";
    });
    const area = (list: "fields" | "zones", icon: "asteroid" | "map-pin") =>
      (d[list] ?? []).map((a): TreeItem => ({
        ...{ id: nodeOf(list, a.id), label: nameText(a.name) },
        icon: iconPainter(icon),
        detail:
          list === "fields"
            ? `${fieldCount(a as Field, d.bodies)} asteroids`
            : undefined,
      }));
    return [
      { id: "system", label: nameText(d.name), icon: iconPainter("galaxy") },
      {
        ...{ id: "bodies", label: "Star and planets" },
        ...{ icon: iconPainter("planet"), children: worlds.map(bodyNode) },
      },
      ...(d.fields.length
        ? [
            {
              ...{ id: "fields", label: "Asteroid fields" },
              icon: iconPainter("asteroid"),
              children: area("fields", "asteroid"),
            },
          ]
        : []),
      ...(d.zones?.length
        ? [
            {
              ...{ id: "zones", label: "Zones" },
              icon: iconPainter("map-pin"),
              children: area("zones", "map-pin"),
            },
          ]
        : []),
      ...(d.gates?.length
        ? [
            {
              ...{ id: "gates", label: "Jump gates" },
              icon: iconPainter("jump-gate"),
              children: d.gates.map((g): TreeItem => ({
                ...{ id: nodeOf("gates", g.id), label: nameText(g.name) },
                icon: iconPainter("jump-gate"),
                detail: g.look || undefined,
              })),
            },
          ]
        : []),
      ...(d.depots?.length
        ? [
            {
              ...{ id: "depots", label: "Service depots" },
              icon: iconPainter("fuel"),
              children: d.depots.map((dp): TreeItem => ({
                ...{ id: nodeOf("depots", dp.id), label: nameText(dp.name) },
                icon: iconPainter("fuel"),
                detail: `${Math.round(dp.radiusM)} m`,
              })),
            },
          ]
        : []),
    ];
  };
  /** In the world: to the middle of what is selected, or of the map. */
  const visit = () => {
    const d = doc(),
      now = chosen(),
      at =
        d && now?.list === "fields"
          ? fieldOrigin(now.item as Field, d.bodies)
          : (now?.item ?? view.middle());
    if (d && at) host.visit?.({ x: at.x, y: at.y, systemId: d.id });
  };
  const focus = (node: string) => {
    const at = readNode(node),
      d = doc();
    if (!d) return;
    if (world) return visit();
    const item =
      at && (d[at.list] ?? []).find((i: { id: string }) => i.id === at.id);
    if (!item) return view.fit();
    if (at.list === "bodies") {
      const moons = d.bodies.filter((b) => b.parentId === at.id),
        far = Math.max(
          (item as Body).radius * 8,
          ...moons.map((b) => Math.hypot(b.x - item.x, b.y - item.y) * 1.3),
        );
      return view.focus(item, far);
    }
    if (at.list === "gates") return view.focus(item, 2000);
    if (at.list === "depots")
      return view.focus(item, Math.max((item as Depot).radiusM * 4, 2000));
    const b = fieldBounds(item as Field, d.bodies);
    const o =
      at.list === "fields" ? fieldOrigin(item as Field, d.bodies) : item;
    view.focus(
      { x: o.x + (b.minX + b.maxX) / 2, y: o.y + (b.minY + b.maxY) / 2 },
      Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.8,
    );
  };
  const tools = (): ToolbarItem[] => {
    const now = draft();
    const make = (
      kind: NewThing,
      icon: "planet" | "asteroid" | "map-pin" | "star" | "orbit" | "jump-gate",
    ) =>
      ({
        ...{ kind: "toggle", id: `new-${kind}`, label: `New ${NEW[kind]}` },
        icon: iconPainter(icon),
        active: placing === kind,
        change: () => begin(kind),
      }) satisfies ToolbarItem;
    return [
      {
        ...{ id: "open", label: "Maps", text: true, action: chooseMap },
        icon: iconPainter("folder"),
      },
      ...(now
        ? [
            make("planet", "planet"),
            ...(moonOf() ? [make("moon", "orbit")] : []),
            ...(now.document.primaryStarId ? [] : [make("star", "star")]),
            make("fields", "asteroid"),
            make("zones", "map-pin"),
            make("gates", "jump-gate"),
            {
              ...{ id: "rename", label: "Rename the draft" },
              icon: iconPainter("edit"),
              action: () => {
                renaming = now.name;
                naming.open();
              },
            },
          ]
        : open
          ? [
              {
                ...{ id: "draft", label: "Make a draft", text: true },
                icon: iconPainter("add"),
                action: draftOfLive,
              },
            ]
          : []),
      ...(open && host.visit
        ? [
            {
              ...{ kind: "toggle", id: "world", label: "See it in the world" },
              icon: iconPainter("eye"),
              active: world,
              change: () => {
                world = !world;
                if (world) visit();
                host.seen?.();
                ui.invalidate();
              },
            } satisfies ToolbarItem,
          ]
        : []),
      {
        ...{ id: "save", label: "Save the map as a file" },
        icon: iconPainter("download"),
        action: () => {
          if (!open) return;
          const { name, text } = mapFile(open.document);
          void (async () => files.save(name, text))().catch((error) => {
            if (!wasClosed(error)) say("The file was not saved", error);
          });
        },
      },
      ...(now
        ? [
            {
              ...{ id: "drop", label: "Remove the draft", danger: true },
              ...{ icon: iconPainter("trash"), action: drop },
            },
          ]
        : []),
    ];
  };
  const form = (d: Doc) => {
    const knownSystems = list?.designs ?? [];
    const change = draft()
        ? (run: (map: Doc) => void) => void edit(run)
        : undefined,
      close = () => select(undefined);
    const space = (of: (map: Doc) => HasAmbience | undefined) => {
      const on = (run: (a: HasAmbience) => void) => (map: Doc) => {
        const a = of(map);
        if (a) run(a);
      };
      return ambienceGroups(
        of(d) ?? {},
        change && {
          now: (run) => change(on(run)),
          soon: (key, run) => soon(`${selected}-${key}`, on(run)),
        },
        selected === "system",
      );
    };
    if (selected === "system")
      return {
        ...{ title: nameText(d.name), detail: "Star system", close },
        ...{ icon: "galaxy" as const, tools: [] },
        groups: [...systemGroups(d, change), ...space((map) => map)],
      };
    const now = chosen();
    if (!now) return undefined;
    const { list: itemList, item } = now,
      drawn =
        (itemList === "fields" || itemList === "zones") &&
        ((item as Zone).shape === "polygon" ||
          (item as Field).shape === "belt"),
      isBlob = itemList === "fields" && (item as Field).shape === "blob";
    const brushConfig: FieldBrushConfig | undefined =
      change && isBlob
        ? {
            op: brushOp,
            radiusM: brushRadiusM,
            weight: brushWeight,
            active: painting,
            setOp: (op) => {
              brushOp = op;
              if (op === "density" && brushWeight < 0.2) brushWeight = 1.5;
              if (op !== "density" && brushWeight > 1) brushWeight = 0.8;
              painting = true;
              ui.invalidate();
            },
            setRadiusM: (r) => {
              brushRadiusM = r;
              ui.invalidate();
            },
            setWeight: (w) => {
              brushWeight = w;
              ui.invalidate();
            },
            setActive: (on) => {
              painting = on;
              placing = undefined;
              ui.invalidate();
            },
          }
        : undefined;
    const tools: ToolbarItem[] = [
      {
        ...{ id: "focus", label: "Show", text: true },
        ...{ icon: iconPainter("target-lock"), action: () => focus(selected!) },
      },
      ...(itemList === "bodies" &&
      live?.document.bodies.some((b) => b.id === item.id)
        ? [
            {
              ...{ id: "world", label: "Fly there" },
              icon: iconPainter("globe"),
              action: () => {
                const { x, y } = live!.document.bodies.find(
                  (b) => b.id === item.id,
                )!;
                host.show({ id: item.id, at: { systemId: d.id, x, y } });
              },
            },
          ]
        : []),
      ...(brushConfig
        ? [
            {
              kind: "toggle" as const,
              id: "brush-add",
              label: "Add brush",
              icon: iconPainter("add"),
              active: painting && brushOp === "add",
              change: (on: boolean) => {
                brushOp = "add";
                if (brushWeight > 1) brushWeight = 0.8;
                painting = on;
                placing = undefined;
                ui.invalidate();
              },
            },
            {
              kind: "toggle" as const,
              id: "brush-erase",
              label: "Erase brush",
              icon: iconPainter("remove"),
              active: painting && brushOp === "erase",
              change: (on: boolean) => {
                brushOp = "erase";
                if (brushWeight > 1) brushWeight = 0.8;
                painting = on;
                placing = undefined;
                ui.invalidate();
              },
            },
            {
              kind: "toggle" as const,
              id: "brush-density",
              label: "Density brush",
              icon: iconPainter("edit"),
              active: painting && brushOp === "density",
              change: (on: boolean) => {
                brushOp = "density";
                if (brushWeight <= 1) brushWeight = 1.5;
                painting = on;
                placing = undefined;
                ui.invalidate();
              },
            },
          ]
        : []),
      ...(change && (itemList === "fields" || itemList === "zones")
        ? [
            {
              id: "copy-area",
              label: "Place a copy",
              text: true,
              icon: iconPainter("copy"),
              action: () => {
                painting = false;
                strokeBuf = undefined;
                placing =
                  itemList === "fields"
                    ? { list: itemList, source: structuredClone(item as Field) }
                    : { list: itemList, source: structuredClone(item as Zone) };
                ui.invalidate();
              },
            },
          ]
        : []),
      ...(change && drawn
        ? [
            {
              ...{ id: "more", label: "Add a point" },
              icon: iconPainter("add"),
              action: () => void morePoints(itemList as "zones", item.id),
            },
            {
              ...{ id: "fewer", label: "Take the chosen point away" },
              ...{ icon: iconPainter("remove"), disabled: point === undefined },
              action: () => fewerPoints(itemList as "zones", item.id),
            },
          ]
        : []),
      ...(change
        ? [
            {
              ...{ id: "remove", label: "Remove", danger: true },
              ...{ icon: iconPainter("trash"), action: remove },
            },
          ]
        : []),
    ];
    return {
      ...{ title: nameText(item.name), tools, close },
      detail:
        itemList === "bodies"
          ? ({ star: "Star", moon: "Moon" }[(item as Body).kind] ?? "Planet")
          : itemList === "fields"
            ? "Asteroid field"
            : itemList === "zones"
              ? "Zone"
              : itemList === "gates"
                ? "Jump gate"
                : "Service depot",
      icon:
        itemList === "bodies"
          ? ("planet" as const)
          : itemList === "fields"
            ? ("asteroid" as const)
            : itemList === "zones"
              ? ("map-pin" as const)
              : itemList === "gates"
                ? ("jump-gate" as const)
                : ("fuel" as const),
      groups:
        itemList === "bodies"
          ? bodyGroups(d, item as Body, change)
          : itemList === "gates"
            ? gateGroups(d, item as Gate, change, knownSystems)
            : itemList === "depots"
              ? depotGroups(d, item as Depot, change)
              : [
                  ...areaGroups(
                    d,
                    itemList,
                    item as Zone,
                    change,
                    point,
                    brushConfig,
                  ),
                  ...space((map) =>
                    map[itemList]?.find(({ id }) => id === item.id),
                  ),
                ],
    };
  };
  const step = (what: "undo" | "redo") => {
    const now = draft();
    if (!now) return undefined;
    const last =
      what === "undo"
        ? now.steps.filter((s) => !s.undone).at(-1)
        : now.steps.find((s) => s.undone);
    return (
      last && {
        label: last.words,
        run: () => {
          settle();
          // The words of the next step come with the answer.
          if (!waiting) void send(now.id, { do: what }, "It was not done");
        },
      }
    );
  };
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return {
    any: () => host.may(),
    inWorld: () => world,
    /** The space of the map on the table, while it is looked at in the world. */
    region: (systemId: string) => {
      const d = doc();
      if (!world || d?.id !== systemId) return undefined;
      if (shown.of !== d) shown = { of: d, region: spaceRegion(d) };
      return shown.region;
    },
    open() {
      if (!host.may()) return;
      if (open) void show(open.id);
      else void start();
    },
    rest() {
      settle();
      world = false;
      placing = undefined;
      painting = false;
      strokeBuf = undefined;
    },
    /** Something changed in the world, or the connection is another one. */
    refresh() {
      if (!open || waiting) return;
      const { id, document } = open;
      // Systems come into the world and leave it, also this one.
      void readList()
        .catch(() => {})
        .then(() => {
          if (closed || open?.id !== id) return;
          const gone =
            isLive() && !list?.designs.some((d) => d.id === document.id);
          void (gone ? start() : show(id));
        });
    },
    close() {
      settle();
      closed = true;
    },
    steps: () => ({ undo: step("undo"), redo: step("redo") }),
    /** True: there was something to let go of. */
    stop() {
      if (painting) {
        painting = false;
        strokeBuf = undefined;
        preview = undefined;
      } else if (placing) placing = undefined;
      else if (point !== undefined) point = undefined;
      else if (world) {
        world = false;
        host.seen?.();
      } else if (selected) select(undefined);
      else return false;
      ui.invalidate();
      return true;
    },
    key(e: KeyboardEvent) {
      if (
        (e.code === "Delete" || e.code === "Backspace") &&
        draft() &&
        chosen()
      )
        remove();
      else if (e.code === "KeyF") focus(selected ?? "");
      else return false;
      return true;
    },
    commands: (): PaletteCommand[] => {
      const d = doc();
      return d
        ? [
            ...d.bodies.map((b) => ["bodies", b] as const),
            ...d.fields.map((f) => ["fields", f] as const),
            ...(d.zones ?? []).map((z) => ["zones", z] as const),
            ...(d.gates ?? []).map((g) => ["gates", g] as const),
            ...(d.depots ?? []).map((dp) => ["depots", dp] as const),
          ].map(([list, item]) => ({
            ...{ id: nodeOf(list, item.id), label: nameText(item.name) },
            ...{ group: "On this map" },
            icon: iconPainter(
              list === "bodies"
                ? "planet"
                : list === "fields"
                  ? "asteroid"
                  : list === "zones"
                    ? "map-pin"
                    : list === "gates"
                      ? "jump-gate"
                      : "fuel",
            ),
            run: () => {
              select(nodeOf(list, item.id));
              focus(nodeOf(list, item.id));
            },
          }))
        : [];
    },
    badge: (): Pick<DeveloperBarProps, "world" | "access"> =>
      draft()
        ? {
            world: { label: "DRAFT", tone: "warning" },
            access: "Nobody else sees it",
          }
        : {
            world: { label: "LIVE MAP", tone: "danger" },
            access: "Read-only · draft to edit",
          },
    status: (): StatusItem[] => {
      const now = draft(),
        n = lines().length;
      if (!now) return [];
      return [
        waiting
          ? { id: "draft", label: "Draft", value: "saving" }
          : { id: "draft", label: "Draft", value: "saved", tone: "success" },
        {
          ...{ id: "differs", label: "Against the live map" },
          value: !live
            ? "not in the world yet"
            : n
              ? count(n, "difference")
              : "the same",
        },
      ];
    },
    draw(r: Rect) {
      if (world && shown.of !== doc()) host.seen?.();
      const d = doc(),
        now = draft(),
        kept = open?.document;
      if (kept && tree.of !== kept)
        tree = {
          ...{ of: kept, nodes: nodes(kept) },
          total:
            kept.bodies.length +
            kept.fields.length +
            (kept.zones?.length ?? 0) +
            (kept.gates?.length ?? 0) +
            (kept.depots?.length ?? 0),
        };
      const area = chosen(),
        n = lines().length;
      const selectedFieldId =
        area?.list === "fields" ? area.item.id : undefined;
      if (d && (dotCache.of !== d || dotCache.selected !== selectedFieldId)) {
        dotCache = {
          of: d,
          selected: selectedFieldId,
          dots: previewDotsOf(d, selectedFieldId),
        };
      }
      const paintActive = Boolean(
        now &&
        painting &&
        area?.list === "fields" &&
        area.item.shape === "blob",
      );
      if (d && !fitted) {
        fitted = true;
        view.fit();
      }
      const areaOrigin =
        d && area && area.list === "fields"
          ? fieldOrigin(area.item as Field, d.bodies)
          : area && area.list === "zones"
            ? area.item
            : undefined;
      view.draw(r, {
        world,
        outliner: {
          ...{ title: "On this map", icon: "galaxy", select },
          ...{ nodes: tree.nodes, total: tree.total, selected },
          goTo: (node) => {
            select(node);
            focus(node);
          },
        },
        tools: tools(),
        title: nameText(
          // Once a new system has a name, that says more than the name of its draft.
          (now?.name.startsWith(UNNAMED_SYSTEM) ? d?.name : now?.name) ??
            d?.name ??
            "Star systems",
        ),
        detail: !open
          ? ""
          : !now
            ? "The live map"
            : !live
              ? "Not in the world yet"
              : n
                ? `${count(n, "difference")} from the live map`
                : "Like the live map",
        live:
          now && host.live
            ? {
                ...{ label: "Go live…", run: () => void goLive() },
                blocked: !live
                  ? now.document.name === UNNAMED_SYSTEM
                    ? "Give the star system a name first"
                    : undefined
                  : n
                    ? undefined
                    : "",
              }
            : undefined,
        map: d && {
          edge: { ...systemCenter(d), radius: d.radius },
          bodies: d.bodies.map((b) => ({
            ...b,
            ...{ id: nodeOf("bodies", b.id), name: nameText(b.name) },
            parentId: b.parentId && nodeOf("bodies", b.parentId),
          })),
          areas: (["fields", "zones"] as const).flatMap((list) =>
            (d[list] ?? []).map((a) => {
              const holes = holesOf(a, d.bodies);
              return {
                ...{ id: nodeOf(list, a.id), name: nameText(a.name) },
                color: a.color ?? (list === "fields" ? "#d4a660" : "#6ca6cb"),
                outline: outlineOf(a, d.bodies),
                ...(holes.length ? { holes } : {}),
              };
            }),
          ),
          previewDots: dotCache.dots,
          points: [
            ...(d.gates ?? []).map((g) => ({
              ...{ id: nodeOf("gates", g.id), name: nameText(g.name) },
              ...{ x: g.x, y: g.y, heading: g.heading },
              ...{ icon: "jump-gate" as const, color: "#4fd1c5" },
            })),
            ...(d.depots ?? []).map((dp) => ({
              ...{ id: nodeOf("depots", dp.id), name: nameText(dp.name) },
              ...{ x: dp.x, y: dp.y, radiusM: dp.radiusM },
              ...{ icon: "fuel" as const, color: "#d4a660" },
            })),
          ],
          things,
        },
        status: trouble
          ? {
              ...{ kind: "error", title: "The maps cannot be read" },
              detail: trouble,
            }
          : { kind: "loading", label: "Reading the map" },
        ...{ selected, select },
        move: now
          ? (node, to, done) => during(done, (map) => moveTo(map, node, to))
          : undefined,
        handles:
          now &&
          d &&
          area &&
          areaOrigin &&
          (area.list === "fields" || area.list === "zones")
            ? [
                {
                  ...{ id: "middle", x: areaOrigin.x, y: areaOrigin.y },
                  ...{ label: "Move it", low: true },
                },
                ...handles(d, area.item as Field | Zone),
              ]
            : undefined,
        reshape: (handle, to, done) =>
          handle === "middle"
            ? during(done, (map) => moveTo(map, selected!, to))
            : reshape(handle, to, done),
        pickHandle: (handle) => {
          if (handle.startsWith("bend-")) return;
          const corner = /^point-(\d+)$/.exec(handle);
          point = corner ? Number(corner[1]) : undefined;
          ui.invalidate();
        },
        placing: placing && {
          label:
            typeof placing === "string"
              ? `Click where the new ${NEW[placing]} goes. Esc stops`
              : `Click to place a copy of ${nameText(placing.source.name)}. Esc stops`,
          put,
        },
        paint: paintActive
          ? {
              op: brushOp,
              label: `Paint (${brushOp === "add" ? "Add" : brushOp === "erase" ? "Erase" : "Density"} · ${(brushRadiusM / 1000).toFixed(2)} km). Drag on the map. Esc stops`,
              radiusM: brushRadiusM,
              stroke: paintStroke,
            }
          : undefined,
        form: d && form(d),
      });
      if (renaming !== undefined)
        naming.draw({
          title: "What is this draft called?",
          ...{ value: renaming, max: 40, acceptLabel: "Rename" },
          change: (value) => {
            renaming = value;
            ui.invalidate();
          },
          accept: () => {
            const name = renaming?.trim();
            if (now && name && name !== now.name)
              void send(
                now.id,
                { do: "rename", name },
                "The name was not saved",
              );
          },
          closed: () => {},
        });
      toasts.draw(r);
    },
  };
}
export type SystemsRoom = ReturnType<typeof createSystemsRoom>;
