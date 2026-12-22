import { uiTheme } from "@sidereal/ui/theme";
import { drawGlassFocusRing } from "../../glass-focus";
import { drawSurface } from "../display/card";
import { drawIcon, type KitIcon } from "../display/icon";
import { drawText } from "../display/text";
import { drawSpecimens, type KitPage } from "../gallery-page";
import {
  createNodeCanvas,
  type GraphLink,
  type GraphNode,
  type GraphPositions,
} from "./node-canvas";

const systems: readonly GraphNode[] = [
  {
    id: "reactor-1",
    title: "Reactor 1",
    icon: "bolt",
    detail: "12.4 MW",
    badge: { label: "Running", tone: "success" },
    tone: "success",
    ports: [
      { id: "power", label: "Power", detail: "12.4 MW" },
      { id: "heat", label: "Heat", detail: "3.1 MW", tone: "warning" },
    ],
  },
  {
    id: "reactor-2",
    title: "Reactor 2",
    icon: "bolt",
    detail: "Coolant pump failed",
    badge: { label: "Off", tone: "danger" },
    tone: "danger",
    ports: [{ id: "power", label: "Power", detail: "0 MW" }],
  },
  {
    id: "bus",
    title: "Main bus",
    icon: "grid",
    detail: "Load 96%",
    level: 0.96,
    tone: "warning",
  },
  {
    id: "radiator",
    title: "Radiators",
    icon: "flame",
    detail: "2 of 2 open",
  },
  {
    id: "shield",
    title: "Shields",
    icon: "shield",
    detail: "256 of 320 MJ",
    level: 0.8,
  },
  {
    id: "drive",
    title: "Main drive",
    icon: "ship",
    detail: "Ready",
  },
  {
    id: "life",
    title: "Life support",
    icon: "oxygen",
    detail: "Crew of 8",
  },
  {
    id: "factory",
    title: "Fabricator",
    icon: "gear",
    detail: "No power assigned",
    locked: true,
  },
];
const wires: readonly GraphLink[] = [
  {
    id: "w1",
    from: { node: "reactor-1", port: "power" },
    to: { node: "bus" },
    flowing: true,
    label: "12.4 MW",
  },
  {
    id: "w2",
    from: { node: "reactor-2", port: "power" },
    to: { node: "bus" },
    dashed: true,
    tone: "danger",
  },
  {
    id: "w3",
    from: { node: "reactor-1", port: "heat" },
    to: { node: "radiator" },
    tone: "warning",
  },
  { id: "w4", from: { node: "bus" }, to: { node: "shield" }, flowing: true },
  { id: "w5", from: { node: "bus" }, to: { node: "drive" }, flowing: true },
  { id: "w6", from: { node: "bus" }, to: { node: "life" }, flowing: true },
  { id: "w7", from: { node: "bus" }, to: { node: "factory" }, dashed: true },
];

// Boxes the caller paints, and belts for lines. The real diagram is the
// "Production line" page of the machines.
const SIZE = { w: 148, h: 58 };
const YARD = [
  ["store", "Ore store", "cargo", "397"],
  ["split", "Splitter", "split", ""],
  ["one", "Smelter 1", "gear", "19 s left"],
  ["two", "Smelter 2", "gear", "Output full"],
  ["goods", "Goods store", "cargo", "Closed"],
] as const;
const yardIcons = new Map<string, KitIcon>(
  YARD.map(([id, , icon]) => [id, icon]),
);
const yard: readonly GraphNode[] = YARD.map(([id, title, , detail]) => ({
  id,
  title,
  detail,
  size: id === "split" ? { w: 110, h: 40 } : SIZE,
}));
const belts: readonly GraphLink[] = (
  [
    ["store", "split", "moving"],
    ["split", "one", "moving"],
    ["split", "two", "idle"],
    ["one", "goods", "held"],
    ["two", "goods", "broken"],
  ] as const
).map(([from, to, state]) => ({
  id: `${from}-${to}`,
  from: { node: from },
  to: { node: to },
  line: { kind: "belt", state },
}));

export const graphPage: KitPage = {
  id: "diagram",
  title: "Systems diagram",
  create: (ui) => {
    const power = createNodeCanvas(ui, "power-map", {
      label: "Power distribution",
    });
    const flow = createNodeCanvas(ui, "belt-map", {
      label: "Own boxes and belts",
      direction: "down",
      layerGap: 42,
      nodeGap: 24,
      late: true,
      tools: false,
    });
    let selected: string | undefined = "bus",
      machine: string | undefined,
      positions: GraphPositions | undefined;
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        [
          {
            label: "Power distribution: drag to pan, wheel to zoom",
            height: 460,
            wide: true,
            draw: (r) =>
              power.draw(r, {
                nodes: systems,
                links: wires,
                selected,
                onSelect: (id) => {
                  selected = id;
                },
              }),
          },
          {
            label: "Own boxes joined by belts, boxes can be moved",
            height: 460,
            draw: (r) =>
              flow.draw(r, {
                nodes: yard,
                links: belts,
                selected: machine,
                positions,
                render: (node, box, state) => {
                  drawSurface(ui, box, {
                    kind: "raised",
                    opacity: 1,
                    active: state.selected || state.hovered,
                  });
                  drawIcon(
                    ui,
                    { x: box.x + 9, y: box.y + 9, w: 18, h: 18 },
                    yardIcons.get(node.id)!,
                  );
                  drawText(ui, node.title, box.x + 33, box.y + 10, {
                    size: 14,
                    width: box.w - 39,
                  });
                  if (node.detail)
                    drawText(ui, node.detail, box.x + 33, box.y + 31, {
                      size: 13,
                      color: uiTheme.colors.textSecondary,
                      width: box.w - 39,
                    });
                  if (state.focused) drawGlassFocusRing(ui, box, { inset: -3 });
                },
                onSelect: (id) => {
                  machine = id;
                },
                onPositions: (next) => {
                  positions = next;
                },
              }),
          },
        ],
        420,
      );
  },
};
