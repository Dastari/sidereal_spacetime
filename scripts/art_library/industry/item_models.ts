/**
 * Ore and metal of the production lines as items: npx tsx scripts/art_library/industry/item_models.ts
 * (or with the names of a few: `... item_models.ts silicon-wafer`)
 *
 * Takes the shapes that ride on the belts (assets/art-library/industry/r002) and writes the near and
 * the far model that every item has, in the item kit's colour slots, with their rows in the item
 * catalogue. Ore stays one lump; ingots lie in a pile of three, or nobody would see them on a deck.
 * Afterwards: build_item_icons.py, build_inventory_icon_bounds.py and station_armoury/bake.ts.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MeshoptSimplifier } from "meshoptimizer";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FOLDER = resolve(ROOT, "assets/runtime/crew/field-items-r001");
const CATALOG = resolve(ROOT, "packages/content/src/field-items.catalog.json");

export type Slot = keyof typeof SLOTS;
/** Slot name in the file, in the palette, its finish, metal and roughness. */
const SLOTS = {
  dark: ["dark", "rubber", 0, 0.65],
  secondary: ["suit_secondary", "plastic_dark", 0, 0.4],
  metal: ["metal", "metal", 0.85, 0.34],
  primary: ["suit_primary", "plastic", 0, 0.34],
  accent: ["accent", "plastic_colour", 0, 0.3],
  /** Shines a little from within, in its own colour. */
  emit: ["emit", "emissive", 0, 0.4],
} as const;
interface Piece {
  at: [number, number, number];
  /** Degrees about the upright axis. */
  turn: number;
  /** Source materials left out where nobody sees them. */
  without?: string[];
}
export interface Goods {
  scale: number;
  pieces: Piece[];
  /** Share of the triangles that the near model keeps, when the source has more
   * than an item in the hand needs. */
  near?: number;
  /** Share of the triangles that the far model keeps. */
  far: number;
  slots: Record<string, Slot>;
  colours: Partial<Record<Slot, string>>;
  /** Bare metal mirrors a room that is mostly dark, and comes out nearly black on
   * a deck. Bars and plates get a satin finish, as light as their picture. */
  satin?: true;
}
const GOODS: Record<string, Goods> = {
  "iron-ore": {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.32,
    slots: {
      "iron-ore matrix root": "dark",
      "iron-ore root": "dark",
      "iron-ore matrix face": "secondary",
      "iron-ore matrix edge": "metal",
      "iron-ore face": "primary",
      "iron-ore edge": "accent",
    },
    colours: {
      dark: "#3a1f18",
      secondary: "#4c352f",
      metal: "#73554e",
      primary: "#b04a27",
      accent: "#ee6f41",
    },
  },
  "iron-ingot": {
    satin: true,
    scale: 1.9,
    pieces: [
      { at: [0, 0, -0.054], turn: 2, without: ["Punch oxide"] },
      { at: [0.006, 0, 0.054], turn: -3, without: ["Punch oxide"] },
      { at: [0, 0.0494, 0.002], turn: 4 },
    ],
    far: 0.3,
    slots: {
      "iron-ingot cast skin": "metal",
      "iron-ingot dressed edge": "primary",
      "Punch oxide": "dark",
      "iron-ingot assay": "accent",
    },
    colours: {
      dark: "#1d2025",
      metal: "#7d848c",
      primary: "#a9b0b7",
      accent: "#ad7546",
    },
  },
  "armor-liner": {
    satin: true,
    scale: 0.72,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.4,
    slots: {
      Graphite: "dark",
      Titanium: "metal",
      Ceramic: "secondary",
      Brass: "accent",
      Anodised: "primary",
    },
    colours: {
      dark: "#24429a",
      secondary: "#8fb4ff",
      metal: "#d3deee",
      primary: "#f0662c",
      accent: "#f2b13c",
    },
  },
  "raw-scrap": {
    satin: true,
    scale: 1.25,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.35,
    slots: {
      Oxide: "primary",
      "Anodized guard": "secondary",
      "Bone enamel": "secondary",
      Graphite: "dark",
      Steel: "metal",
      Brass: "accent",
    },
    colours: {
      dark: "#1b1e26",
      secondary: "#5d86b0",
      metal: "#aebac8",
      primary: "#c25a2c",
      accent: "#f0ab3c",
    },
  },
  "copper-ore": {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.32,
    slots: {
      "copper-ore matrix root": "dark",
      "copper-ore root": "dark",
      "copper-ore matrix face": "secondary",
      "copper-ore matrix edge": "metal",
      "copper-ore face": "primary",
      "copper-ore edge": "accent",
    },
    colours: {
      dark: "#2f2219",
      secondary: "#1f5a52",
      metal: "#3f8f83",
      primary: "#cc7a3c",
      accent: "#ffb364",
    },
  },
  // Silver needles in dark violet rock. The item itself waits for a use in a recipe.
  "titanium-ore": {
    scale: 1,
    near: 0.62,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.3,
    slots: {
      "titanium-ore matrix root": "dark",
      "titanium-ore root": "dark",
      "titanium-ore matrix face": "secondary",
      "titanium-ore matrix edge": "metal",
      "titanium-ore face": "primary",
      "titanium-ore edge": "accent",
    },
    colours: {
      dark: "#262036",
      secondary: "#4a3f63",
      metal: "#7d6fa6",
      primary: "#8f9bb8",
      accent: "#f2f5ff",
    },
    satin: true,
  },
  "copper-cathode": {
    satin: true,
    scale: 2.1,
    near: 0.27,
    pieces: [
      { at: [0, 0, 0], turn: 2, without: ["Punch oxide"] },
      { at: [0.008, 0.034, 0.004], turn: -5, without: ["Punch oxide"] },
      { at: [-0.004, 0.068, 0], turn: 6 },
    ],
    far: 0.3,
    slots: {
      "Electrolytic copper": "metal",
      "Burnished ear": "primary",
      "Punch oxide": "dark",
    },
    colours: { dark: "#241a17", metal: "#c9693a", primary: "#f09a62" },
  },
  "nickel-ore": {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.32,
    slots: {
      "nickel-ore matrix root": "dark",
      "nickel-ore root": "dark",
      "nickel-ore matrix face": "secondary",
      "nickel-ore matrix edge": "metal",
      "nickel-ore face": "primary",
      "nickel-ore edge": "accent",
    },
    colours: {
      dark: "#1a211b",
      secondary: "#3c4541",
      metal: "#6b7a70",
      primary: "#5f9455",
      accent: "#a5e08f",
    },
  },
  "nickel-ingot": {
    satin: true,
    scale: 1.9,
    pieces: [
      { at: [0, 0, -0.052], turn: -2, without: ["Punch oxide"] },
      { at: [-0.006, 0, 0.052], turn: 4, without: ["Punch oxide"] },
      { at: [0, 0.0475, 0], turn: -5 },
    ],
    far: 0.3,
    slots: {
      "nickel-ingot cast skin": "metal",
      "nickel-ingot dressed edge": "primary",
      "Punch oxide": "dark",
      "nickel-ingot assay": "accent",
    },
    colours: {
      dark: "#1d2025",
      metal: "#a39b86",
      primary: "#d3c9ae",
      accent: "#6fae72",
    },
  },
  glass: {
    satin: true,
    scale: 1.35,
    pieces: [{ at: [0, 0, 0], turn: 4 }],
    near: 0.6,
    far: 0.25,
    slots: {
      "Annealed glass": "metal",
      "Polished green edge": "accent",
      "Cork separator": "dark",
    },
    colours: { dark: "#6b4526", metal: "#79c6d8", accent: "#1c7f8a" },
  },
  "polymer-resin": {
    scale: 0.72,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.7,
    far: 0.25,
    slots: {
      Brass: "primary",
      Ceramic: "secondary",
      Titanium: "metal",
      Graphite: "dark",
      Ivory: "accent",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#7f93ad",
      primary: "#f0a02c",
      accent: "#dfe9f5",
    },
  },
  "metal-frame": {
    satin: true,
    scale: 0.62,
    pieces: [
      { at: [0, 0, 0], turn: 3 },
      { at: [0.006, 0.07, 0], turn: -4 },
    ],
    near: 0.4,
    far: 0.12,
    slots: {
      Titanium: "metal",
      Ceramic: "secondary",
      Anodised: "primary",
      Graphite: "dark",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#3b4a63",
      metal: "#8fa3bd",
      primary: "#f0932c",
    },
  },
  wire: {
    scale: 0.8,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.5,
    far: 0.1,
    slots: {
      Titanium: "metal",
      Copper: "primary",
      Ceramic: "secondary",
      Graphite: "dark",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#8fa3bd",
      primary: "#e8783a",
    },
  },
  // Copper on a dark ring, where the wire lies on a silver spool.
  coil: {
    scale: 0.8,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.23,
    // Below about a thousand triangles the windings fall apart.
    far: 0.36,
    slots: {
      Copper: "primary",
      Anodised: "accent",
      Titanium: "metal",
      Brass: "metal",
      Ceramic: "secondary",
      Graphite: "dark",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#33456b",
      metal: "#a9bcd6",
      primary: "#e8703a",
      accent: "#ffb52e",
    },
    satin: true,
  },
  "heat-exchanger": {
    scale: 0.7,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.42,
    far: 0.16,
    slots: {
      Titanium: "metal",
      Enamel: "primary",
      Copper: "accent",
      Anodised: "accent",
      Arc: "emit",
      Ceramic: "secondary",
      Graphite: "dark",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#33456b",
      metal: "#b9cbe0",
      primary: "#1f6fe0",
      accent: "#f0813a",
      emit: "#2fd3ff",
    },
    satin: true,
  },
  "hull-paint": {
    scale: 0.7,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.6,
    far: 0.16,
    slots: {
      Ivory: "metal",
      Ceramic: "secondary",
      Enamel: "primary",
      Arc: "accent",
      Graphite: "dark",
      Titanium: "secondary",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#4a5a75",
      metal: "#e4ebf5",
      primary: "#1f5fd0",
      accent: "#1fc4f0",
    },
    satin: true,
  },
  silica: {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.65,
    far: 0.32,
    slots: {
      "silica matrix root": "dark",
      "silica root": "metal",
      "silica matrix face": "secondary",
      "silica matrix edge": "metal",
      "silica face": "primary",
      "silica edge": "accent",
    },
    colours: {
      dark: "#7a4f24",
      secondary: "#c98d45",
      metal: "#e6bd7c",
      primary: "#fff1d6",
      accent: "#ffffff",
    },
  },
  "carbonaceous-rock": {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.32,
    slots: {
      "carbonaceous-rock matrix root": "dark",
      "carbonaceous-rock root": "dark",
      "carbonaceous-rock matrix face": "secondary",
      "carbonaceous-rock matrix edge": "metal",
      "carbonaceous-rock face": "primary",
      "carbonaceous-rock edge": "accent",
    },
    colours: {
      dark: "#14161c",
      secondary: "#2c3240",
      metal: "#667189",
      primary: "#4b5468",
      accent: "#a9b8d2",
    },
  },
  // Two discs, one on the other: one alone is as thin as paper.
  "logic-board": {
    satin: true,
    scale: 0.72,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.4,
    slots: {
      Reef: "primary",
      Brass: "accent",
      Graphite: "dark",
      Titanium: "metal",
      Ceramic: "secondary",
      Ivory: "metal",
    },
    colours: {
      dark: "#141821",
      secondary: "#24365c",
      metal: "#dfe7f2",
      primary: "#1fb56a",
      accent: "#ffb52e",
    },
  },
  optics: {
    satin: true,
    scale: 0.95,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.4,
    slots: {
      Ceramic: "secondary",
      Graphite: "dark",
      Arc: "emit",
      Titanium: "metal",
      Enamel: "primary",
    },
    colours: {
      dark: "#141821",
      secondary: "#33456b",
      metal: "#b9cbe0",
      primary: "#1f6fe0",
      emit: "#2fd3ff",
    },
  },
  nozzle: {
    satin: true,
    scale: 1.1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.4,
    slots: {
      Titanium: "metal",
      Graphite: "dark",
      Copper: "primary",
      Arc: "emit",
    },
    colours: {
      dark: "#1a1d26",
      metal: "#a9bcd6",
      primary: "#e8703a",
      emit: "#2fd3ff",
    },
  },
  servo: {
    satin: true,
    scale: 0.85,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.4,
    slots: {
      Titanium: "metal",
      Graphite: "dark",
      Anodised: "primary",
      Ceramic: "secondary",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#33456b",
      metal: "#a9bcd6",
      primary: "#f0662c",
    },
  },
  barrel: {
    satin: true,
    scale: 0.62,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.35,
    slots: { Graphite: "dark", Titanium: "metal", Ceramic: "secondary" },
    colours: { dark: "#1a1d26", secondary: "#4a6296", metal: "#b9cbe0" },
  },
  // Three stand together, or nobody would see them on a deck.
  cartridge: {
    satin: true,
    scale: 0.95,
    pieces: [
      { at: [-0.045, 0, -0.026], turn: 0 },
      { at: [0.045, 0, -0.026], turn: 20 },
      { at: [0, 0, 0.052], turn: 40 },
    ],
    far: 0.35,
    slots: {
      Brass: "accent",
      Graphite: "dark",
      Titanium: "metal",
      Copper: "primary",
    },
    colours: {
      dark: "#1a1d26",
      metal: "#a9bcd6",
      primary: "#e8703a",
      accent: "#ffb52e",
    },
  },
  uraninite: {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.32,
    slots: {
      "uraninite matrix root": "dark",
      "uraninite root": "dark",
      "uraninite matrix face": "secondary",
      "uraninite matrix edge": "metal",
      "uraninite face": "primary",
      "uraninite edge": "accent",
    },
    colours: {
      dark: "#17210f",
      secondary: "#343d2c",
      metal: "#5f6b52",
      primary: "#7ac216",
      accent: "#c6ff3f",
    },
  },
  "enriched-uranium": {
    satin: true,
    scale: 0.8,
    near: 0.8,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.35,
    slots: { Graphite: "dark", Titanium: "metal", Reef: "primary" },
    colours: { dark: "#1a1d26", metal: "#a9bcd6", primary: "#4fe06a" },
  },
  // Water, oxygen and medical gel stand in bottles of one family; the colour says what is in them.
  "distilled-water": {
    scale: 0.72,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.8,
    far: 0.28,
    slots: {
      Arc: "primary",
      Ceramic: "secondary",
      Titanium: "metal",
      Graphite: "dark",
      Ivory: "accent",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#7f93ad",
      primary: "#2f9bff",
      accent: "#dfe9f5",
    },
  },
  "liquid-oxygen": {
    scale: 0.62,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.75,
    far: 0.28,
    slots: {
      Ivory: "primary",
      Ceramic: "secondary",
      Titanium: "metal",
      Graphite: "dark",
      Brass: "accent",
      Red: "accent",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#7f93ad",
      primary: "#e4f1ff",
      accent: "#ff7a2f",
    },
  },
  "liquid-hydrogen": {
    scale: 0.62,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.75,
    far: 0.28,
    slots: {
      Enamel: "primary",
      Ceramic: "secondary",
      Titanium: "metal",
      Ivory: "metal",
      Graphite: "dark",
      Brass: "accent",
      Red: "accent",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#7f93ad",
      primary: "#ffb51f",
      accent: "#e8261c",
    },
  },
  "med-gel": {
    scale: 0.8,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.8,
    far: 0.28,
    slots: {
      Red: "primary",
      Ceramic: "secondary",
      Titanium: "metal",
      Graphite: "dark",
      Ivory: "accent",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#7f93ad",
      primary: "#e8304a",
      accent: "#f3f7ff",
    },
  },
  // A tray of leaves under its lamp.
  greens: {
    scale: 0.75,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.32,
    far: 0.1,
    slots: {
      Reef: "primary",
      Ivory: "accent",
      Ceramic: "secondary",
      Titanium: "metal",
      Graphite: "dark",
      Arc: "emit",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#7f93ad",
      primary: "#3fc24d",
      accent: "#a8e65a",
      emit: "#bff0ff",
    },
  },
  "plastics-feedstock": {
    scale: 0.72,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.7,
    far: 0.25,
    slots: {
      Copper: "primary",
      Ceramic: "secondary",
      Titanium: "metal",
      Graphite: "dark",
      Ivory: "accent",
    },
    // Green, where the resin made from it is amber.
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#7f93ad",
      primary: "#58c62f",
      accent: "#dfe9f5",
    },
  },
  "carbon-powder": {
    satin: true,
    scale: 1.7,
    // The powder lies under the lid, which has its colour.
    pieces: [
      { at: [0, 0, 0], turn: 0, without: ["carbon-powder concentrate"] },
    ],
    near: 0.5,
    far: 0.6,
    slots: {
      "Brushed retort": "metal",
      "Graphite gasket": "dark",
      "carbon-powder assay band": "primary",
      "Tool polish": "accent",
      "carbon-powder concentrate": "secondary",
      "Inspection lens": "secondary",
      "Punch oxide": "dark",
    },
    colours: {
      dark: "#14161c",
      secondary: "#2b2f3a",
      metal: "#e4ebf5",
      primary: "#23262e",
      accent: "#ffc21f",
    },
  },
  "reinforced-polymer": {
    scale: 0.62,
    pieces: [{ at: [0, 0, 0], turn: 3 }],
    near: 0.45,
    far: 0.2,
    slots: {
      Graphite: "dark",
      Titanium: "metal",
      Enamel: "primary",
      Ceramic: "secondary",
      Brass: "accent",
      Anodised: "accent",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#27324a",
      metal: "#a9bdd8",
      primary: "#2f7fe8",
      accent: "#ffb02e",
    },
  },
  "water-ice": {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.65,
    far: 0.32,
    slots: {
      "water-ice matrix root": "dark",
      "water-ice root": "metal",
      "water-ice matrix face": "secondary",
      "water-ice matrix edge": "metal",
      "water-ice face": "primary",
      "water-ice edge": "accent",
    },
    colours: {
      dark: "#17507f",
      secondary: "#2b86c4",
      metal: "#5cbcf0",
      primary: "#9fe2ff",
      accent: "#eafaff",
    },
  },
  "phase-quartz": {
    scale: 1,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.65,
    far: 0.32,
    slots: {
      "phase-quartz matrix root": "dark",
      "phase-quartz root": "emit",
      "phase-quartz matrix face": "secondary",
      "phase-quartz matrix edge": "metal",
      "phase-quartz face": "primary",
      "phase-quartz edge": "accent",
    },
    colours: {
      dark: "#2c1430",
      secondary: "#5a2a60",
      metal: "#8c4a92",
      primary: "#e81f86",
      accent: "#ff86c4",
      emit: "#ff2f9a",
    },
  },
  "phase-quartz-lattice": {
    scale: 0.8,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.4,
    far: 0.3,
    slots: { Graphite: "dark", Titanium: "metal", Rose: "primary" },
    colours: { dark: "#1a1d26", metal: "#c3d0e2", primary: "#ff4fa8" },
    satin: true,
  },
  "pressure-vessel": {
    satin: true,
    scale: 0.5,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    near: 0.6,
    far: 0.22,
    slots: {
      Titanium: "metal",
      Ceramic: "secondary",
      Graphite: "dark",
      Ivory: "accent",
      Brass: "accent",
      Red: "primary",
    },
    colours: {
      dark: "#1a1d26",
      secondary: "#4a5a75",
      metal: "#7f9cc4",
      primary: "#ee3038",
      accent: "#ffc21f",
    },
  },
  "quantum-canister": {
    satin: true,
    scale: 0.6,
    pieces: [{ at: [0, 0, 0], turn: 0 }],
    far: 0.3,
    slots: {
      primary: "primary",
      metal: "metal",
      secondary: "secondary",
      trim: "secondary",
      dark: "dark",
      hazard: "accent",
      light: "emit",
    },
    colours: {
      dark: "#14161f",
      secondary: "#262c5c",
      metal: "#a4a7b2",
      primary: "#e9ecf5",
      accent: "#ff9d1a",
      emit: "#eaf5ff",
    },
  },
};

/** Corners of the triangles of each slot, nine numbers per triangle. */
export type Soup = Map<Slot, number[]>;
/** Turns a point by the quaternion of a node. */
const rotate =
  (q?: number[]) =>
  (p: number[]): number[] => {
    if (!q) return p;
    const [x, y, z, w] = q as [number, number, number, number],
      [a, b, c] = p as [number, number, number];
    const u = 2 * (y * c - z * b),
      v = 2 * (z * a - x * c),
      t = 2 * (x * b - y * a);
    return [
      a + w * u + y * t - z * v,
      b + w * v + z * u - x * t,
      c + w * t + x * v - y * u,
    ];
  };
function source(id: string, { scale, pieces, slots }: Goods): Soup {
  const raw = readFileSync(
    resolve(ROOT, `assets/art-library/industry/r002/${id}.glb`),
  );
  const length = raw.readUInt32LE(12),
    gltf = JSON.parse(raw.subarray(20, 20 + length).toString()),
    data = raw.subarray(28 + length);
  const read = (index: number, width: number) => {
    const {
      bufferView,
      byteOffset = 0,
      componentType,
      count,
    } = gltf.accessors[index];
    const view = gltf.bufferViews[bufferView],
      at = (view.byteOffset ?? 0) + byteOffset;
    return Array.from({ length: count * width }, (_, i) =>
      componentType === 5126
        ? data.readFloatLE(at + i * 4)
        : componentType === 5125
          ? data.readUInt32LE(at + i * 4)
          : data.readUInt16LE(at + i * 2),
    );
  };
  const out: Soup = new Map();
  for (const { at, turn, without } of pieces) {
    const c = Math.cos((turn * Math.PI) / 180),
      s = Math.sin((turn * Math.PI) / 180);
    for (const {
      mesh,
      translation: [tx, ty, tz] = [0, 0, 0],
      rotation,
      scale: size,
    } of gltf.nodes) {
      if (mesh === undefined) continue;
      if (size) throw Error(`${id}: a scaled node`);
      const turned = rotate(rotation);
      for (const p of gltf.meshes[mesh].primitives) {
        const name: string = gltf.materials[p.material].name,
          slot = slots[name];
        if (!slot) throw Error(`${id}: no slot for ${name}`);
        if (without?.includes(name)) continue;
        const points = read(p.attributes.POSITION, 3),
          soup = out.get(slot) ?? [];
        out.set(slot, soup);
        for (const i of read(p.indices, 1)) {
          const p = turned(points.slice(i * 3, i * 3 + 3)),
            x = (p[0]! + tx) * scale,
            y = (p[1]! + ty) * scale,
            z = (p[2]! + tz) * scale;
          soup.push(x * c + z * s + at[0], y + at[1], z * c - x * s + at[2]);
        }
      }
    }
  }
  return out;
}

/** Fewer triangles. The shape is simplified as one, so that no gap opens; each
 * triangle then takes the colour of the source triangle that lies nearest. */
export function simpler(soup: Soup, share: number): Soup {
  const seen = new Map<string, number>(),
    points: number[] = [],
    indices: number[] = [];
  const faces: { slot: Slot; at: number[]; normal: number[] }[] = [];
  for (const [slot, corners] of soup)
    for (let i = 0; i < corners.length; i += 9) {
      const face = corners.slice(i, i + 9);
      faces.push({ slot, at: middle(face), normal: normalOf(face) });
      for (let k = 0; k < 9; k += 3) {
        const point = face.slice(k, k + 3),
          key = point.map((v) => v.toFixed(5)).join();
        let known = seen.get(key);
        if (known === undefined) {
          seen.set(key, (known = seen.size));
          points.push(...point);
        }
        indices.push(known);
      }
    }
  const positions = Float32Array.from(points);
  const [left] = MeshoptSimplifier.simplify(
    Uint32Array.from(indices),
    positions,
    3,
    Math.round((indices.length / 3) * share) * 3,
    0.1,
  );
  const out: Soup = new Map();
  for (let i = 0; i < left.length; i += 3) {
    const face = [...left.slice(i, i + 3)].flatMap((v) => [
      ...positions.slice(v * 3, v * 3 + 3),
    ]);
    const at = middle(face),
      normal = normalOf(face);
    let best = faces[0]!,
      least = Infinity;
    for (const f of faces) {
      // A face that looks another way counts as three centimetres further off.
      const away =
        Math.hypot(...f.at.map((v, k) => v - at[k]!)) +
        0.03 * (1 - f.normal.reduce((n, v, k) => n + v * normal[k]!, 0));
      if (away < least) [least, best] = [away, f];
    }
    const list = out.get(best.slot) ?? [];
    out.set(best.slot, list);
    list.push(...face);
  }
  return out;
}
const middle = (face: number[]) =>
  [0, 1, 2].map((k) => (face[k]! + face[k + 3]! + face[k + 6]!) / 3);
function normalOf(face: number[]) {
  const [a, b] = [3, 6].map((from) =>
    [0, 1, 2].map((k) => face[from + k]! - face[k]!),
  ) as [number[], number[]];
  const n = [
    a[1]! * b[2]! - a[2]! * b[1]!,
    a[2]! * b[0]! - a[0]! * b[2]!,
    a[0]! * b[1]! - a[1]! * b[0]!,
  ];
  const l = Math.hypot(...n) || 1;
  return n.map((v) => v / l);
}

const linear = (colour: string) =>
  [1, 3, 5].map(
    (i) => +((parseInt(colour.slice(i, i + 2), 16) / 255) ** 2.2).toFixed(5),
  );
function glb(name: string, soup: Soup, colours: Goods["colours"]) {
  const chunks: Buffer[] = [],
    bufferViews: object[] = [],
    accessors: object[] = [];
  let size = 0;
  const add = (list: number[], width: 1 | 3, more: object = {}) => {
    const bytes = Buffer.from(
      width === 1
        ? Uint16Array.from(list).buffer
        : Float32Array.from(list).buffer,
    );
    const pad = Buffer.alloc((4 - (bytes.length % 4)) % 4);
    bufferViews.push({
      buffer: 0,
      byteOffset: size,
      byteLength: bytes.length,
      target: width === 1 ? 34963 : 34962,
    });
    accessors.push({
      bufferView: bufferViews.length - 1,
      componentType: width === 1 ? 5123 : 5126,
      count: list.length / width,
      type: width === 1 ? "SCALAR" : "VEC3",
      ...more,
    });
    chunks.push(bytes, pad);
    size += bytes.length + pad.length;
    return accessors.length - 1;
  };
  const used = (Object.keys(SLOTS) as Slot[]).filter(
    (slot) => soup.get(slot)?.length,
  );
  let tris = 0;
  const primitives = used.map((slot, material) => {
    const source = soup.get(slot)!,
      corners: number[] = [],
      normals: number[] = [],
      indices: number[] = [],
      seen = new Map<string, number>();
    for (let i = 0; i < source.length; i += 9) {
      const face = source.slice(i, i + 9),
        n = normalOf(face);
      for (let k = 0; k < 9; k += 3) {
        const point = face.slice(k, k + 3),
          key = [...point, ...n].map((v) => v.toFixed(4)).join();
        let known = seen.get(key);
        if (known === undefined) {
          seen.set(key, (known = seen.size));
          corners.push(...point);
          normals.push(...n);
        }
        indices.push(known);
      }
    }
    tris += indices.length / 3;
    const axis = (k: number) => corners.filter((_, i) => i % 3 === k);
    return {
      attributes: {
        POSITION: add(corners, 3, {
          min: [0, 1, 2].map((k) => Math.fround(Math.min(...axis(k)))),
          max: [0, 1, 2].map((k) => Math.fround(Math.max(...axis(k)))),
        }),
        NORMAL: add(normals, 3),
        COLOR_0: add(new Array(corners.length).fill(0.95), 3),
      },
      indices: add(indices, 1),
      material,
    };
  });
  const json = Buffer.from(
    JSON.stringify({
      asset: { generator: "sidereal industry items", version: "2.0" },
      scene: 0,
      scenes: [{ name: "Scene", nodes: [2] }],
      nodes: [
        { name: `${name}.body`, mesh: 0 },
        { name: "socket.grip" },
        { name: `item.${name}`, children: [0, 1] },
      ],
      materials: used.map((slot) => {
        const [key, family, metallicFactor, roughnessFactor] = SLOTS[slot];
        return {
          name: `slot:${slot}@orion`,
          extras: { crew_slot: key, crew_family: family },
          pbrMetallicRoughness: {
            baseColorFactor: [...linear(colours[slot]!), 1],
            metallicFactor,
            roughnessFactor,
          },
          ...(slot === "emit" && { emissiveFactor: linear(colours.emit!) }),
        };
      }),
      meshes: [{ name: `${name}.body`, primitives }],
      accessors,
      bufferViews,
      buffers: [{ byteLength: size }],
    }),
  );
  const text = Buffer.concat([
    json,
    Buffer.alloc((4 - (json.length % 4)) % 4, " "),
  ]);
  const head = Buffer.alloc(20),
    middle = Buffer.alloc(8);
  head.write("glTF", 0, "latin1");
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + size, 8);
  head.writeUInt32LE(text.length, 12);
  head.write("JSON", 16, "latin1");
  middle.writeUInt32LE(size, 0);
  middle.write("BIN\0", 4, "latin1");
  return { file: Buffer.concat([head, text, middle, ...chunks]), tris };
}

/** Writes both models of an item and its row in the catalogue. */
export async function writeItem(
  catalog: { items: Record<string, any> },
  name: string,
  near: Soup,
  /** Another model, or the share of the near one that is left. */
  far: number | Soup,
  goods: Pick<Goods, "colours" | "satin">,
) {
  await MeshoptSimplifier.ready;
  const write = (end: string, soup: Soup) => {
    const { file, tris } = glb(name, soup, goods.colours);
    writeFileSync(resolve(FOLDER, `field/${name}${end}`), file);
    return {
      file: `field/${name}${end}`,
      sha256: createHash("sha256").update(file).digest("hex"),
      bytes: file.length,
      tris,
    };
  };
  const files = {
    lod0: write(".glb", near),
    lod1: write(
      ".lod1.glb",
      typeof far === "number" ? simpler(near, far) : far,
    ),
  };
  const colour = (slot: Slot) => goods.colours[slot] ?? goods.colours.dark;
  catalog.items[`item.${name}`] = {
    files,
    palette: {
      ...catalog.items["item.part_alloy_sheet"].palette,
      ...Object.fromEntries(
        (Object.keys(SLOTS) as Slot[])
          .filter((s) => s !== "emit" || goods.colours.emit)
          .map((s) => [SLOTS[s][0], colour(s)]),
      ),
    },
    families: {
      ...catalog.items["item.part_alloy_sheet"].families,
      ...(goods.satin && { metal: "plastic" }),
    },
    fixedGlow: true,
  };
  console.log(name, files.lod0.tris, "and", files.lod1.tris, "triangles");
}

/** Two piles of thin discs with a grid of dies on the upper ones. A disc is so
 * plain that its own few faces look cleaner than a thinned belt model, whose
 * dies melted into each other (3,496 triangles before, 1,500 now). */
function wafers(far: boolean): Soup {
  const soup: Soup = new Map(),
    radius = 0.1125,
    thick = 0.0045,
    sides = far ? 16 : 28,
    discs = 4;
  const piles = [
    [-0.03, 0, 0],
    [0.03, 0.022, 0.01],
  ] as const;
  const face = (slot: Slot, ...corners: number[][]) => {
    const list = soup.get(slot) ?? [];
    soup.set(slot, list);
    for (let i = 2; i < corners.length; i++)
      list.push(...corners[0]!, ...corners[i - 1]!, ...corners[i]!);
  };
  for (const [pile, [px, py, pz]] of piles.entries()) {
    const ring = (r: number, y: number) =>
      Array.from({ length: sides }, (_, k) => {
        const a = ((k + 0.5) / sides) * Math.PI * 2;
        // The flat side by which a machine finds the crystal's direction.
        return [
          px + r * Math.cos(a),
          py + y,
          pz + Math.min(r * Math.sin(a), 0.93 * r),
        ];
      });
    const step = far ? discs * thick : thick;
    for (let y = 0; y < discs * thick - 1e-6; y += step) {
      const rings = [
        ring(radius - (y && 0.005), y),
        ring(radius, y + step * 0.6),
        ring(radius - 0.002, y + step),
      ];
      for (const [low, high] of [rings.slice(0, 2), rings.slice(1)])
        for (let k = 0; k < sides; k++) {
          const n = (k + 1) % sides;
          face("dark", low![k]!, high![k]!, high![n]!, low![n]!);
        }
    }
    const top = discs * thick;
    face("dark", ...ring(radius - 0.002, top).reverse());
    face("dark", ...ring(radius, 0));
    const colours: Slot[] = ["secondary", "primary", "secondary", "metal"];
    colours.push("accent", "accent", "primary", "secondary");
    const above = piles[pile + 1];
    for (let row = -7; row <= 7; row++) {
      let from: number | undefined, last: Slot | undefined;
      const lay = (first: number, end: number, slot: Slot) => {
        const gap = far ? 0 : 0.0005,
          x0 = px + first * 0.0135 - 0.00675 + gap,
          x1 = px + end * 0.0135 + 0.00675 - gap,
          z0 = pz - row * 0.0135 - 0.00675 + gap,
          z1 = pz - row * 0.0135 + 0.00675 - gap,
          y = py + top + 0.0005;
        face(slot, [x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]);
      };
      for (let column = -7; column <= 8; column++) {
        const x = 9 * column,
          y = 9 * row;
        // Not over the rim, and not where the upper pile hides it.
        const there =
          (Math.abs(x) + 4.5) ** 2 + (Math.abs(y) + 4.5) ** 2 < 71 ** 2 &&
          !(
            above &&
            Math.hypot(
              Math.abs(px + x * 0.0015 - above[0]) + 0.007,
              Math.abs(pz - y * 0.0015 - above[2]) + 0.007,
            ) <
              radius - 0.014
          );
        const film =
          4 + 0.043 * x + 0.022 * y + Math.sin(0.025 * x + 0.018 * y);
        const slot = there
          ? colours[((Math.trunc(film) % 8) + 8) % 8]
          : undefined;
        if (from !== undefined && (!far || slot !== last)) {
          lay(from, column - 1, last!);
          from = undefined;
        }
        if (slot) from ??= column;
        last = slot;
      }
    }
  }
  return soup;
}

export async function withCatalog(
  write: (catalog: { items: Record<string, any> }) => Promise<void>,
) {
  const catalog = JSON.parse(readFileSync(CATALOG, "utf8"));
  await write(catalog);
  writeFileSync(CATALOG, JSON.stringify(catalog, undefined, 2) + "\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await withCatalog(async (catalog) => {
    await MeshoptSimplifier.ready;
    const only = process.argv.slice(2);
    if (!only.length || only.includes("silicon-wafer"))
      await writeItem(
        catalog,
        "part_silicon_wafer",
        wafers(false),
        wafers(true),
        {
          satin: true,
          colours: {
            dark: "#1b2140",
            secondary: "#2f5fd0",
            metal: "#8f6ae0",
            primary: "#22b8c8",
            accent: "#f05aa8",
          },
        },
      );
    for (const [id, goods] of Object.entries(GOODS)) {
      if (only.length && !only.includes(id)) continue;
      const whole = source(id, goods);
      await writeItem(
        catalog,
        `part_${id.replace(/-/g, "_")}`,
        goods.near ? simpler(whole, goods.near) : whole,
        goods.far,
        goods,
      );
    }
  });
