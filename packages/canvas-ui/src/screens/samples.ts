/** Pages and glasses to try the interface on. Nothing here reaches the game. */
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import type { ScreenTheme, WorldScreen } from "@sidereal/content/world-screens";
import { sampleShipSystems } from "../ship-systems-gallery";
import { sampleShop } from "../shop-gallery";
import { createShopWindow } from "../shop-window";
import { drawInventoryIcon } from "../inventory";
import type { CanvasUI } from "../toolkit";
import type { ScreenView } from "./glass";
import type { ScreenSize } from "./fit";
import type { IdlePage } from "./idle";
import { goodsPicture, powerPicture, routePicture } from "./pictures";

/** From a thing in the hand to a wall seen across a hall. */
export const SAMPLE_SIZES = [
  {
    ...{ id: "hand", name: "In the hand" },
    ...{ widthM: 0.078, heightM: 0.162, pixelsWide: 780, readM: 0.35 },
  },
  {
    ...{ id: "panel", name: "Small wall panel" },
    ...{ widthM: 0.42, heightM: 0.32, pixelsWide: 1024, readM: 1.4 },
  },
  {
    ...{ id: "desk", name: "Desk console" },
    ...{ widthM: 0.62, heightM: 0.36, pixelsWide: 1600, readM: 0.9 },
  },
  {
    ...{ id: "wall", name: "Large wall screen" },
    ...{ widthM: 2.4, heightM: 1.35, pixelsWide: 1920, readM: 4 },
  },
  {
    ...{ id: "wide", name: "Ultra wide" },
    ...{ widthM: 3.2, heightM: 0.95, pixelsWide: 2400, readM: 3 },
  },
] as const satisfies readonly (ScreenSize & { id: string; name: string })[];

export type SamplePage = "shop" | "jobs" | "power";
export const SAMPLE_PAGES: readonly { id: SamplePage; name: string }[] = [
  { id: "shop", name: "Shop" },
  { id: "jobs", name: "Job board" },
  { id: "power", name: "Ship power" },
];

export function sampleView(
  id: string,
  ui: Pick<CanvasUI, "invalidate">,
): ScreenView {
  if (id === "power")
    return sampleShipSystems(undefined, undefined, () => ui.invalidate());
  const sample = sampleShop(
    ui,
    id === "jobs" ? "orion-quartermaster" : "weapons",
  );
  if (id === "jobs") sample.setJob("active");
  const shop = createShopWindow(sample.view, sample.actions);
  if (id === "jobs") shop.showJobs();
  return shop;
}

export const sampleScreen = (
  size: ScreenSize,
  theme: ScreenTheme,
  page: string,
  viewer: WorldScreen["viewer"] = "own",
): WorldScreen => ({
  ...{ id: `sample-${page}`, deck: 0, room: "", at: [0, 0, 1.5] },
  owner: { kind: "station", id: "sample" },
  ...{ facingDeg: 0, leanDeg: 0, shape: "flat", brightness: 1 },
  ...size,
  ...{ theme, viewer },
  shows: { kind: "page", page },
});

const GOODS = INVENTORY_DEFINITIONS.filter(({ id }) =>
  ["alloy-sheet", "metal-frame", "medkit"].includes(id),
);
const ROUTE = [
  [0.14, 0.7],
  [0.36, 0.2],
  [0.8, 0.3],
  [0.68, 0.82],
] as const;
const SHIP = {
  outline: [
    ...([
      [0, 2],
      [2, 2],
      [2, 0],
      [6, 0],
      [8, 2],
      [16, 2.4],
      [20, 4],
    ] as const),
    ...([
      [20, 6],
      [16, 7.6],
      [8, 8],
      [6, 10],
      [2, 10],
      [2, 8],
      [0, 8],
    ] as const),
  ],
  plant: [0.45, 0.5],
  engines: [
    { at: [0.05, 0.7], on: true },
    { at: [0.05, 0.3], on: true },
    { at: [0.2, 0.92], on: true },
    { at: [0.2, 0.08], on: false },
  ],
} as const;
const IDLE: Record<string, IdlePage> = {
  shop: {
    title: "Shop",
    icon: "store",
    headline: "Buy and sell",
    picture: goodsPicture(
      GOODS.map((good) => ({
        draw: (ui, r) => drawInventoryIcon(ui, good, r),
      })),
    ),
    facts: [
      { label: "Goods", value: "24" },
      { label: "Cheapest", value: "60 credits" },
      { label: "Trades with", value: "Everybody" },
    ],
  },
  jobs: {
    title: "Job board",
    icon: "waypoint",
    headline: "3 jobs to take",
    picture: routePicture(ROUTE),
    facts: [
      { label: "Patrol", value: "250" },
      { label: "Delivery", value: "165" },
      { label: "Escort", value: "400" },
    ],
  },
  power: {
    title: "Ship power",
    icon: "bolt",
    headline: "Power in order",
    picture: powerPicture(SHIP),
    facts: [
      { label: "Made", value: "480 kW" },
      { label: "Used", value: "312 kW" },
      { label: "Engines on", value: "3 of 4" },
    ],
  },
};
export const sampleIdle = (page: string): IdlePage => IDLE[page]!;
