/**
 * The Models room of developer mode (#876). It lists the models that ship with the game and shows one
 * on a stand, with its size, its animations and what it is made of. It only looks: models are made in
 * Blender, and what a thing does stands in the definitions.
 */
import {
  createDeveloperModels,
  type DeveloperBarProps,
  type ModelSide,
} from "@sidereal/canvas-ui/developer";
import {
  iconPainter,
  nameText,
  type KitIcon,
  type PaletteCommand,
  type StatusItem,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import type { Finish } from "@sidereal/render/atlas-paint";
import type { AtlasPiece } from "@sidereal/render/atlas-pieces";

type Ui = Parameters<typeof createDeveloperModels>[0];
type Rect = { x: number; y: number; w: number; h: number };
type Line = readonly [
  id: string,
  name: string,
  path: string,
  triangles: number,
  set?: string,
  piece?: string,
];
export type ModelList = Readonly<
  Record<string, Readonly<Record<string, readonly Line[]>>>
>;
export interface GameModel {
  readonly id: string;
  readonly name: string;
  readonly group: string;
  readonly category: string;
  readonly path: string;
  readonly triangles: number;
  readonly piece?: AtlasPiece;
}
type Stage = Pick<
  ReturnType<(typeof import("@sidereal/render/atlas"))["createAtlasStage"]>,
  | ("load" | "resize" | "turn" | "zoom" | "lookFrom" | "showFloor")
  | ("play" | "clips" | "size" | "clear" | "dispose")
>;
export interface ModelsHost {
  readonly may: () => boolean;
  readonly list?: () => Promise<ModelList>;
  readonly stage?: (
    canvas: HTMLCanvasElement,
    drawn: () => void,
  ) => Promise<Stage>;
  readonly read?: (path: string) => Promise<Uint8Array>;
}

const GROUP_ICONS: Readonly<Record<string, KitIcon>> = {
  "Ship systems": "reactor",
  Structure: "layers",
  Interiors: "seat",
  Equipment: "pistol",
  Crew: "user",
  Environment: "asteroid",
};
const STILL = "still";

export function readModels(list: ModelList): GameModel[] {
  return Object.entries(list).flatMap(([group, categories]) =>
    Object.entries(categories).flatMap(([category, lines]) =>
      lines.map(([id, name, path, triangles, set, piece]) => ({
        ...{ id, name, group, category, path, triangles },
        ...(set && piece
          ? { piece: { set: set as AtlasPiece["set"], id: piece } }
          : {}),
      })),
    ),
  );
}
/** Metres as a person says them: small things in centimetres. */
export const metres = (m: number) =>
  m < 1 ? `${Number((m * 100).toFixed(1))} cm` : `${Number(m.toFixed(2))} m`;

/** Clips are called "processing" or "door.open" in their files. */
const said = (clip: string) =>
  clip.charAt(0).toUpperCase() + clip.slice(1).replace(/[._]+/g, " ");

const readFile = async (path: string) => {
  const r = await fetch(encodeURI("/assets/" + path));
  if (!r.ok || !r.body) throw Error("missing");
  const body = path.endsWith(".pack")
    ? new Response(r.body.pipeThrough(new DecompressionStream("gzip")))
    : r;
  return new Uint8Array(await body.arrayBuffer());
};
/** As the model was made: nothing is dyed. */
const OWN_COLOURS: Finish = {
  original: true,
  mapping: {},
  dye: {
    primary: "",
    secondary: "",
    accent: "",
    trim: "",
    metal: "",
    dark: "",
  },
};

export function createModelsRoom(ui: Ui, host: ModelsHost) {
  const view = createDeveloperModels(ui, "developer-models"),
    list =
      host.list ??
      (async () =>
        (await import("@sidereal/content/game-models.json"))
          .default as unknown as ModelList),
    makeStage =
      host.stage ??
      (async (canvas: HTMLCanvasElement, drawn: () => void) =>
        (await import("@sidereal/render/atlas")).createAtlasStage(
          canvas,
          true,
          drawn,
        )),
    read = host.read ?? readFile;
  let models: ReadonlyMap<string, GameModel> = new Map(),
    nodes: readonly TreeItem[] = [],
    selected: string | undefined,
    trouble = "",
    stage: Stage | undefined,
    making: Promise<Stage> | undefined,
    canvas: HTMLCanvasElement | undefined,
    state: "loading" | "ready" | "error" = "loading",
    materials: readonly string[] = [],
    bytes = 0,
    clip = STILL,
    side: ModelSide | undefined = "quarter",
    floor = true,
    asked = 0,
    open = false;

  const load = async () => {
    if (models.size) return;
    try {
      const all = readModels(await list());
      models = new Map(all.map((m) => [m.id, m]));
      const groups = new Map<string, Map<string, GameModel[]>>();
      for (const m of all) {
        const inside = groups.get(m.group) ?? new Map<string, GameModel[]>();
        groups.set(m.group, inside);
        inside.set(m.category, [...(inside.get(m.category) ?? []), m]);
      }
      nodes = [...groups].map(([group, categories]) => ({
        id: "group:" + group,
        label: group,
        icon: iconPainter(GROUP_ICONS[group] ?? "container"),
        badge: {
          label: String([...categories.values()].flat().length),
        },
        children: [...categories].map(([category, rows]) => ({
          id: `category:${group}/${category}`,
          label: category,
          badge: { label: String(rows.length) },
          children: rows.map((m) => ({
            id: "model:" + m.id,
            label: nameText(m.name),
          })),
        })),
      }));
      trouble = "";
    } catch {
      trouble = "The list of models could not be read";
    }
    ui.invalidate();
  };
  const theStage = () =>
    (making ??= (async () => {
      canvas = document.createElement("canvas");
      return (stage = await makeStage(canvas, () => ui.invalidate()));
    })());
  const show = async (id: string) => {
    const model = models.get(id);
    if (!model) return;
    const mine = ++asked;
    selected = id;
    state = "loading";
    clip = STILL;
    side = "quarter";
    ui.invalidate();
    try {
      const [on, data] = await Promise.all([theStage(), read(model.path)]);
      if (mine !== asked || !open) return;
      on.showFloor(floor);
      const said = await on.load(
        data,
        OWN_COLOURS,
        ...([undefined, false, undefined, undefined, false] as const),
        undefined,
        model.piece,
      );
      if (mine !== asked) return;
      materials = [...new Set(said ?? [])];
      bytes = data.length;
      state = "ready";
    } catch (error) {
      console.warn("Model " + model.path, error);
      if (mine === asked) state = "error";
    }
    ui.invalidate();
  };
  const select = (node: string | undefined) => {
    if (node?.startsWith("model:")) void show(node.slice(6));
  };
  const leave = () => {
    open = false;
    asked++;
    // The next visit reads the model again; a scene nobody looks at costs memory.
    stage?.dispose();
    stage = making = canvas = undefined;
  };
  const step = (by: number) => {
    const all = [...models.keys()],
      at = selected ? all.indexOf(selected) : -1,
      next = all[at + by];
    if (next) void show(next);
  };

  const groupsOf = (m: GameModel) => {
    const size = state === "ready" ? stage?.size : undefined,
      clips = state === "ready" ? (stage?.clips ?? []) : [],
      revision = /(?:^|[/-])(r\d{3})(?=\/)/.exec(m.path)?.[1];
    return [
      {
        id: "size",
        title: "Size",
        fields: (
          [
            ["length", "Along", 0],
            ["width", "Across", 1],
            ["height", "Height", 2],
          ] as const
        )
          .map(([id, label, i]) => ({
            ...{ id, label, kind: "fact" as const },
            value: size ? metres(size[i]) : "—",
          }))
          .concat([]),
      },
      {
        id: "look",
        title: "Look",
        fields: [
          {
            ...{
              id: "floor",
              label: "Squares of 1 m",
              kind: "toggle" as const,
            },
            value: floor,
            onChange: (on: boolean) => {
              floor = on;
              stage?.showFloor(on);
              ui.invalidate();
            },
          },
          clips.length
            ? {
                ...{ id: "clip", label: "Animation", kind: "choice" as const },
                value: clip,
                options: [
                  { value: STILL, label: "Standing still" },
                  ...clips.map((name, i) => ({
                    value: String(i),
                    label: said(name) || `Animation ${i + 1}`,
                  })),
                ],
                onChange: (next: string) => {
                  clip = next;
                  stage?.play(next === STILL ? -1 : Number(next));
                  ui.invalidate();
                },
              }
            : {
                ...{ id: "clip", label: "Animation", kind: "fact" as const },
                value: state === "ready" ? "None" : "—",
              },
        ],
      },
      {
        id: "made",
        title: "Made of",
        fields: [
          {
            ...{ id: "triangles", label: "Triangles", kind: "fact" as const },
            value: m.triangles.toLocaleString("en"),
          },
          {
            ...{ id: "materials", label: "Materials", kind: "fact" as const },
            value: state === "ready" ? String(materials.length) : "—",
          },
          {
            ...{ id: "bytes", label: "File size", kind: "fact" as const },
            value:
              state !== "ready"
                ? "—"
                : bytes < 1e6
                  ? `${Math.max(1, Math.round(bytes / 1000))} kB`
                  : `${(bytes / 1e6).toFixed(1)} MB`,
          },
          ...(revision
            ? [
                {
                  ...{ id: "revision", label: "Revision" },
                  ...{ kind: "fact" as const, value: revision },
                },
              ]
            : []),
          {
            ...{ id: "name", label: "File", kind: "fact" as const },
            value: m.path.split("/").at(-1),
          },
        ],
      },
    ];
  };

  return {
    any: () => host.may(),
    open(at?: string) {
      if (!host.may()) return;
      open = true;
      void load().then(() => {
        const next = at ?? selected;
        if (open && next) void show(next);
      });
    },
    rest: leave,
    refresh: () => void load(),
    close: leave,
    steps: () => ({ undo: undefined, redo: undefined }),
    stop() {
      if (!selected) return false;
      asked++;
      selected = undefined;
      ui.invalidate();
      return true;
    },
    key(e: KeyboardEvent) {
      const by = { ArrowDown: 1, ArrowUp: -1 }[e.code];
      if (!by || !selected) return false;
      step(by);
      return true;
    },
    commands: (): PaletteCommand[] =>
      [...models.values()].map((m) => ({
        id: "model:" + m.id,
        label: nameText(m.name),
        detail: `${m.group}, ${m.category}`,
        group: "Models",
        icon: iconPainter(GROUP_ICONS[m.group] ?? "container"),
        run: () => void show(m.id),
      })),
    badge: (): Pick<DeveloperBarProps, "world" | "access"> => ({
      world: { label: "MODELS", tone: "accent" },
      access: "Looking changes nothing",
    }),
    status: (): StatusItem[] => [
      {
        ...{ id: "models", icon: "container", label: "Models" },
        value: String(models.size),
      },
    ],
    draw(r: Rect) {
      const model = selected ? models.get(selected) : undefined,
        // "Parts fabricator · Large · Orion Crest": the thing itself is the title.
        [kind = "", ...rest] = model?.name.split(" · ") ?? [];
      view.draw(r, {
        outliner: {
          ...{ title: "Models", icon: "container", nodes },
          total: models.size,
          selected: selected && "model:" + selected,
          select,
          goTo: select,
          status: trouble
            ? { kind: "error", title: trouble }
            : models.size
              ? undefined
              : { kind: "loading", label: "Reading the models" },
        },
        model: model && {
          title: nameText(kind),
          detail: rest.join(", ") || model.category,
          groups: groupsOf(model),
          status:
            state === "loading"
              ? { kind: "loading", label: "Loading the model" }
              : state === "error"
                ? {
                    kind: "error",
                    title: "This model could not be loaded",
                    detail: "Its file is missing, or it could not be drawn.",
                  }
                : undefined,
          draw: (at) => {
            if (!canvas || !stage) return;
            const sharp = Math.min(2, globalThis.devicePixelRatio || 1);
            stage.resize(at.w * sharp, at.h * sharp);
            ui.ctx.drawImage(canvas, at.x, at.y, at.w, at.h);
          },
          turn: (dx, dy) => {
            side = undefined;
            stage?.turn(dx, dy);
          },
          zoom: (factor) => stage?.zoom(factor),
          side,
          lookFrom: (next) => {
            side = next;
            stage?.lookFrom(next);
            ui.invalidate();
          },
        },
      });
    },
  };
}
export type ModelsRoom = ReturnType<typeof createModelsRoom>;
