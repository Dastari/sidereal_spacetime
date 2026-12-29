import { UNIQUE_FACTIONS, type UniqueFaction } from "./faction-uniques";

/**
 * How a case or a tank looks beyond its size: the colours of its enamel, and the company it belongs to.
 * Both follow from its id, so it looks the same to everybody and wherever it goes. Nothing depends on
 * them, and they are never the colours of the ship around it.
 */
export interface FreightLivery {
  name: string;
  enamel: string;
  second: string;
  /** Prints on the enamel, and on the second colour. */
  ink: string;
  inkOnSecond: string;
}
const DARK = "#0c1120",
  PALE = "#f4f6f8";
const livery = (name: string, enamel: string, ink: string): FreightLivery => ({
  ...{ name, enamel, second: PALE, ink, inkOnSecond: DARK },
});
export const FREIGHT_LIVERIES: readonly FreightLivery[] = [
  livery("Yellow", "#ffb300", DARK),
  livery("Red", "#d4101f", PALE),
  {
    ...{ name: "White", enamel: PALE, second: "#d4101f" },
    ...{ ink: DARK, inkOnSecond: PALE },
  },
  livery("Green", "#0a9a46", PALE),
];
/** Who sends freight around. Their marks stand in this order on the sheet of prints. */
export const FREIGHT_COMPANIES = [
  "federation",
  "industrial",
  "aegis",
  "helix",
  "corsair",
  "verdant",
  "aurelian",
  "crystalline",
] as const satisfies readonly UniqueFaction[];
export const freightCompanyName = (company: number) =>
  UNIQUE_FACTIONS[FREIGHT_COMPANIES[company]!].name;

export interface FreightLook {
  livery: number;
  company: number;
}
/** The look of the case with this id. */
export function freightLook(id: string): FreightLook {
  let n = 2166136261;
  for (let i = 0; i < id.length; i++)
    n = Math.imul(n ^ id.charCodeAt(i), 16777619);
  n = Math.imul(n ^ (n >>> 15), 2246822507);
  n = (n ^ (n >>> 13)) >>> 0;
  return {
    livery: n % FREIGHT_LIVERIES.length,
    company: Math.floor(n / 64) % FREIGHT_COMPANIES.length,
  };
}
/** Paint for the icon of a case (`gear-paint`): its enamel and its second colour. */
export function freightIconPaint(id: string) {
  const { enamel, second } = FREIGHT_LIVERIES[freightLook(id).livery]!;
  return `${enamel}/${second}`;
}
