/**
 * The names players read for ship designs (#899). A design's own `name` and hull lettering are part of
 * its checksummed blueprint, so they never change: a new name goes here, under the design's id.
 * A design that is not listed shows its own name. Where names come from: wiki `Design/Names`.
 *
 * One entry covers every version of a ship: `fed.s.wren` is also `fed.s.wren-plan` and `-fleet`.
 */
export const SHIP_NAMES: Readonly<Record<string, string>> = {
  "fed.s.wren": "Teal",
  "fed.m.crest": "Sand Key",
  "fed.l.bastion": "Minots",
  "fed.l.kestrel": "Lapwing",
  "fed.s.sentinel": "Nore",
  "rj.s.jackal": "Snaffler",
  "rj.m.marauder": "High Pad",
  "au.s.lumen": "Telum",
  "ind.m.mule": "Rinsey",
  "cry.m.shard": "Dulcian",
  "cw.s.patrol": "Tipstaff",
};
const newName = (id: string): string | undefined =>
  SHIP_NAMES[id.replace(/-(plan|fleet)$/, "")];

/** The gun platform by the station: its design has one instance, which texts call by name. */
export const GUN_PLATFORM_NAME = SHIP_NAMES["fed.s.sentinel"]!;

/** What a new ship of this design is called. */
export const shipName = (design: { id: string; name: string }) =>
  newName(design.id) ?? design.name;

/** The words painted on the hull. A design whose lettering is empty stays without, and the name that an
 * owner chose stays as it is. */
export function shownMarkings<T extends { name: string; own?: true }>(design: {
  id: string;
  markings: T;
}): T {
  const name = design.markings.own ? undefined : newName(design.id);
  return name && design.markings.name.trim()
    ? { ...design.markings, name: name.toUpperCase() }
    : design.markings;
}
