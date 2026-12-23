/**
 * The mark of each faction on a sign, in a 100 x 100 box, y down. Six are the
 * emblems of their ships. The other six are proposals of 2026-12-23 that the
 * owner has not seen on anything else yet: sun, shield, helix, hook, leaf, moon.
 */
import type { UniqueFaction } from "@sidereal/content/faction-uniques";
import type { EmblemId } from "@sidereal/content/ship-prefab";
import { drawEmblemMask } from "../prefab-ship/decal-art";

type Paint = CanvasRenderingContext2D;
type Own = "sun" | "shield-star" | "helix" | "hook" | "leaf" | "moon";
type Emblem = Exclude<EmblemId, "none"> | Own;
export type FactionMark = `faction-${Emblem}`;

/** Sign colour and mark. The mark differs as well as the colour, so nobody has
 * to tell factions apart by colour alone. */
export const FACTION_SIGNS: Readonly<
  Record<UniqueFaction, { color: string; emblem: Emblem }>
> = {
  federation: { color: "#37caff", emblem: "planet" },
  riftjack: { color: "#ff5d4a", emblem: "skull" },
  industrial: { color: "#ffb52e", emblem: "gear" },
  aegis: { color: "#7fa8ea", emblem: "shield-star" },
  helix: { color: "#2fe0c8", emblem: "helix" },
  corsair: { color: "#e8824a", emblem: "hook" },
  verdant: { color: "#9ed65a", emblem: "leaf" },
  umbra: { color: "#e060b4", emblem: "moon" },
  security: { color: "#eef3fb", emblem: "lamp" },
  covert: { color: "#94a0b4", emblem: "eclipse" },
  aurelian: { color: "#ffd560", emblem: "sun" },
  crystalline: { color: "#b58cff", emblem: "crystal" },
};
export const FACTION_MARKS: readonly FactionMark[] = Object.values(
  FACTION_SIGNS,
).map(({ emblem }): FactionMark => `faction-${emblem}`);

const shape = (c: Paint, ...p: number[]) => {
  c.beginPath();
  for (let i = 0; i < p.length; i += 2) c.lineTo(p[i]!, p[i + 1]!);
  c.closePath();
  c.fill();
};
const OWN: Readonly<Record<Own, (c: Paint) => void>> = {
  sun: (c) => {
    c.beginPath();
    c.arc(50, 50, 19, 0, Math.PI * 2);
    c.fill();
    for (let i = 0; i < 8; i++) {
      const turn = (i * Math.PI) / 4,
        long = i % 2 ? 36 : 44;
      const at = (r: number, a: number) => [
        50 + Math.cos(turn + a) * r,
        50 + Math.sin(turn + a) * r,
      ];
      shape(c, ...at(25, -0.3), ...at(long, 0), ...at(25, 0.3));
    }
  },
  // A naval shield, split by a star that points north.
  "shield-star": (c) => {
    c.lineWidth = 9;
    c.lineJoin = "miter";
    c.beginPath();
    c.moveTo(14, 14);
    c.lineTo(86, 14);
    c.lineTo(86, 50);
    c.quadraticCurveTo(82, 76, 50, 91);
    c.quadraticCurveTo(18, 76, 14, 50);
    c.closePath();
    c.stroke();
    shape(c, 50, 22, 57, 42, 74, 48, 57, 54, 50, 80, 43, 54, 26, 48, 43, 42);
  },
  // Two strands and the steps between them.
  helix: (c) => {
    const x = (y: number, side: number) =>
      50 + side * 25 * Math.cos(((y - 10) / 80) * Math.PI * 2);
    c.lineWidth = 10;
    c.lineCap = "round";
    for (const side of [-1, 1]) {
      c.beginPath();
      for (let y = 10; y <= 90; y += 4) c.lineTo(x(y, side), y);
      c.stroke();
    }
    c.lineWidth = 6;
    c.beginPath();
    for (const y of [16, 43, 57, 84]) {
      c.moveTo(x(y, -1), y);
      c.lineTo(x(y, 1), y);
    }
    c.stroke();
  },
  // The hook of a salvage crane.
  hook: (c) => {
    c.lineWidth = 8;
    c.beginPath();
    c.arc(52, 17, 9, 0, Math.PI * 2);
    c.stroke();
    c.lineWidth = 14;
    c.beginPath();
    c.moveTo(52, 26);
    c.lineTo(52, 42);
    c.quadraticCurveTo(76, 50, 72, 68);
    c.quadraticCurveTo(66, 86, 48, 85);
    c.quadraticCurveTo(32, 83, 28, 68);
    c.stroke();
    shape(c, 12, 71, 26, 48, 40, 68);
  },
  leaf: (c) => {
    c.beginPath();
    c.moveTo(86, 12);
    c.quadraticCurveTo(24, 12, 20, 52);
    c.quadraticCurveTo(20, 80, 46, 80);
    c.quadraticCurveTo(88, 76, 86, 12);
    c.fill();
    c.save();
    c.globalCompositeOperation = "destination-out";
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(70, 28);
    c.lineTo(24, 78);
    c.stroke();
    c.restore();
    c.lineWidth = 8;
    c.beginPath();
    c.moveTo(27, 74);
    c.lineTo(13, 90);
    c.stroke();
  },
  // A thin moon that holds a dark star.
  moon: (c) => {
    c.beginPath();
    c.arc(46, 50, 39, 0, Math.PI * 2);
    c.fill();
    c.save();
    c.globalCompositeOperation = "destination-out";
    c.beginPath();
    c.arc(59, 44, 32, 0, Math.PI * 2);
    c.fill();
    c.restore();
    shape(c, 62, 25, 67, 40, 82, 45, 67, 50, 62, 65, 57, 50, 42, 45, 57, 40);
  },
};
export function drawFactionEmblem(c: Paint, mark: FactionMark) {
  const emblem = mark.slice("faction-".length) as Emblem;
  c.fillStyle = c.strokeStyle = "#fff";
  if (emblem in OWN) OWN[emblem as Own](c);
  else drawEmblemMask(c, 100, 100, emblem as EmblemId);
}
