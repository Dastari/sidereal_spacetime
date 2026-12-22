import { drawSpecimens, type KitPage } from "../gallery-page";
import { createAccordion } from "./accordion";
import { drawDetailTile, drawFactList } from "./facts";
import { crew, levelTone } from "./fixtures";
import { colors, drawLevel } from "./paint";
import type { Selection } from "./selection";
import { createSortableList, moveItem } from "./sortable-list";
import { createTree, moveTreeNodes, type TreeItem } from "./tree";

const shipTree: readonly TreeItem[] = [
  {
    id: "power",
    label: "Power",
    icon: "bolt",
    badge: { label: "86%", tone: "success" },
    children: [
      {
        id: "reactor-1",
        label: "Reactor 1",
        detail: "12.4 MW",
        children: [
          { id: "rods", label: "Fuel rods", detail: "18 of 24" },
          { id: "coolant", label: "Coolant loop", detail: "312 K" },
        ],
      },
      {
        id: "reactor-2",
        label: "Reactor 2",
        detail: "0 MW",
        badge: { label: "Offline", tone: "danger" },
      },
      { id: "battery", label: "Battery bank", detail: "64 of 80 MWh" },
    ],
  },
  {
    id: "defence",
    label: "Defence",
    icon: "shield",
    children: [
      { id: "shield-fore", label: "Fore shield", detail: "256 of 320 MJ" },
      { id: "shield-aft", label: "Aft shield", detail: "310 of 320 MJ" },
      {
        id: "turret",
        label: "Turret pair",
        icon: "guns",
        badge: { label: "Low ammo", tone: "warning" },
      },
    ],
  },
  { id: "sensors", label: "Sensors", icon: "scan", hasChildren: true },
  { id: "drones", label: "Drone bay", icon: "ship", hasChildren: true },
  { id: "vault", label: "Sealed vault", icon: "cargo", disabled: true },
];

export const treePage: KitPage = {
  id: "tree",
  title: "Tree and sorting",
  create: (ui) => {
    let nodes = shipTree;
    let expanded: ReadonlySet<string> = new Set([
      "power",
      "reactor-1",
      "defence",
    ]);
    let selected: Selection = new Set(["coolant"]),
      checked: Selection = new Set(["battery", "turret"]),
      checkOpen: ReadonlySet<string> = new Set(["power", "defence"]);
    const tree = createTree(ui, "ship-tree", { label: "Ship systems" });
    const picks = createTree(ui, "ship-picks", { label: "Systems to inspect" });
    const order = createSortableList<string>(ui, "power-order", {
      label: "Power priority",
    });
    let priority = [
      "Life support",
      "Reactor control",
      "Fore shield",
      "Thrusters",
      "Turret pair",
      "Fabricator",
      "Hangar lights",
    ];
    const children: Record<string, readonly TreeItem[]> = {
      sensors: [
        { id: "radar", label: "Long range array", detail: "40 km" },
        { id: "lidar", label: "Docking lidar", detail: "Idle" },
      ],
    };
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Rename, reorder and load on open",
            height: 470,
            draw: (r) =>
              tree.draw(r, {
                nodes,
                expanded,
                onExpanded: (next) => {
                  expanded = next;
                },
                mode: "range",
                selected,
                onSelect: (next) => {
                  selected = next;
                },
                onLoad: (node) =>
                  new Promise((done, fail) =>
                    setTimeout(() => {
                      const loaded = children[node.id];
                      if (!loaded) return fail(new Error("No answer"));
                      nodes = nodes.map((n) =>
                        n.id === node.id ? { ...n, children: loaded } : n,
                      );
                      done(undefined);
                    }, 700),
                  ),
                onRename: (node, label) => {
                  const set = (list: readonly TreeItem[]): TreeItem[] =>
                    list.map((n) =>
                      n.id === node.id
                        ? { ...n, label }
                        : n.children
                          ? { ...n, children: set(n.children) }
                          : n,
                    );
                  nodes = set(nodes);
                },
                onMove: (move) => {
                  nodes = moveTreeNodes(nodes, move);
                },
                canMove: (move) =>
                  move.target !== "vault" || "The vault is sealed",
                actions: (node) => [
                  {
                    id: "rename",
                    glyph: "edit",
                    label: "Rename",
                    run: () => {
                      tree.rename(node.id);
                    },
                  },
                ],
              }),
          },
          {
            label: "Check boxes",
            height: 470,
            draw: (r) =>
              picks.draw(r, {
                nodes: shipTree,
                expanded: checkOpen,
                onExpanded: (next) => {
                  checkOpen = next;
                },
                mode: "multi",
                selected: checked,
                onSelect: (next) => {
                  checked = next;
                },
              }),
          },
          {
            label: "Power priority: drag, or Space and arrows",
            height: 470,
            draw: (r) =>
              order.draw(r, {
                items: priority,
                keyOf: (name) => name,
                numbered: true,
                isLocked: (name) => name === "Life support",
                onMove: (from, to) => {
                  if (to > 0) priority = moveItem(priority, from, to);
                },
                row: (name) => ({
                  title: name,
                  meta: `${(name.length * 0.7).toFixed(1)} MW`,
                }),
              }),
          },
        ],
        300,
      );
  },
};

export const factsPage: KitPage = {
  id: "facts",
  title: "Facts and accordion",
  create: (ui) => {
    let tile = "shield";
    const accordion = createAccordion(ui, "sections", {
      multiple: true,
      open: ["hull"],
    });
    const single = createAccordion(ui, "log-sections", { open: ["medical"] });
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Tiles",
            height: 88,
            wide: true,
            draw: (r) => {
              const tiles = [
                {
                  id: "hull",
                  label: "Hull",
                  value: "94",
                  unit: "%",
                  icon: "heart" as const,
                  level: 0.94,
                  delta: { text: "2", value: 1, tone: "success" as const },
                },
                {
                  id: "shield",
                  label: "Shield",
                  value: "256",
                  unit: "MJ",
                  icon: "shield" as const,
                  level: 0.8,
                },
                {
                  id: "oxygen",
                  label: "Oxygen",
                  value: "18",
                  unit: "min",
                  icon: "oxygen" as const,
                  tone: "warning" as const,
                  level: 0.3,
                  delta: { text: "4", value: -1, tone: "danger" as const },
                },
                { id: "drones", label: "Drones", detail: "No reading" },
                { id: "scan", label: "Survey", loading: true },
              ];
              const columns = Math.max(
                1,
                Math.min(tiles.length, Math.floor((r.w + 10) / 150)),
              );
              const w = (r.w - 10 * (columns - 1)) / columns;
              tiles.slice(0, columns).forEach((t, i) =>
                drawDetailTile(
                  ui,
                  `tile-${t.id}`,
                  { x: r.x + i * (w + 10), y: r.y, w, h: 84 },
                  {
                    ...t,
                    selected: tile === t.id,
                    onPress: () => {
                      tile = t.id;
                    },
                  },
                ),
              );
            },
          },
          {
            label: "Fact list",
            height: 240,
            draw: (r) =>
              drawFactList(ui, r, [
                { label: "Class", value: "Wren", icon: "ship" },
                { label: "Hull mass", value: "184 t" },
                { label: "Reactor", value: "Offline", tone: "danger" },
                { label: "Registered port" },
                {
                  label: "Last service",
                  value: "Coolant line replaced and pressure tested by Nova",
                },
              ]),
          },
          {
            label: "Several sections open",
            height: 330,
            draw: (r) =>
              accordion.draw(r, [
                {
                  id: "hull",
                  title: "Hull",
                  icon: "heart",
                  meta: "94%",
                  draw: (box) =>
                    drawFactList(ui, box, [
                      { label: "Armour", value: "42 mm" },
                      { label: "Breaches", value: 0 },
                    ]),
                },
                {
                  id: "power",
                  title: "Power",
                  icon: "bolt",
                  badge: { label: "Low", tone: "warning" },
                  draw: (box) =>
                    drawFactList(ui, box, [
                      { label: "Output", value: "12.4 MW" },
                      { label: "Draw", value: "11.9 MW", tone: "warning" },
                    ]),
                },
                {
                  id: "weapons",
                  title: "Weapons",
                  icon: "guns",
                  disabled: true,
                  meta: "Locked",
                  draw: () => 0,
                },
              ]),
          },
          {
            label: "One section at a time",
            height: 330,
            draw: (r) =>
              single.draw(r, [
                {
                  id: "medical",
                  title: "Medical bay",
                  meta: "2 patients",
                  draw: (box) => {
                    crew.slice(3, 5).forEach((m, i) => {
                      ui.text(m.name, box.x, box.y + i * 34, 15);
                      drawLevel(
                        ui,
                        { x: box.x, y: box.y + 20 + i * 34, w: box.w, h: 4 },
                        m.health,
                        levelTone(m.health),
                      );
                    });
                    return 62;
                  },
                },
                {
                  id: "hangar",
                  title: "Hangar",
                  meta: "Empty",
                  draw: (box) => {
                    ui.text(
                      "Both pads are free.",
                      box.x,
                      box.y,
                      15,
                      colors.textSecondary,
                      box.w,
                    );
                    return 18;
                  },
                },
                {
                  id: "bridge",
                  title: "Bridge",
                  meta: "2 on duty",
                  draw: (box) =>
                    drawFactList(ui, box, [
                      { label: "Pilot", value: "Dastari" },
                      { label: "Navigator", value: "Kestrel Han" },
                    ]),
                },
              ]),
          },
        ],
        300,
      );
  },
};
