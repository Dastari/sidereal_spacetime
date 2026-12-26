/** Puts versions, sizes and recolours of one thing into one row of the table. */
import { MACHINE } from "./folders";
import type { Row } from "./list";

const words = (id: string) => {
  const text = id
    .replace(/^(item|prop|epic|legend|armor|wear)\./, "")
    .replace(/[._-]+/g, " ")
    .trim();
  return text[0]!.toUpperCase() + text.slice(1);
};
/** First match wins: pattern, family, name. */
type Rule = readonly [RegExp, string, string];
const STATION: Rule[] = [
  [
    /^decal\.(char|text)/,
    "decal.letters",
    "Printed letters and words on the hull",
  ],
  [/^decal\./, "decal.marks", "Printed stripes, stains and arrows on the hull"],
  [
    /^facade\.(room|people|lounge|cabin|fans)/,
    "facade.behind-glass",
    "Rooms seen through the outer glass",
  ],
  [
    /^facade\.(glass|grid|bay|sill|corner\.glass)/,
    "facade.glass",
    "Outer glass walls",
  ],
  [
    /^facade\.(gate|mouth)/,
    "facade.gate",
    "Outer wall around airlocks and bays",
  ],
  [/^facade\.keel/, "facade.keel", "Outer wall, underside"],
  [
    /^facade\.(pipes|tanks|boxes|louvre)/,
    "facade.service",
    "Outer wall with pipes and tanks",
  ],
  [
    /^facade\.(badge|code|crest|frieze)/,
    "facade.marks",
    "Outer wall signs and crests",
  ],
  [/^facade\./, "facade.wall", "Outer wall plates, pylons and cornices"],
  [
    /^hull\.(lip|emitter|number|corner)/,
    "hull.edge",
    "Hull edges, lamps and numbers",
  ],
  [/^hull\./, "hull.panels", "First outer wall panels"],
  [/^roof\.armour/, "roof.armour", "Roof armour plates"],
  [/^roof\.(street|deck|walk|ridge)/, "roof.street", "Roof walkways"],
  [/^roof\.mount/, "roof.mount", "Roof weapon mounts"],
  [
    /^roof\.(landmark|dome)/,
    "roof.landmark",
    "Roof landmarks: dish, garden, turbine, dome",
  ],
  [/^roof\.bay/, "roof.bay", "Roof of the bays"],
  [/^roof\.(glass|skylight)/, "roof.glass", "Roof windows"],
  [/^roof\./, "roof.machines", "Roof machines: coolers, tanks, houses, vents"],
  [/^face\.(wall|rib|jamb|low|tall|case)/, "face.wall", "Inside walls"],
  [/^face\.(window|glass)/, "face.window", "Inside windows"],
  [/^face\.portal/, "face.portal", "Door frames"],
  [/^leaf\./, "leaf", "Door leaves"],
  [/^(post|rail)\./, "rail", "Posts and railings"],
  [/^bay\./, "bay", "Wall bays: power, screens, pipes, fire"],
  [/^floor\.(deck|edge|field)/, "floor.deck", "Floor plates"],
  [/^floor\.hangar/, "floor.hangar", "Hangar floor"],
  [/^floor\.works/, "floor.works", "Works floor"],
  [/^floor\.medical/, "floor.medical", "Medical floor"],
  [/^floor\.mark/, "floor.mark", "Floor stripes and hazard marks"],
  [/^floor\./, "floor.runs", "Floor grates, glass, hatches and garden"],
  [/^(lift|cab|hoist)\./, "lift", "Lifts and hoists"],
  [/^(stair|airlock)\./, "stair", "Stairs and airlock sides"],
  [
    /^dock\.(cargo|tractor|approach)/,
    "dock.cargo",
    "Cargo bay gate and tractor arms",
  ],
  [/^dock\./, "dock", "Berths: tubes, clamps, gates, buoys"],
  [
    /^(joint|truss|platform|aerial|sign)\./,
    "arms",
    "Joints, trusses, platforms and aerials",
  ],
  [/^(edge|desk)\./, "edge", "Deck edges and desk fronts"],
  [
    /^(service|tray|riser|plinth|breaker|battery)\b/,
    "service",
    "Pipe and cable runs, plinths, racks",
  ],
];
const FURNITURE: Rule[] = [
  [/^crate\.(s|m|l|store)$/, "crate", "Crates"],
  [/^crate\.stack/, "crate.stack", "Stacked crates"],
  [/^cover\./, "cover", "Range cover"],
  [/^hero\./, "hero", "Information counter"],
  [/^till\./, "till", "Shop counter"],
  [/^bar\.(mid|end|turn)/, "bar", "Bar counter"],
  [/^bar\.(back|taps|case)/, "bar.back", "Bar back wall, taps and case"],
  [/^top\./, "top", "Things on counters"],
  [/^good\./, "good", "Shop goods"],
  [/^fill\./, "fill", "Filled shelves"],
  [/^plant\./, "plant", "Plants"],
  [/^planter\./, "planter", "Planters"],
  [/^tree\./, "tree", "Trees"],
  [/^rug\./, "rug", "Rugs"],
  [/^seat\.row/, "seat.row", "Seat rows"],
  [/^kitchen\./, "kitchen", "Kitchen"],
  [/^tank\./, "tank", "Tanks"],
  [/^pipe\./, "pipe", "Pipes"],
  [/^stand\.(part|plinth)/, "stand", "Show stands"],
  [/^gantry/, "gantry", "Gantries"],
  [/^barrel/, "barrel", "Barrels"],
  [/^vend\./, "vend", "Vending machines"],
  [
    /^(rail\.target|frame\.(target|wall)|range\.|deck\.test|leg\.test|stair\.test)/,
    "range",
    "Shooting range",
  ],
  [/^(gate|scan)\./, "gate.scan", "Security gates and scanners"],
  [/^console\./, "console", "Control desks"],
  [/^screen\.wall/, "screen.wall", "Wall screens"],
  [/^shelf/, "shelf", "Shelves"],
  [/^desk\./, "desk", "Desks"],
  [/^divider/, "divider", "Low room dividers"],
  [/^toilet\./, "toilet", "Toilets"],
  [/^laundry/, "laundry", "Washing machines"],
  [/^cart\.linen/, "cart.linen", "Linen cart"],
  [/^hooks/, "hooks", "Coat hooks"],
  [
    /^rack\.(shoes|luggage|evidence|duty)/,
    "rack.room",
    "Racks for shoes, luggage, evidence and duty gear",
  ],
  [/^bag\.case/, "bag.case", "Travel case"],
  [/^cooler/, "cooler", "Water cooler"],
  [/^(board|mug\.wall)/, "board", "Wall boards"],
  [/^cell\.(open|side)/, "cell.side", "Cell bars and open cell door"],
  [/^bunk\.cell/, "bunk.cell", "Cell bunk"],
  [/^fence/, "fence", "Wire fence and gate"],
  [/^camera\.stand/, "camera.stand", "Camera on a stand"],
  [/^lectern/, "lectern", "Lectern"],
];
const SHIP: Rule[] = [
  [/^bow\./, "kit.bow", "Curved noses"],
  [/^canopy\.nav/, "kit.nav", "Navigation lights"],
  [/^canopy\./, "kit.canopy", "Cockpit windows"],
  [/^cas\./, "kit.casing", "Hull wall inserts: pipes, vents, lights"],
  [
    /^(hull|shell|shellwall|face|post|rim|win)\./,
    "kit.hull",
    "Outer walls, first kit",
  ],
  [/^roof\./, "kit.roof", "Roof plates and roof boxes, first kit"],
  [/^int\.(floor|floorpart|edge)/, "kit.floor", "Floors, first kit"],
  [/^int\.door/, "kit.door", "Inside doors"],
  [/^int\./, "kit.inside", "Posts and wall fixtures"],
  [/^ext\.airlock/, "kit.airlock", "Outer airlock"],
  [/^mount\./, "kit.mount", "Weapon mounts"],
  [/^deco\./, "kit.deco", "Faction antennas, spikes and crystals"],
];
const TEMPLATE: Rule[] = [
  [/^floor\./, "ship.floor", "Ship floor plates"],
  [
    /^roof\.square\.(?!plate|grate|light|accent)/,
    "ship.roof.box",
    "Ship roof boxes",
  ],
  [/^roof\./, "ship.roof", "Ship roof plates"],
  [/^hull\./, "ship.hull", "Ship outer walls"],
  [/^(wall|post|beam)\./, "ship.wall", "Ship inside walls and posts"],
  [/^canopy\./, "ship.canopy", "Ship cockpit window"],
];
const WAYFARER: Rule[] = [
  [/^(dorsal:)?unique\.LIVERY/, "wayfarer.livery", "Wayfarer lettering"],
  [/^dorsal:roof/, "wayfarer.roof", "Wayfarer roof"],
  [/^dorsal:/, "wayfarer.hull.outside", "Wayfarer hull from outside"],
  [/^floor\./, "wayfarer.floor", "Wayfarer floor"],
  [/^int\./, "wayfarer.wall", "Wayfarer inside walls"],
  [/^unique\.BOW/, "wayfarer.bow", "Wayfarer nose"],
  [/^(hull|engine|unique)\./, "wayfarer.hull", "Wayfarer hull and engine pods"],
];
const apply = (rules: Rule[], id: string) => {
  const hit = rules.find(([pattern]) => pattern.test(id));
  return hit && { family: hit[1], title: hit[2] };
};
const FACTION: Record<string, string> = {
  aegis: "Kossol Naval",
  aurelian: "Hamal Synod",
  corsair: "Scroby Salvage",
  covert: "Covert faction",
  crystalline: "Vitreous Nonet",
  federation: "Orion Crest",
  helix: "Astrarium Research",
  industrial: "Windarra Industrial",
  riftjack: "Riftjack Raiders",
  security: "Common Watch",
  umbra: "Almonde Syndicate",
  verdant: "Dufflin Logistics",
};

export function familyOf(row: Row): { family: string; title: string } {
  const { id, kind, source } = row;
  if (kind === "Station structure")
    return apply(STATION, id) ?? { family: id, title: words(id) };
  if (id.startsWith(MACHINE)) {
    const name = id.slice(MACHINE.length).split(".")[0]!;
    return { family: `system.${name}`, title: words(`system.${name}`) };
  }
  if (kind === "Station furniture" && !source.startsWith("crew"))
    return (
      apply(FURNITURE, id) ?? {
        family: id.replace(/(\.\d+)+$/, ""),
        title: words(id.replace(/(\.\d+)+$/, "")),
      }
    );
  if (source === "fleet" && kind === "Ship structure")
    return id.startsWith("bow")
      ? { family: "fleet.bow", title: "Nose windows" }
      : id.startsWith("dorsal")
        ? {
            family: "fleet.roof",
            title: "Roof boxes, rails and hatches of ships",
          }
        : { family: "fleet.passage", title: "Airlock passage and seal" };
  if (source === "ship-kit/r002")
    return apply(SHIP, id) ?? { family: "kit." + id, title: words(id) };
  if (source === "template-authored-r001") return apply(TEMPLATE, id)!;
  if (/^wayfarer-(authored|dorsal)/.test(source) && !id.startsWith("prop."))
    return (
      apply(WAYFARER, id) ?? {
        family: "wayfarer.other",
        title: "Wayfarer, other pieces",
      }
    );
  if (id.startsWith("prop.")) {
    const name = id
      .split(".")
      .slice(2)
      .join(".")
      .replace(/\+.*$/, "")
      .replace(/_(small|large|low|white|blue|lit|[a-d])$/, "");
    return { family: "ship." + name, title: words(name) };
  }
  if (source.startsWith("construction") || source.startsWith("assembly"))
    return { family: "first-ships", title: "Pieces of the first ships" };
  if (source === "ship-study/template-lod-r001")
    return {
      family: "template.far",
      title: "Ship pieces for a distance, not published",
    };
  if (kind === "Ship parts") {
    if (source.endsWith("r005"))
      return {
        family: "second-parts",
        title: "Second models of ship parts, never published",
      };
    if (id.startsWith("first:"))
      return { family: "first-parts", title: "First models of ship parts" };
    const name = id
      .split("/")
      .pop()!
      .replace(/\.(sm|md|lg|xl|2m|4m|6m)$/, "");
    return { family: name, title: words(name) };
  }
  if (source === "ship-objects/r002")
    return {
      family: "second-furniture",
      title: "Second models of the first ship furniture, never published",
    };
  if (kind === "Doors and lifts")
    return {
      family: source,
      title: words(source.split("/").at(-2)!) + " doors",
    };
  if (id.startsWith("stock."))
    return { family: "stock", title: "Goods on the belts" };
  if (kind === "Machines and belts" && id.startsWith("belt.")) {
    const name = id
      .replace(/^belt\./, "")
      .replace(/\.(wide|base|shaft|top|plate)$/, "")
      .replace(/-(left|right|up|down|in|out)$/, "");
    return {
      family: "belt." + name,
      title: "Belt: " + name.replace(/-/g, " "),
    };
  }
  if (source === "factory/industry")
    return {
      family: "machine." + id.split("/")[0],
      title: words(id.split("/")[0]!),
    };
  if (/^cargo-(crate|tank)/.test(id))
    return {
      family: id.startsWith("cargo-crate") ? "cargo-crate" : "cargo-tank",
      title: id.startsWith("cargo-crate") ? "Freight cases" : "Freight tanks",
    };
  if (kind === "Guns and items") {
    const own = /^item\.unique_([a-z]+)_/.exec(id);
    if (own)
      return {
        family: "unique." + own[1],
        title: `Unique guns: ${FACTION[own[1]!] ?? own[1]}`,
      };
    if (source === "equipment/skill-gear")
      return { family: "skill-gear", title: "Gear of the skills" };
    if (/^item\.mag_|^item\.pack_scatter/.test(id))
      return { family: "hand-ammo", title: "Hand gun magazines" };
    if (/^item\.(ship_|ammo_box)/.test(id))
      return { family: "ship-ammo", title: "Ship ammunition" };
    if (/_(ore|ingot|cathode)$/.test(id))
      return { family: "metal-goods", title: "Ore and ingots" };
    if (/^item\.part_/.test(id))
      return { family: "repair-goods", title: "Repair and drone parts" };
    return { family: id, title: row.name ?? words(id) };
  }
  if (source.startsWith("arsenal:") || kind === "Clothing") {
    const [, name = "", quality = ""] = source.startsWith("arsenal:")
      ? source.split(":")
      : [];
    if (id.endsWith(".covert") || name.startsWith("carbon"))
      return {
        family: "gear.covert",
        title: "Covert faction clothing and armour",
      };
    if (id.endsWith(".security") || name.startsWith("watch"))
      return {
        family: "gear.watch",
        title: "Common Watch clothing and armour",
      };
    if (Object.values(FACTION).includes(name))
      return { family: "gear.signatures", title: "Faction Uniques to wear" };
    if (quality === "epic" || quality === "legendary")
      return {
        family: "gear." + name.toLowerCase().replace(/ /g, "-"),
        title: `${name} (${quality} set)`,
      };
    const design =
      name ||
      (/^uniform\.([a-z]+)\.(common|uncommon|rare|superior)$/.exec(id)?.[1] ??
        "");
    if (design) {
      const base = design.replace(/_(beret|kilt)$/, "");
      return { family: "gear." + base, title: `${words(base)} (four marks)` };
    }
    return { family: "uniforms", title: "Uniforms of the first crew" };
  }
  if (kind === "Crew bodies")
    return id === "crew.body"
      ? { family: "body", title: "Bodies, hands and heads" }
      : source === "study:face"
        ? { family: "faces", title: "Faces" }
        : {
            family: "first-crew",
            title: "Bodies, heads and gear before the study",
          };
  if (kind === "Hair and beards")
    return id.includes("beard") ||
      id.includes("facial") ||
      id.startsWith("groom")
      ? { family: "beards", title: "Beards and brows" }
      : { family: "hair", title: "Hair styles" };
  if (id.startsWith("belt."))
    return { family: "crew.belt", title: "First crew: belts" };
  if (kind === "Armour and gear")
    return {
      family: "crew." + source.split(":")[1],
      title: `First crew: ${source.split(":")[1]!.replace("_acc", " wear")}`,
    };
  return { family: id, title: row.name ?? words(id) };
}
