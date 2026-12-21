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

const factory: readonly GraphNode[] = [
  { id: "ore", title: "Ore bunker", icon: "cargo", detail: "4,200 t" },
  { id: "smelt", title: "Smelter", icon: "flame", detail: "38 t/h" },
  { id: "press", title: "Plate press", icon: "gear", detail: "60 plates/h" },
  { id: "loom", title: "Cable loom", icon: "gear", detail: "40 m/h" },
  { id: "store", title: "Goods store", icon: "cargo", detail: "61% full" },
];
const belts: readonly GraphLink[] = [
  ["ore", "smelt"],
  ["smelt", "press"],
  ["smelt", "loom"],
  ["press", "store"],
  ["loom", "store"],
].map(([from, to]) => ({
  id: `${from}-${to}`,
  from: { node: from },
  to: { node: to },
}));

export const graphPage: KitPage = {
  id: "diagram",
  title: "Systems diagram",
  create: (ui) => {
    const power = createNodeCanvas(ui, "power-map", {
      label: "Power distribution",
    });
    const flow = createNodeCanvas(ui, "belt-map", {
      label: "Factory links",
      direction: "down",
      nodeWidth: 160,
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
            label: "Factory links, boxes can be moved",
            height: 460,
            draw: (r) =>
              flow.draw(r, {
                nodes: factory,
                links: belts,
                selected: machine,
                positions,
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
