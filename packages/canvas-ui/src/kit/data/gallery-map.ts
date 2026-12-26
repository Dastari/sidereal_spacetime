import { palette } from "../../toolkit";
import { drawIcon } from "../display/icon";
import { drawSpecimens, type KitPage } from "../gallery-page";
import {
  createMapView,
  fitShape,
  type MapPoint,
  type MapScene,
} from "./map-view";

const box = (x: number, y: number, w: number, h: number): MapPoint[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

const ship: MapScene = {
  bounds: [-7, -4, 8, 4],
  grid: 1,
  areas: [
    {
      id: "hull",
      tone: "hull",
      loops: [
        [
          [-7, -3],
          [4, -4],
          [8, -1],
          [8, 1],
          [4, 4],
          [-7, 3],
        ],
      ],
    },
  ],
  lines: [
    {
      id: "wall",
      look: "under",
      width: 2,
      color: palette.muted,
      points: [
        [-1, -3.5],
        [-1, 3.5],
      ],
    },
    {
      id: "feed",
      color: palette.gold,
      width: 3,
      points: [
        [-5, 0],
        [-5, 2],
        [2, 2],
      ],
    },
    {
      id: "cut",
      color: palette.red,
      dash: [4, 6],
      points: [
        [-5, 0],
        [5, 0],
      ],
    },
  ],
  spread: true,
  marks: [
    { id: "reactor", at: [-5, 0], text: "1", label: "Reactor", press: true },
    { id: "battery", at: [-5, 0], text: "2", label: "Battery", press: true },
    { id: "bus", at: [2, 2], text: "3", label: "Bus", press: true },
    { id: "helm", at: [5, 0], icon: "helm", label: "Helm", press: true },
  ],
};

const deck: MapScene = {
  bounds: [0, 0, 34, 20],
  areas: [
    { id: "hall", name: "Concourse", loops: [box(0, 8, 34, 5)], press: true },
    {
      id: "shop",
      name: "Supplies",
      loops: [box(2, 13, 9, 6)],
      press: true,
      symbol: (ui, r) => drawIcon(ui, r, "store", { color: palette.blue }),
    },
    {
      id: "clinic",
      name: "Clinic",
      color: palette.green,
      loops: [box(12, 13, 9, 6)],
      press: true,
    },
    { id: "dock", name: "Dock 4", loops: [box(22, 1, 11, 7)], press: true },
    {
      id: "plant",
      name: "Plant room",
      tone: "quiet",
      loops: [box(2, 1, 12, 7)],
    },
  ],
  lines: [
    {
      id: "door",
      look: "door",
      color: palette.text,
      points: [
        [15.5, 13],
        [17.5, 13],
      ],
    },
    {
      id: "way",
      look: "way",
      color: palette.gold,
      points: [
        [28, 5],
        [28, 10.5],
        [16.5, 10.5],
        [16.5, 15],
      ],
    },
  ],
  marks: [{ id: "lift", at: [32, 10.5], icon: "arrow-up-down", label: "Lift" }],
  here: { at: [28, 5], facing: Math.PI / 2 },
};

export const mapPage: KitPage = {
  id: "map",
  title: "Map",
  create: (ui) => {
    const maps: {
      label: string;
      scene: MapScene;
      view: ReturnType<typeof createMapView>;
      selected: string;
      /** Width by height of a frame narrower than the page. */
      shape?: number;
    }[] = [
      {
        label: "A ship: marks that share a place step aside",
        scene: ship,
        view: createMapView(ui, "sample-ship", {
          label: "Sample ship",
          limits: [0.005, 0.5],
        }),
        selected: "reactor",
      },
      {
        label:
          "A station deck: places with a name or a symbol, a way and where you are",
        scene: deck,
        view: createMapView(ui, "sample-deck", {
          label: "Sample deck",
          limits: [0.01, 0.5],
        }),
        selected: "clinic",
      },
      {
        label: "The same deck in a tall frame: turned a quarter, with north",
        scene: deck,
        view: createMapView(ui, "sample-tall", {
          label: "Sample deck in a tall frame",
          limits: [0.01, 0.5],
        }),
        selected: "clinic",
        shape: 0.6,
      },
    ];
    return ({ area }) =>
      drawSpecimens(
        ui,
        area,
        maps.map((map) => ({
          label: map.label,
          height: 380,
          draw: (all) => {
            const w = map.shape ? Math.min(all.w, all.h * map.shape) : all.w,
              r = { ...all, x: all.x + (all.w - w) / 2, w },
              [x0, y0, x1, y1] = map.scene.bounds;
            map.view.draw(r, map.scene, {
              selected: map.selected,
              onSelect: (id) => {
                map.selected = id;
              },
              turned: fitShape({ w: x1 - x0, h: y1 - y0 }, r).turned,
              north: !!map.shape,
            });
          },
        })),
        420,
      );
  },
};
