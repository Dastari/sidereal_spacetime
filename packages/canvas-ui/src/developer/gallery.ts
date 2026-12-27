/** Developer mode on a small made-up world. Nothing here reaches the game. */
import type { PropertyGroup } from "../kit/data/property-grid";
import type { TreeItem } from "../kit/data/tree";
import { drawSpecimens, type KitPage } from "../kit/gallery-page";
import { iconPainter } from "../kit/display/icon";
import { DEVELOPER_BAR, drawDeveloperBar } from "./bar";
import { createDeveloperInspector } from "./inspector";
import {
  createDeveloperHistory,
  createDeveloperNameDialog,
  createDeveloperReview,
  createDeveloperWordsDialog,
  drawDeveloperGhost,
  drawDeveloperPlacing,
} from "./change";
import { drawButton } from "../kit/display/button";
import { drawPlate } from "../kit/display/hud";
import {
  createDeveloperDefinitions,
  type DefinitionLine,
  type DeveloperDefinitionsProps,
} from "./definitions";
import { drawDeveloperMarkers } from "./markers";
import { createDeveloperModels, type ModelSide } from "./models";
import { createDeveloperMusic } from "./music";
import { createDeveloperOutliner } from "./outliner";
import { createDeveloperPeople } from "./people";
import { drawScreenEffectsPanel } from "./screen-effects";
import type { ScreenEffectName } from "@sidereal/content/screen-effects";
import { createDeveloperStories } from "./stories";
import { createSceneTimeline } from "./scene-timeline";
import {
  createDeveloperStationPlanView,
  type StationPlanPick,
} from "./station-plan-view";
import { createDeveloperSystem } from "./system";
import { createDeveloperVessels } from "./vessels";
import { drawDraftWalk } from "./walk";
import { createTalkWindow } from "../talk";
import { npcProfile } from "@sidereal/content/npcs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { MapPoint } from "../kit/data/map-view";

const SHIPS = ["Wren 12", "Heron 01", "Pack Mule 07"];
const NODES: readonly TreeItem[] = [
  {
    id: "stations",
    label: "Stations",
    icon: iconPainter("station"),
    badge: { label: "1" },
    children: [{ id: "keystone", label: "Keystone", detail: "Station" }],
  },
  {
    id: "ships",
    label: "Ships",
    icon: iconPainter("freighter"),
    badge: { label: String(SHIPS.length) },
    children: SHIPS.map((label) => ({ id: label, label, detail: "Ship" })),
  },
];
const VALUES: readonly PropertyGroup[] = [
  {
    id: "place",
    title: "Place",
    fields: [
      { id: "x", label: "X", kind: "fact", value: "412 300 m" },
      { id: "y", label: "Y", kind: "fact", value: "-88 140 m" },
      { id: "heading", label: "Heading", kind: "fact", value: "12.4°" },
    ],
  },
  {
    id: "power",
    title: "Power",
    fields: [
      { id: "load", label: "Load", kind: "level", value: 0.64, text: "6.4 MW" },
    ],
  },
];
const nothing = () => {};
const PLAN = {
  lines: [
    "Wren 12 goes away, with everything in it. Undo brings it back",
    "Its berth is free again",
  ],
  warnings: ["3 things in its storage go away too"],
};

const parts: KitPage = {
  id: "parts",
  title: "Developer mode",
  create(ui) {
    let selected: string | undefined = "Wren 12",
      did = "Move Wren 12";
    const outliner = createDeveloperOutliner(ui, "sample-world", {
      expanded: ["stations", "ships"],
    });
    const inspector = createDeveloperInspector(ui, "sample-inspector");
    const select = (id?: string) => {
      selected = id;
      ui.invalidate();
    };
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Bar",
            height: DEVELOPER_BAR,
            wide: true,
            draw: (r) =>
              drawDeveloperBar(ui, r, {
                workspaces: [
                  { id: "world", label: "World", icon: iconPainter("globe") },
                ],
                workspace: "world",
                openWorkspace: nothing,
                world: { label: "SAMPLE WORLD", tone: "warning" },
                access: "You can look and change",
                search: nothing,
                history: {
                  undo: did
                    ? {
                        label: did,
                        run: () => {
                          did = "";
                          ui.invalidate();
                        },
                      }
                    : undefined,
                },
                leave: nothing,
              }),
          },
          {
            label: "World list",
            height: 380,
            draw: (r) =>
              outliner.draw(r, {
                nodes: NODES,
                total: 1 + SHIPS.length,
                selected,
                select,
                goTo: select,
              }),
          },
          {
            label: "Inspector",
            height: 380,
            draw: (r) => {
              if (!selected) return;
              inspector.draw(r, {
                subject: {
                  id: selected,
                  name: selected,
                  kind: selected === "keystone" ? "Station" : "Ship",
                  icon: selected === "keystone" ? "station" : "freighter",
                },
                tools: [
                  {
                    id: "go",
                    label: "Go to",
                    icon: iconPainter("target-lock"),
                    text: true,
                    action: nothing,
                  },
                ],
                pages: [
                  { id: "main", label: "Main", groups: VALUES },
                  {
                    id: "log",
                    label: "Records",
                    status: { kind: "loading", label: "Reading the values" },
                  },
                ],
                close: () => select(undefined),
              });
            },
          },
          {
            label: "Names over the world",
            height: 200,
            draw: (r) =>
              drawDeveloperMarkers(
                ui,
                SHIPS.map((label, i) => ({
                  id: label,
                  label,
                  x: r.x + r.w * (0.2 + i * 0.3),
                  y: r.y + 100 + (i % 2) * 40,
                  size: 22,
                  state:
                    label === selected
                      ? ("selected" as const)
                      : i === 2
                        ? ("hovered" as const)
                        : undefined,
                })),
              ),
          },
        ],
        360,
      );
  },
};
const definitions: KitPage = {
  id: "definitions",
  title: "Definitions",
  create(ui) {
    const view = createDeveloperDefinitions(ui, "sample-definitions");
    let section = "drafts";
    let selected: string | undefined = "1",
      look = "card",
      damage = 58;
    const lines = ["Compact pistol", "Survey rifle", "Shotgun"].map(
      (name, i): DefinitionLine => ({
        ...{ id: String(i), name },
        state:
          i === 1
            ? { label: "Draft", tone: "warning" }
            : { label: "Published", tone: "success" },
        values: { damage: 15 + i * 20, range: 60 },
        ...(i === 1 && { before: { damage: 30, range: 60 } }),
      }),
    );
    return ({ area }) => {
      const h = Math.max(640, area.h);
      view.draw({ ...area, h }, {
        tabs: [
          { id: "weapon", label: "Weapons", count: 3 },
          { id: "item", label: "Items", count: 212 },
        ],
        tab: "weapon",
        openTab: nothing,
        title: "Weapons",
        icon: "rifle",
        detail: "1 draft",
        columns: [
          { id: "damage", title: "Damage", number: true },
          { id: "range", title: "Range", unit: "m", number: true },
        ],
        sections: {
          items: [
            { id: "drafts", label: "Drafts" },
            { id: "all", label: "All weapons" },
          ],
          value: section,
          change: (next) => {
            section = next;
            ui.invalidate();
          },
          searchRows: () => lines,
        },
        lines: section === "drafts" ? lines.slice(1, 2) : lines,
        selected,
        select: (next) => {
          selected = next;
          ui.invalidate();
        },
        add: { label: "Make a new one", run: nothing },
        form: selected && {
          title: lines[Number(selected)]!.name,
          detail: "Draft from revision 1",
          icon: "rifle",
          close: () => {
            selected = undefined;
            ui.invalidate();
          },
          tools: [],
          looks: {
            value: look,
            options: [
              { value: "model", label: "Model" },
              { value: "card", label: "Card" },
            ],
            change: (next) => {
              look = next;
              ui.invalidate();
            },
            draw: (r) => drawPlate(ui, r),
          },
          groups: [
            {
              id: "values",
              title: "Values",
              fields: [
                {
                  ...{ id: "damage", label: "Damage", kind: "number" },
                  value: damage,
                  onChange: (next) => {
                    damage = next;
                    ui.invalidate();
                  },
                  onReset: () => {
                    damage = 55;
                    ui.invalidate();
                  },
                },
              ],
            },
          ],
          problems: damage > 100 ? ["Damage: at most 100"] : [],
          changes: [
            {
              ...{ id: "damage", label: "Damage" },
              ...{ before: "55", after: String(damage) },
              delta: String(damage - 55),
            },
          ],
          discard: nothing,
          publish: { label: "Publish revision 2", run: nothing },
        },
      } as DeveloperDefinitionsProps);
      return h;
    };
  },
};
const changes: KitPage = {
  id: "changes",
  title: "Changing the world",
  create(ui) {
    const review = createDeveloperReview(ui, "sample-review"),
      name = createDeveloperNameDialog(ui, "sample-name"),
      history = createDeveloperHistory(ui, "sample-history");
    let blocked: boolean | "unplaced" = false,
      samplePlacements: Record<string, string> = {},
      called = "Wren 12",
      heading = 0.4;
    const events = [
      "Wren 12 moves 120 m",
      "A new ship, Heron 01, appears here",
      "Heron draft was published",
    ].map((text, i) => ({
      ...{ id: String(i), text, detail: "Sample", time: `${i + 2} min` },
      ...(i === 2 ? { openIt: nothing } : { takeBack: nothing }),
    }));
    const buttons = [
      {
        label: "Look at a change",
        run: () => {
          blocked = false;
          review.open();
        },
      },
      {
        label: "One that cannot be done",
        run: () => {
          blocked = true;
          review.open();
        },
      },
      {
        label: "Unplaced items & fittings",
        run: () => {
          blocked = "unplaced";
          review.open();
        },
      },
      { label: "Give a name", run: name.open },
      { label: "What was changed", run: history.open },
    ];
    return ({ area }) => {
      const used = drawSpecimens(
        ui,
        area,
        [
          {
            label: "Dialogs",
            height: buttons.length * 44,
            draw: (r) =>
              buttons.forEach(({ label, run }, i) =>
                drawButton(
                  ui,
                  `sample-open-${i}`,
                  label,
                  { x: r.x, y: r.y + i * 44, w: Math.min(260, r.w), h: 36 },
                  run,
                ),
              ),
          },
          {
            label: "Placing something",
            height: 260,
            wide: true,
            draw: (r) => {
              const at = { x: r.x + r.w / 2, y: r.y + 160 },
                turned = (x: number, y: number) => ({
                  x: at.x + x * Math.cos(heading) + y * Math.sin(heading),
                  y: at.y - x * Math.sin(heading) + y * Math.cos(heading),
                });
              drawDeveloperGhost(ui, {
                at,
                front: turned(60, 0),
                from: { x: r.x + 40, y: r.y + 220 },
                label: "120 m",
                outlines: [
                  [
                    ...[turned(60, 0), turned(20, 24), turned(-50, 24)],
                    ...[turned(-50, -24), turned(20, -24)],
                  ],
                ],
              });
              drawDeveloperPlacing(ui, "sample-placing", r, {
                title: "Moving Wren 12",
                hint: "Click where it goes. Alt places it without the grid.",
                turn: (steps) => {
                  heading += (steps * Math.PI) / 12;
                  ui.invalidate();
                },
                stop: nothing,
              });
            },
          },
        ],
        360,
      );
      review.draw({
        title:
          blocked === "unplaced"
            ? "Rebuild Wren 12 to rev 2?"
            : "Remove Wren 12?",
        plan:
          blocked === "unplaced"
            ? {
                lines: [],
                warnings: [],
                blocked:
                  "2 entries have no place in the new design. Choose a place for each before applying",
                unplaced: [
                  {
                    key: "item:sample-medkit",
                    kind: "item",
                    label: "Medkit ×2 (in Aft Locker)",
                    reason: "Aft Locker is removed in the new design",
                    options: [
                      {
                        value: "move-to-storage",
                        label: "Move to ship storage",
                      },
                      { value: "remove", label: "Remove (Undo restores)" },
                    ],
                  },
                  {
                    key: "fitting:sample-thruster",
                    kind: "fitting",
                    label: "rcs-pod (mount-port-2)",
                    reason: "mount removed in the new design",
                    options: [
                      {
                        value: "remove",
                        label: "Uninstall fitting (Undo restores)",
                      },
                    ],
                  },
                ],
              }
            : blocked
              ? {
                  lines: [],
                  warnings: [],
                  blocked: "Somebody is aboard Wren 12",
                }
              : PLAN,
        placements: samplePlacements,
        onPickPlacement: (k, v) => {
          samplePlacements = { ...samplePlacements, [k]: v };
          ui.invalidate();
        },
        acceptLabel:
          blocked === "unplaced" ? "Apply design" : "Remove the ship",
        removes: blocked !== "unplaced",
        accept: review.close,
        again: () => {
          blocked = false;
          ui.invalidate();
        },
        closed: nothing,
      });
      name.draw({
        title: "What is it called?",
        value: called,
        max: 40,
        acceptLabel: "Save the name",
        change: (next) => {
          called = next;
          ui.invalidate();
        },
        accept: nothing,
        closed: nothing,
      });
      history.draw({ events, closed: nothing });
      return used;
    };
  },
};
const WORLDS = [
  ["sun", "Bosona", "star", "yellow-main-sequence-r013", 0, 0, 72, ""],
  ["a", "Leste", "planet", "volcanic-r023", 3.9e6, -3.6e6, 26, "sun"],
  ["b", "Cers", "planet", "ocean-r007", -9e6, 5e6, 30, "sun"],
  ["c", "Cers I", "planet", "ice-moon-1-r002", -8.7e6, 5.1e6, 7, "b"],
  ["d", "Bise", "planet", "ice-r026", 6e6, 13e6, 38, "sun"],
] as const;
const system: KitPage = {
  id: "system",
  title: "Star system",
  create(ui) {
    const view = createDeveloperSystem(ui, "sample-system"),
      places = new Map<string, { x: number; y: number }>(
        WORLDS.map(([id, , , , x, y]) => [id, { x, y }]),
      );
    let selected: string | undefined = "b",
      placing = false;
    const again =
      <A extends unknown[]>(run: (...a: A) => void) =>
      (...a: A) => {
        run(...a);
        ui.invalidate();
      };
    const select = again((id: string | undefined) => void (selected = id));
    const nodes: readonly TreeItem[] = [
      {
        id: "bodies",
        label: "Star and planets",
        icon: iconPainter("planet"),
        children: WORLDS.map(([id, label]) => ({ id, label })),
      },
      {
        id: "fields",
        label: "Asteroid fields",
        icon: iconPainter("asteroid"),
        children: [{ id: "belt", label: "Cers ice rocks" }],
      },
      {
        id: "gates",
        label: "Jump gates",
        icon: iconPainter("jump-gate"),
        children: [{ id: "gate-acubens", label: "Acubens gate" }],
      },
      {
        id: "depots",
        label: "Service depots",
        icon: iconPainter("fuel"),
        children: [{ id: "depot-berth", label: "Berth depot" }],
      },
    ];
    return ({ area }) => {
      const h = Math.max(620, area.h),
        world = WORLDS.find(([id]) => id === selected);
      view.draw(
        { ...area, h },
        {
          outliner: {
            ...{
              title: "Bosona",
              icon: "galaxy" as const,
              nodes,
              total: 6,
              selected,
            },
            ...{ select, goTo: (id) => view.focus(places.get(id)!, 1e6) },
          },
          title: "Bosona, second try",
          detail: "Draft · 3 steps",
          tools: [
            {
              ...{
                id: "planet",
                label: "New planet",
                icon: iconPainter("planet"),
              },
              action: again(() => void (placing = true)),
            },
            {
              ...{ id: "field", label: "New asteroid field" },
              icon: iconPainter("asteroid"),
              action: nothing,
            },
            {
              ...{ id: "gate", label: "New jump gate" },
              icon: iconPainter("jump-gate"),
              action: nothing,
            },
            {
              ...{ id: "depot", label: "New service depot" },
              icon: iconPainter("fuel"),
              action: nothing,
            },
          ],
          live: { label: "Go live", run: nothing },
          map: {
            edge: { x: 0, y: 0, radius: 2e7 },
            bodies: WORLDS.map(
              ([id, name, kind, appearance, , , radius, parentId]) => ({
                ...{ id, name, kind, appearance, radius, parentId },
                ...places.get(id)!,
              }),
            ),
            areas: [
              {
                ...{ id: "belt", name: "Cers ice rocks", color: "#d4a660" },
                outline: [
                  { x: -1.3e7, y: 1e6 },
                  { x: -7e6, y: -1e6 },
                  { x: -8e6, y: -6e6 },
                  { x: -1.4e7, y: -4e6 },
                ],
              },
            ],
            points: [
              {
                ...{ id: "gate-acubens", name: "Acubens gate" },
                ...{ icon: "jump-gate" as const, color: "#4fd1c5" },
                ...{ x: -6e6, y: 8e6, heading: 0.7 },
              },
              {
                ...{ id: "depot-berth", name: "Berth depot" },
                ...{ icon: "fuel" as const, color: "#d4a660" },
                ...{ x: 9e6, y: -5e6, radiusM: 1.5e6 },
              },
            ],
            things: [],
          },
          selected,
          select,
          move: again((id, to) => void places.set(id, to)),
          placing: placing
            ? {
                label: "Click where the new planet goes",
                put: again(() => void (placing = false)),
              }
            : undefined,
          form: world && {
            ...{ title: world[1], detail: "Planet", icon: "planet" as const },
            close: () => select(undefined),
            tools: [
              {
                ...{
                  id: "remove",
                  label: "Remove",
                  icon: iconPainter("trash"),
                },
                ...{ danger: true, action: nothing },
              },
            ],
            groups: [
              {
                id: "place",
                title: "Place",
                fields: [
                  {
                    ...{ id: "x", label: "X", kind: "number", unit: "m" },
                    value: Math.round(places.get(world[0])!.x),
                    onChange: nothing,
                  },
                ],
              },
            ],
          },
        },
      );
      return h;
    };
  },
};

const modelsPage: KitPage = {
  id: "models",
  title: "Models",
  create(ui) {
    const view = createDeveloperModels(ui, "sample-models");
    let side: ModelSide | undefined = "quarter",
      turned = 0.5,
      size = 1,
      floor = true;
    return ({ area }) => {
      const h = Math.max(520, area.h);
      view.draw(
        { ...area, h },
        {
          outliner: {
            ...{ title: "Models", icon: "container", total: 2 },
            nodes: [
              {
                ...{ id: "interiors", label: "Interiors" },
                icon: iconPainter("seat"),
                badge: { label: "2" },
                children: [
                  { id: "model:crate", label: "FREIGHT CRATE" },
                  { id: "model:door", label: "BAY DOOR" },
                ],
              },
            ],
            selected: "model:crate",
            ...{ select: () => {}, goTo: () => {} },
          },
          model: {
            ...{ title: "FREIGHT CRATE", detail: "Dry freight", side },
            // The game puts the picture of the real model here.
            draw: (r) => {
              const c = ui.ctx,
                w = Math.min(r.w, r.h) * 0.3 * size;
              c.save();
              c.translate(r.x + r.w / 2, r.y + r.h / 2);
              c.transform(1, 0.25 * Math.sin(turned), 0, 1, 0, 0);
              c.fillStyle = "#d98b3a";
              c.fillRect(-w, -w * 0.7, w * 2, w * 1.4);
              c.restore();
            },
            turn: (dx) => {
              turned += dx;
              side = undefined;
              ui.invalidate();
            },
            zoom: (factor) => {
              size = Math.min(2, Math.max(0.3, size / factor));
              ui.invalidate();
            },
            lookFrom: (next) => {
              side = next;
              ui.invalidate();
            },
            groups: [
              {
                ...{ id: "size", title: "Size" },
                fields: [
                  { id: "along", label: "Along", kind: "fact", value: "2 m" },
                  { id: "across", label: "Across", kind: "fact", value: "1 m" },
                  { id: "high", label: "Height", kind: "fact", value: "95 cm" },
                ],
              },
              {
                ...{ id: "look", title: "Look" },
                fields: [
                  {
                    ...{ id: "floor", label: "Squares of 1 m" },
                    ...{ kind: "toggle", value: floor },
                    onChange: (on: boolean) => {
                      floor = on;
                      ui.invalidate();
                    },
                  },
                ],
              },
            ],
          },
        },
      );
      return h;
    };
  },
};

const musicPage: KitPage = {
  id: "music",
  title: "Music",
  create(ui) {
    const view = createDeveloperMusic(ui, "sample-music");
    let playing = true;
    return ({ area }) => {
      const h = Math.max(520, area.h);
      view.draw(
        { ...area, h },
        {
          outliner: {
            title: "Music",
            icon: "music",
            nodes: [
              {
                id: "tag:space",
                label: "Space",
                icon: iconPainter("music"),
                badge: { label: "2" },
                children: [
                  {
                    id: "track:bosona-drift",
                    label: "BOSONA DRIFT",
                    detail: "3:12",
                    icon: iconPainter(playing ? "volume" : "music"),
                    ...(playing
                      ? {
                          badge: { label: "Playing", tone: "warning" as const },
                        }
                      : {}),
                  },
                  {
                    id: "track:deep-veil",
                    label: "DEEP VEIL",
                    detail: "2:44",
                    icon: iconPainter("music"),
                  },
                ],
              },
              {
                id: "tag:station",
                label: "Station",
                icon: iconPainter("music"),
                badge: { label: "1" },
                children: [
                  {
                    id: "track:keystone-hum",
                    label: "KEYSTONE HUM",
                    detail: "3:30",
                    icon: iconPainter("music"),
                  },
                ],
              },
            ],
            total: 3,
            selected: "track:bosona-drift",
            select: nothing,
            goTo: nothing,
          },
          playing: playing
            ? {
                id: "bosona-drift",
                title: "BOSONA DRIFT",
                tag: "Space",
                elapsedSeconds: 47,
                totalSeconds: 192,
              }
            : undefined,
          selected: {
            id: "bosona-drift",
            title: "BOSONA DRIFT",
            tag: "Space",
            seconds: 192,
            playing,
            groups: [
              {
                id: "piece",
                title: "Piece",
                fields: [
                  {
                    id: "title",
                    label: "Title",
                    kind: "fact",
                    value: "Bosona Drift",
                  },
                  { id: "tag", label: "Tag", kind: "fact", value: "Space" },
                  {
                    id: "length",
                    label: "Length",
                    kind: "fact",
                    value: "3:12",
                  },
                ],
              },
            ],
          },
          onPlay: () => {
            playing = true;
            ui.invalidate();
          },
          onStop: () => {
            playing = false;
            ui.invalidate();
          },
        },
      );
      return h;
    };
  },
};

const peoplePage: KitPage = {
  id: "people",
  title: "People",
  create(ui) {
    const view = createDeveloperPeople(ui, "sample-people");
    let selected: string | undefined = "post:arrivals-gate",
      stopAt = 1;
    const select = (id: string | undefined) => {
      selected = id;
      ui.invalidate();
    };
    return ({ area }) => {
      const h = Math.max(620, area.h);
      view.draw(
        { ...area, h },
        {
          outliner: {
            title: "People",
            icon: "users",
            nodes: [
              {
                id: "shops",
                label: "Shops and counters",
                icon: iconPainter("store"),
                children: [
                  {
                    id: "shop:armoury",
                    label: "Armoury",
                    icon: iconPainter("store"),
                  },
                  {
                    id: "shop:medbay",
                    label: "Medical",
                    icon: iconPainter("store"),
                  },
                ],
              },
              {
                id: "guards",
                label: "Guards and dock",
                icon: iconPainter("shield"),
                children: [
                  {
                    id: "post:arrivals-gate",
                    label: "Gate guard",
                    detail: "Guard / Watch",
                    icon: iconPainter("user"),
                  },
                  {
                    id: "post:arrivals-baggage",
                    label: "Baggage guard",
                    detail: "Guard / Watch",
                    icon: iconPainter("user"),
                  },
                ],
              },
              {
                id: "visitors",
                label: "Visitors",
                icon: iconPainter("users"),
                children: [
                  {
                    id: "post:visitor-arrivals",
                    label: "Visitor",
                    detail: "Seated",
                    icon: iconPainter("user"),
                  },
                ],
              },
            ],
            total: 5,
            selected,
            select,
            goTo: select,
          },
          add: { label: "New person", run: nothing },
          title: "Keystone, draft 1",
          detail: "Deck 2 · 1 difference",
          tools: [
            {
              id: "open",
              label: "Drafts",
              text: true,
              icon: iconPainter("folder"),
              action: nothing,
            },
            {
              id: "add",
              label: "Place on floor",
              icon: iconPainter("add"),
              action: nothing,
            },
          ],
          floor: {
            bounds: [0, 0, 80, 60],
            rooms: [
              {
                id: "arrivals",
                name: "Arrivals hall",
                color: "#4fd1c5",
                outline: [
                  { x: 4, y: 4 },
                  { x: 44, y: 4 },
                  { x: 44, y: 34 },
                  { x: 4, y: 34 },
                ],
              },
              {
                id: "market",
                name: "Market row",
                color: "#a987e0",
                outline: [
                  { x: 44, y: 4 },
                  { x: 76, y: 4 },
                  { x: 76, y: 34 },
                  { x: 44, y: 34 },
                ],
              },
              {
                id: "medical",
                name: "Medical",
                color: "#7fd07a",
                outline: [
                  { x: 4, y: 34 },
                  { x: 36, y: 34 },
                  { x: 36, y: 56 },
                  { x: 4, y: 56 },
                ],
              },
            ],
            people: [
              {
                id: "post:arrivals-gate",
                name: "Gate guard",
                icon: "user",
                color: "#4fd1c5",
                x: 18,
                y: 18,
                facing: -1.8,
                senses: { seesM: 14, halfAngle: 1, hearsM: 9 },
              },
              {
                id: "post:arrivals-baggage",
                name: "Baggage guard",
                icon: "user",
                color: "#4fd1c5",
                x: 26,
                y: 18,
                facing: 1.8,
                draggable: true,
              },
              {
                id: "shop:medbay",
                name: "Medical",
                icon: "store",
                color: "#7fd07a",
                x: 20,
                y: 44,
                facing: 0,
              },
            ],
            links: [
              { id: "mate-1", from: { x: 18, y: 18 }, to: { x: 26, y: 18 } },
            ],
            round:
              selected === "post:arrivals-gate"
                ? {
                    ways: [
                      [
                        { x: 18, y: 18 },
                        { x: 30, y: 27 },
                        { x: 52, y: 27 },
                      ],
                      [
                        { x: 52, y: 27 },
                        { x: 66, y: 10 },
                      ],
                      [
                        { x: 66, y: 10 },
                        { x: 40, y: 9 },
                        { x: 18, y: 18 },
                      ],
                    ],
                    stops: [
                      { x: 18, y: 18, label: "1" },
                      { x: 52, y: 27, label: "2" },
                      { x: 66, y: 10, label: "3" },
                    ],
                    at: stopAt,
                    choose: (i) => {
                      stopAt = i;
                      ui.invalidate();
                    },
                  }
                : undefined,
          },
          selected,
          select,
          form: selected
            ? {
                title: "GATE GUARD",
                detail: "Guard / Watch · Draft",
                icon: "user",
                close: () => select(undefined),
                tools: [
                  {
                    id: "focus",
                    label: "Show",
                    text: true,
                    icon: iconPainter("target-lock"),
                    action: nothing,
                  },
                ],
                groups: [
                  {
                    id: "who",
                    title: "Who",
                    fields: [
                      {
                        id: "role",
                        label: "Role",
                        kind: "text",
                        value: "Gate guard",
                        onChange: nothing,
                      },
                      {
                        id: "trade",
                        label: "Work",
                        kind: "fact",
                        value: "Guard / Watch",
                      },
                      {
                        id: "manner",
                        label: "Manner",
                        kind: "fact",
                        value: "Cheerful",
                      },
                    ],
                  },
                ],
              }
            : undefined,
        },
      );
      return h;
    };
  },
};
const storiesPage: KitPage = {
  id: "stories",
  title: "Stories",
  create(ui) {
    const view = createDeveloperStories(ui, "sample-stories");
    let selected: string | undefined = "node:again";
    let talking = false;
    let preset = "regular";
    const qm = npcProfile("keystone.orion-quartermaster");
    const talk = createTalkWindow(
      () =>
        talking
          ? {
              key: `sample:${preset}`,
              name: qm?.name ?? "Quartermaster",
              role: qm?.role ?? "Quartermaster",
              mood: "friendly",
              parts: [
                preset === "first"
                  ? "We have not talked before. I keep the stores of Orion Crest here. Fly for us, Visitor, and I open the good locker."
                  : "Regular! Good to see you. Work, or shopping?",
              ],
              choices: [
                {
                  n: 1,
                  kind: "shop",
                  text: "Show me the board and the stores.",
                },
                {
                  n: 2,
                  kind: "ask",
                  text: "What about that good locker?",
                  locked:
                    preset === "crest"
                      ? undefined
                      : "Earn 100 Orion Crest Chits first",
                },
                {
                  n: 3,
                  kind: "ask",
                  text: "What should I see on this station?",
                },
                { n: 4, kind: "leave", text: "I have to go." },
              ],
              history: [],
              pending: false,
              connected: true,
            }
          : undefined,
      {
        choose: () => {
          talking = false;
          ui.invalidate();
        },
        leave: () => {
          talking = false;
          ui.invalidate();
        },
      },
      {
        portrait: () => ({
          status: "empty",
          fallback: (qm?.name ?? "Q").slice(0, 1),
        }),
      },
    );
    const places = new Map<string, { x: number; y: number }>([
      ["entry:0", { x: 0, y: 170 }],
      ["node:hello", { x: -180, y: 65 }],
      ["node:again", { x: 75, y: 65 }],
      ["choice:again:locker", { x: -135, y: -45 }],
      ["choice:again:shop", { x: 85, y: -45 }],
      ["choice:again:bye", { x: 300, y: -45 }],
      ["node:locker", { x: -135, y: -150 }],
      ["end", { x: 190, y: -150 }],
    ]);
    const at = (id: string) => places.get(id)!;
    return ({ area }) => {
      const h = Math.max(660, area.h - 20);
      const reserveBottom = talking
        ? talk.rect
          ? Math.max(0, area.y + h - (talk.rect.y - 38) + 10)
          : 312
        : 0;
      view.draw(
        { x: area.x, y: area.y, w: area.w, h },
        {
          reserveBottom,
          outliner: {
            title: "Stories",
            icon: "chat",
            nodes: [
              {
                id: "conversations",
                label: "Conversations",
                badge: { label: "2" },
                children: [
                  {
                    id: "dialogue:quartermaster-keystone",
                    label: "Quartermaster of Orion Crest",
                    badge: { label: "Draft", tone: "warning" },
                  },
                  {
                    id: "dialogue:general-keystone",
                    label: "General goods on Keystone",
                  },
                ],
              },
              {
                id: "quests",
                label: "Quests",
                badge: { label: "2" },
                children: [
                  {
                    id: "quest:find-your-feet",
                    label: "Find your feet",
                    detail: "3 steps",
                  },
                  {
                    id: "quest:quest-system-check",
                    label: "Quest system check",
                    detail: "4 steps",
                  },
                ],
              },
              {
                id: "reactions",
                label: "Reactions",
                badge: { label: "1" },
                children: [
                  {
                    id: "behaviour:raised-weapon",
                    label: "Raised weapon in a public room",
                  },
                ],
              },
            ],
            total: 5,
            selected: "dialogue:quartermaster-keystone",
            select: nothing,
            goTo: nothing,
            add: { label: "New", run: nothing },
          },
          tools: [
            {
              id: "line",
              label: "Line",
              icon: iconPainter("add"),
              text: true,
              action: nothing,
            },
            {
              id: "choice",
              label: "Choice",
              icon: iconPainter("add"),
              text: true,
              action: nothing,
            },
            {
              id: "opening",
              label: "Opening",
              icon: iconPainter("add"),
              text: true,
              action: nothing,
            },
            {
              kind: "toggle",
              id: "talk",
              label: "Talk to them now",
              icon: iconPainter("chat"),
              text: true,
              active: talking,
              change: (on) => {
                talking = on;
                ui.invalidate();
              },
            },
          ],
          tryout: talking
            ? {
                title: "Player",
                chips: [
                  {
                    id: "first",
                    label: "First visit",
                    selected: preset === "first",
                    press: () => {
                      preset = "first";
                      ui.invalidate();
                    },
                  },
                  {
                    id: "regular",
                    label: "Regular",
                    selected: preset === "regular",
                    press: () => {
                      preset = "regular";
                      ui.invalidate();
                    },
                  },
                  {
                    id: "crest",
                    label: "Orion Crest 100+",
                    selected: preset === "crest",
                    press: () => {
                      preset = "crest";
                      ui.invalidate();
                    },
                  },
                ],
                actions: [],
                close: () => {
                  talking = false;
                  ui.invalidate();
                },
              }
            : undefined,
          graph: {
            key: "sample-quartermaster",
            nodes: [
              {
                id: "entry:0",
                kind: "opening",
                title: "Opening · met",
                subtitle: "If remembered: met",
                icon: "flag",
                ...at("entry:0"),
              },
              {
                id: "node:hello",
                kind: "line",
                title: "hello",
                subtitle: "“We have not talked before...”",
                icon: "chat",
                draggable: true,
                ...at("node:hello"),
              },
              {
                id: "node:again",
                kind: "line",
                title: "again",
                subtitle: "“{player}! Good to see you. Work, or shopping?”",
                icon: "chat",
                badge: { label: "Draft", tone: "warning" },
                draggable: true,
                ...at("node:again"),
              },
              {
                id: "choice:again:locker",
                kind: "choice",
                title: "“What about that good locker?”",
                subtitle: "Choice · standing ≥ 100",
                icon: "lock",
                ...at("choice:again:locker"),
              },
              {
                id: "choice:again:shop",
                kind: "choice",
                title: "“Show me the board and stores.”",
                subtitle: "Choice · opens shop",
                icon: "store",
                ...at("choice:again:shop"),
              },
              {
                id: "choice:again:bye",
                kind: "choice",
                title: "“I have to go.”",
                subtitle: "Choice · ends talk",
                icon: "sign-out",
                ...at("choice:again:bye"),
              },
              {
                id: "node:locker",
                kind: "line",
                title: "locker",
                subtitle: "“You have earned a look...”",
                icon: "chat",
                draggable: true,
                ...at("node:locker"),
              },
              {
                id: "end",
                kind: "end",
                title: "Goodbye",
                subtitle: "Ends the talk",
                icon: "sign-out",
                ...at("end"),
              },
            ],
            edges: [
              { id: "e-h", from: "entry:0", to: "node:hello", label: "no" },
              {
                id: "e-a",
                from: "entry:0",
                to: "node:again",
                label: "yes",
                tone: "primary",
              },
              { id: "e-c1", from: "node:again", to: "choice:again:locker" },
              { id: "e-c2", from: "node:again", to: "choice:again:shop" },
              { id: "e-c3", from: "node:again", to: "choice:again:bye" },
              {
                id: "e-l",
                from: "choice:again:locker",
                to: "node:locker",
                tone: "warning",
              },
              {
                id: "e-s",
                from: "choice:again:shop",
                to: "end",
                tone: "success",
              },
              { id: "e-b", from: "choice:again:bye", to: "end" },
            ],
          },
          selected,
          select: (next) => {
            selected = next;
            ui.invalidate();
          },
          move: (nodeId, to) => {
            places.set(nodeId, to);
            ui.invalidate();
          },
          traces: [
            {
              id: "t1",
              time: "08:41",
              badge: "Started",
              tone: "success",
              text: "Opening again matched: Note met is 1, 4 min old.",
            },
            {
              id: "t2",
              time: "08:44",
              badge: "Held back",
              tone: "warning",
              text: "Answer locker locked: Earned 40 with federation, needs 100.",
            },
          ],
          form: {
            title: "again",
            detail: "Line",
            icon: "chat",
            tools: [],
            groups: [
              {
                id: "say",
                title: "They say",
                fields: [
                  {
                    id: "text",
                    label: "Text",
                    kind: "text",
                    value: "{player}! Good to see you. Work, or shopping?",
                    onChange: nothing,
                  },
                  {
                    id: "mood",
                    label: "Face",
                    kind: "choice",
                    value: "friendly",
                    options: [
                      { value: "neutral", label: "Neutral" },
                      { value: "friendly", label: "Friendly" },
                    ],
                    onChange: nothing,
                  },
                ],
              },
              {
                id: "then",
                title: "Then",
                fields: [
                  {
                    id: "a0",
                    label: "Action 1",
                    kind: "fact",
                    value: "Remember met",
                  },
                ],
              },
            ],
            problems: [],
            linksTitle: "Used by & links",
            links: [
              {
                id: "q-patrol",
                label: "Patrol around the station",
                detail: "Offered & finished here",
                badge: "Quest",
                tone: "primary",
                icon: "task-list",
                press: nothing,
              },
              {
                id: "q-locker",
                label: "A locker without medkits",
                detail: "Offered & finished here",
                badge: "Quest",
                tone: "primary",
                icon: "task-list",
                press: nothing,
              },
            ],
            changes: [
              {
                id: "nodes.again.mood",
                label: "Line again: Face",
                before: "Neutral",
                after: "Friendly",
              },
            ],
            discard: nothing,
            publish: { label: "Publish revision 1…", run: nothing },
          },
        },
      );
      if (talking) talk.draw(ui);
      return h;
    };
  },
};
/** A room of a station with its furniture, and a new room at the pointer. */
const stationPage: KitPage = {
  id: "station-plan",
  title: "Station plan",
  create(ui) {
    const view = createDeveloperStationPlanView(ui, "sample-station"),
      room = KEYSTONE_PLAN.rooms.find((r) => r.id === "wharf")!,
      around = ([x, y]: MapPoint, w: number, d: number): MapPoint[] => [
        [x - w / 2, y - d / 2],
        [x + w / 2, y - d / 2],
        [x + w / 2, y + d / 2],
        [x - w / 2, y + d / 2],
      ];
    let at: MapPoint = [
        (room.rect[0] + room.rect[2]) / 2,
        (room.rect[1] + room.rect[3]) / 2,
      ],
      selected: StationPlanPick | undefined = { kind: "room", id: room.id },
      placing = false;
    view.show(room.id);
    return ({ area }) => {
      const h = Math.max(area.h, 420);
      drawButton(
        ui,
        "sample-station-place",
        placing ? "Stop placing" : "Place a room",
        { x: area.x, y: area.y, w: 150, h: 34 },
        () => {
          placing = !placing;
          ui.invalidate();
        },
        { icon: "add" },
      );
      view.draw(
        { x: area.x, y: area.y + 44, w: area.w, h: h - 44 },
        {
          plan: KEYSTONE_PLAN,
          selected,
          editable: true,
          onSelect(pick) {
            selected = pick;
            ui.invalidate();
          },
          furniture: {
            room: room.id,
            pieces: [
              { index: 0, label: "Desk", at, corners: around(at, 2, 0.9) },
            ],
            selected: selected?.kind === "piece" ? selected.piece : undefined,
            check: (_, to) => ({
              at: to,
              corners: around(to, 2, 0.9),
              reason:
                to[0] > room.rect[0] + 1 && to[0] < room.rect[2] - 1
                  ? undefined
                  : "The desk stands in a wall",
            }),
            move(_, to) {
              at = to;
              ui.invalidate();
            },
          },
          placing: placing
            ? {
                label: "Press where the new room goes",
                shape: (to) => ({
                  points: around(to, 6, 6),
                  text: "6 × 6 m",
                }),
                place() {
                  placing = false;
                  ui.invalidate();
                },
                cancel() {
                  placing = false;
                  ui.invalidate();
                },
              }
            : undefined,
        },
      );
      return h;
    };
  },
};
const vesselsPage: KitPage = {
  id: "vessels",
  title: "Vessels",
  create(ui) {
    const room = createDeveloperVessels(ui, "sample-vessels");
    let selected: string | undefined = "draft:wren-mk2";
    const select = (next: string) => {
      selected = next;
      ui.invalidate();
    };
    return ({ area }) => {
      const h = Math.max(area.h, 760);
      drawDeveloperBar(
        ui,
        { x: area.x, y: area.y, w: area.w, h: DEVELOPER_BAR },
        {
          workspaces: [
            { id: "world", label: "World", icon: iconPainter("globe") },
            { id: "vessels", label: "Vessels", icon: iconPainter("ship") },
            {
              id: "definitions",
              label: "Definitions",
              icon: iconPainter("book"),
            },
            {
              id: "systems",
              label: "Star systems",
              icon: iconPainter("galaxy"),
            },
          ],
          workspace: "vessels",
          openWorkspace: nothing,
          world: { label: "SHIP DRAFTS", tone: "warning" },
          access:
            "Publishing writes a design revision · live ships stay untouched",
          history: {
            undo: { label: "Moved Chair", run: nothing },
            redo: undefined,
          },
          search: nothing,
          leave: nothing,
        },
      );
      room.draw(
        {
          x: area.x + 12,
          y: area.y + DEVELOPER_BAR + 10,
          w: area.w - 24,
          h: h - DEVELOPER_BAR - 22,
        },
        {
          outliner: {
            title: "Vessels",
            icon: "ship",
            nodes: [
              {
                id: "group-drafts",
                label: "Drafts",
                icon: iconPainter("edit"),
                badge: { label: "2" },
                children: [
                  {
                    id: "draft:wren-mk2",
                    label: "Wren Courier Mk II",
                    detail: "3 steps · rev 4",
                    badge: { label: "Draft", tone: "warning" },
                  },
                  {
                    id: "draft:heron-cargo",
                    label: "Heron Extended Bay",
                    detail: "1 step · rev 2",
                    badge: { label: "Draft", tone: "warning" },
                  },
                ],
              },
              {
                id: "group-published",
                label: "Published revisions",
                icon: iconPainter("check"),
                badge: { label: "1" },
                children: [
                  {
                    id: "design:bp:wren-rev1",
                    label: "Wren (rev 1)",
                    detail: "Published rev 1 · courier · size S",
                    badge: { label: "Rev 1", tone: "success" },
                  },
                ],
              },
              {
                id: "group-authored",
                label: "Ship designs",
                icon: iconPainter("ship"),
                badge: { label: "3" },
                children: [
                  {
                    id: "design:fed.s.wren-plan",
                    label: "Wren",
                    detail: "courier · size S",
                  },
                  {
                    id: "design:fed.m.heron-plan",
                    label: "Heron",
                    detail: "freighter · size M",
                  },
                  {
                    id: "design:fed.s.kite-plan",
                    label: "Kite",
                    detail: "scout · size S",
                    badge: { label: "Plan" },
                  },
                ],
              },
            ],
            total: 6,
            selected,
            select,
            goTo: select,
            add: { label: "New draft", run: nothing },
          },
          stage: {
            title: "WREN COURIER MK II",
            detail: "Draft · from Wren (rev 1) · 3 steps · rev 4",
            badge: { label: "Draft · 3 changes vs published", tone: "warning" },
            tools: [
              {
                id: "rename",
                label: "Rename",
                text: true,
                icon: iconPainter("edit"),
                action: nothing,
              },
              {
                id: "steps",
                label: "Steps",
                text: true,
                icon: iconPainter("clock"),
                action: nothing,
              },
              {
                id: "export",
                label: "Export JSON",
                text: true,
                icon: iconPainter("download"),
                action: nothing,
              },
              {
                id: "import",
                label: "Import JSON",
                text: true,
                icon: iconPainter("upload"),
                action: nothing,
              },
            ],
            launch: {
              label: "Open on 3D bench",
              detail:
                "Place, move, swap, or remove modules and cabin pieces on the shared 3D ship bench.",
              run: nothing,
            },
            stats: [
              {
                id: "power",
                label: "Power",
                value: "4.4 / 6.0 MW",
                delta: "+0.6 MW",
                tone: "success",
              },
              { id: "thrust", label: "Thrust", value: "180 kN" },
              { id: "mass", label: "Mass", value: "44.2 t", delta: "+1.4 t" },
              {
                id: "cargo",
                label: "Cargo",
                value: "36 m³",
                delta: "+12 m³",
                tone: "success",
              },
              { id: "crew", label: "Crew seats", value: "2" },
              { id: "pieces", label: "Pieces", value: "15", delta: "+1" },
            ],
            checks: [
              {
                id: "warn-1",
                severity: "warning",
                text: "Power reserve drops to 26% under full boost",
              },
            ],
            note: "Publishing creates an immutable design revision. No ship in the world changes here.",
          },
          inspector: {
            title: "WREN COURIER MK II",
            detail: "Draft · rev 4",
            groups: [
              {
                id: "design",
                title: "Design",
                fields: [
                  {
                    id: "base",
                    label: "Base design",
                    kind: "fact",
                    value: "Wren (rev 1)",
                  },
                  { id: "role", label: "Role", kind: "fact", value: "Courier" },
                  { id: "size", label: "Size class", kind: "fact", value: "S" },
                  {
                    id: "edited",
                    label: "Updated by",
                    kind: "fact",
                    value: "Admin",
                  },
                ],
              },
            ],
            changes: [
              {
                id: "add-rack",
                group: "Interior",
                label: "Added Cargo rack",
                after: "Cargo rack",
              },
              {
                id: "move-chair",
                group: "Interior",
                label: "Moved Chair",
                before: "(4.0, 0.4)",
                after: "(5.4, 0.4)",
              },
              {
                id: "swap-drive",
                group: "Hull",
                label: "Replaced Thruster",
                before: "Small ion drive",
                after: "Tuned ion drive",
              },
            ],
            primary: { label: "Publish rev 2…", run: nothing },
            secondary: { label: "Remove draft", danger: true, run: nothing },
          },
        },
      );
      return h;
    };
  },
};

const sceneTimelinePage: KitPage = {
  id: "scene-timeline",
  title: "Scene timeline",
  create(ui) {
    const timeline = createSceneTimeline(ui, "sample-scene-timeline");
    let playheadMs = 3_400;
    let selectedCueId: string | undefined = "line-1";
    let selectedActor = "host";
    const cues = [
      {
        id: "cam-open",
        kind: "camera" as const,
        atMs: 0,
        durationMs: 2_000,
        label: "Atrium entry",
      },
      {
        id: "fade-in",
        kind: "fade" as const,
        atMs: 0,
        durationMs: 600,
        label: "Fade clear",
      },
      {
        id: "walk-1",
        kind: "move" as const,
        atMs: 800,
        durationMs: 2_200,
        label: "Player walks in",
      },
      {
        id: "look-1",
        kind: "turn" as const,
        atMs: 2_600,
        durationMs: 0,
        label: "Host looks at player",
      },
      {
        id: "line-1",
        kind: "say" as const,
        atMs: 3_000,
        durationMs: 4_500,
        label: "Welcome line",
      },
      {
        id: "music-1",
        kind: "music" as const,
        atMs: 0,
        durationMs: 0,
        label: "27-story-v01",
      },
    ];
    return ({ area }) => {
      const h = Math.max(520, area.h - 20);
      timeline.draw(
        { x: area.x, y: area.y, w: area.w, h },
        {
          key: "sample-scene",
          durationMs: 12_000,
          playheadMs,
          playing: false,
          reducedMotion: false,
          fadeAlpha: 0,
          camera: { x: 0, y: 1.2, distance: 9, yaw: 0 },
          actors: [
            {
              id: "host",
              label: npcProfile("keystone.general")?.name ?? "Shopkeeper",
              isPlayer: false,
              x: 0,
              y: 0,
              facing: 0,
              moving: false,
              speaking: true,
              selected: selectedActor === "host",
            },
            {
              id: "visitor",
              label: "Player",
              isPlayer: true,
              x: 0,
              y: 2.1,
              facing: Math.PI,
              moving: false,
              speaking: false,
              selected: selectedActor === "visitor",
            },
          ],
          speech: {
            speaker: npcProfile("keystone.general")?.name ?? "Shopkeeper",
            text: "Start at the Atrium and follow the signs on the walls.",
            bubble: false,
          },
          cues,
          selectedCueId,
          selectCue: (id) => {
            selectedCueId = id;
            ui.invalidate();
          },
          selectActor: (id) => {
            selectedActor = id;
            ui.invalidate();
          },
          scrub: (ms) => {
            playheadMs = ms;
            ui.invalidate();
          },
        },
      );
      return h;
    };
  },
};

const walkPage: KitPage = {
  id: "draft-walk",
  title: "Walk through a draft",
  create:
    (ui) =>
    ({ area: r }) => {
      const h = 200;
      drawDraftWalk(
        ui,
        { ...r, h },
        {
          ...{ name: "WREN", detail: "Draft · rev 4", where: "Main deck" },
          leave: nothing,
        },
      );
      drawDraftWalk(
        ui,
        { ...r, y: r.y + h + 24, w: Math.min(390, r.w), h },
        {
          ...{ name: "KEYSTONE", detail: "Draft · rev 12" },
          ...{ where: "Atrium, deck 2", wait: "Building the draft…" },
          leave: nothing,
        },
      );
      return h * 2 + 24;
    },
};

const screenEffectsPage: KitPage = {
  id: "screen-effects",
  title: "Screen effects",
  create(ui) {
    let values: Partial<Record<ScreenEffectName, number>> = {
        "low-air": 0.6,
        interference: 0.35,
      },
      calm = false;
    const props = {
      change: (name: ScreenEffectName, strength: number) => {
        values = { ...values, [name]: strength };
        ui.invalidate();
      },
      setCalm: (on: boolean) => {
        calm = on;
        ui.invalidate();
      },
      clear: () => {
        values = {};
        ui.invalidate();
      },
    };
    return ({ area: r }) => {
      const panel = drawScreenEffectsPanel(
        ui,
        "sample-effects",
        { ...r, h: 0 },
        { ...props, values, calm },
      );
      return panel.h;
    };
  },
};

const wordsPage: KitPage = {
  id: "words",
  title: "What a design says",
  create(ui) {
    const dialog = createDeveloperWordsDialog(ui, "sample-words");
    const said = {
      role: "Light hauler",
      faction: "Independent",
      description:
        "A small ship for one or two people, with a cargo grid behind the cockpit.",
    };
    const change = (key: keyof typeof said) => (value: string) => {
      said[key] = value;
      ui.invalidate();
    };
    return ({ area: r }) => {
      drawButton(
        ui,
        "sample-words-open",
        "Role and text",
        { ...r, w: 180, h: 40 },
        dialog.open,
      );
      dialog.draw({
        title: "What the design says",
        acceptLabel: "Keep it",
        accept: nothing,
        closed: nothing,
        fields: [
          {
            ...{ id: "role", label: "Role", value: said.role, max: 40 },
            change: change("role"),
          },
          {
            ...{ id: "faction", label: "Maker", value: said.faction, max: 40 },
            change: change("faction"),
          },
          {
            ...{ id: "description", label: "Description", long: true },
            ...{ value: said.description, max: 400 },
            change: change("description"),
          },
        ],
      });
      return 60;
    };
  },
};

export const pages: readonly KitPage[] = [
  parts,
  changes,
  definitions,
  system,
  peoplePage,
  modelsPage,
  musicPage,
  storiesPage,
  sceneTimelinePage,
  vesselsPage,
  stationPage,
  walkPage,
  wordsPage,
  screenEffectsPage,
];
