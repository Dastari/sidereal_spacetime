/**
 * What each part of a ship is for, in one plain sentence, and the group a player looks for it in.
 * The numbers are those of the part itself, so a better or larger one says so.
 */
import { tractorCapacity } from "./technology";
import { capacitorPulseJ } from "./pulse-power";
import type { ShipComponentDefinition } from "./ship-components";

export const PART_GROUPS = [
  { id: "weapons", name: "Weapons" },
  { id: "shields", name: "Shields and armour" },
  { id: "engines", name: "Engines and fuel" },
  { id: "power", name: "Power" },
  { id: "cooling", name: "Cooling" },
  { id: "cargo", name: "Cargo and tractor beam" },
  { id: "bridge", name: "Bridge and sensors" },
  { id: "crew", name: "Air and crew" },
  { id: "lights", name: "Lights" },
] as const;
export type PartGroupId = (typeof PART_GROUPS)[number]["id"];
export interface PartPurpose {
  group: PartGroupId;
  /** One sentence, for somebody who has never seen the part. */
  does: string;
  /** What a player may type who does not know its name. */
  words: string;
}

type Def = ShipComponentDefinition;
const count = (value: number) =>
  (value >= 100 ? Math.round(value) : Math.round(value * 10) / 10)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/** "800 m", "4.2 km". */
export const distance = (m: number) =>
  m >= 1000 ? `${count(m / 1000)} km` : `${count(m)} m`;
const NUMBERS = "no one two three four five six seven eight nine ten".split(
  " ",
);
const spelled = (n: number) => NUMBERS[n] ?? String(n);
const several = (n: number, one: string) =>
  `${spelled(n)} ${one}${n === 1 ? "" : "s"}`;
const variantOf = (d: Def) => d.id.split(".")[1];

/** Shared by the fitting inspection and the inventory card. */
export function tractorFacts(def: Def): [string, string][] {
  if (def.tool?.kind !== "tractor") return [];
  const { independent, maximum, arcDeg } = tractorCapacity(def);
  const rows: [string, string][] = [["Independent pulls", String(independent)]];
  if (arcDeg) rows.push(["Grouped pulls", `Up to ${maximum} in ${arcDeg}°`]);
  return rows;
}

type Entry = readonly [
  group: PartGroupId,
  does: (d: Def, reach: string) => string,
  words: string,
];
const PURPOSES: Readonly<Record<string, Entry>> = {
  autocannon: [
    "weapons",
    (_d, reach) => `Fast gun for every fight, up to ${reach}.`,
    "gun turret shoot rounds",
  ],
  "laser-cannon": [
    "weapons",
    (d, reach) =>
      `Hits at once and needs no rounds, up to ${reach}.` +
      (capacitorPulseJ(d) ? " Every shot takes a pulse of power." : ""),
    "gun turret shoot beam energy",
  ],
  railgun: [
    "weapons",
    (_d, reach) =>
      `One heavy shot, up to ${reach}. Every shot takes a pulse of power.`,
    "gun turret shoot slug long range",
  ],
  "missile-pod": [
    "weapons",
    (d, reach) =>
      `Fires ${several(d.weapon!.projectilesPerShot, "missile")} at once, up to ${reach}.`,
    "rocket launcher shoot homing",
  ],
  "torpedo-launcher": [
    "weapons",
    (_d, reach) => `Slow, heavy torpedoes against large ships, up to ${reach}.`,
    "rocket missile shoot bomb",
  ],
  "flak-cannon": [
    "weapons",
    (_d, reach) => `Bursts against small craft and missiles, up to ${reach}.`,
    "gun turret shoot anti air fighter",
  ],
  "point-defense": [
    "weapons",
    (_d, reach) => `Shoots down missiles by itself, up to ${reach}.`,
    "gun turret automatic anti missile defence defense",
  ],
  "plasma-turret": [
    "weapons",
    (_d, reach) =>
      `Very strong at short range, up to ${reach}. Gets hot, and every shot takes a pulse of power.`,
    "gun shoot energy",
  ],
  "side-cannon": [
    "weapons",
    (_d, reach) => `Broadside gun. Fires to its own side only, up to ${reach}.`,
    "gun shoot broadside",
  ],
  magazine: [
    "weapons",
    (d) =>
      ({
        missile: "Keeps missiles ready for the missile pods.",
        torpedo: "Keeps torpedoes ready for the launchers.",
      })[variantOf(d)!] ?? "Keeps rounds ready for the guns.",
    "ammo ammunition rounds reload store",
  ],
  "shield-generator": [
    "shields",
    () => "Makes the shield and fills it again after a hit.",
    "protect defence defense",
  ],
  "shield-emitter": [
    "shields",
    () => "Spreads the shield round the hull.",
    "protect defence defense",
  ],
  "armor-plate": [
    "shields",
    () => "A thicker hull. Takes hits before anything behind it does.",
    "armour protect defence defense",
  ],
  "ion-drive": [
    "engines",
    (d) =>
      variantOf(d) === "salvaged"
        ? "Main engine from old parts. Pushes the ship forward."
        : "Main engine. Saves fuel, needs much power.",
    "thruster speed fly push",
  ],
  "thrust-block": [
    "engines",
    () => "Main engine. Answers at once, needs more fuel.",
    "thruster speed fly push rocket",
  ],
  "resonance-drive": [
    "engines",
    () => "Main engine. Runs on power alone, without fuel.",
    "thruster speed fly push",
  ],
  rcs: [
    "engines",
    () => "Turns the ship and moves it sideways.",
    "thruster turn strafe steer",
  ],
  "vtol-thruster": [
    "engines",
    () => "Pushes straight up or down.",
    "thruster lift land hover",
  ],
  "warp-drive": [
    "engines",
    () => "Carries the ship to another place by a jump.",
    "jump hyperspace travel",
  ],
  "fuel-tank": [
    "engines",
    () => "Fuel for the engines and the reactors.",
    "refuel propellant litres",
  ],
  "quantum-tank": [
    "engines",
    () => "Fuel for the jump drive. Nothing else burns it.",
    "refuel hyperspace litres canister",
  ],
  reactor: [
    "power",
    (d) => `Makes up to ${count(d.power.generationKw)} kW for the ship.`,
    "generator energy electricity",
  ],
  "aux-generator": [
    "power",
    (d) =>
      `Spare generator with up to ${count(d.power.generationKw)} kW, for when no reactor runs.`,
    "generator energy electricity backup",
  ],
  "solar-array": [
    "power",
    (d) => `Makes up to ${count(d.power.generationKw)} kW from sunlight.`,
    "panel sun energy electricity",
  ],
  battery: [
    "power",
    () => "Keeps the ship running when the reactors stop.",
    "energy store charge electricity",
  ],
  capacitor: [
    "power",
    () => "Quick store of power for shields and heavy guns.",
    "energy store charge pulse",
  ],
  radiator: [
    "cooling",
    (d) =>
      `Gives up to ${count(d.heat.rejectionKw)} kW of heat away into space.`,
    "heat hot cool temperature",
  ],
  "coolant-pump": [
    "cooling",
    () => "Carries the heat of the machines to the radiators.",
    "heat hot cool temperature",
  ],
  "heat-sink": [
    "cooling",
    () => "Soaks up heat for a while when the radiators cannot keep up.",
    "heat hot cool temperature",
  ],
  "tractor-projector": [
    "cargo",
    (d) => {
      const { independent, maximum, arcDeg } = tractorCapacity(d);
      const extra = arcDeg ? `, or up to ${maximum} in a ${arcDeg}° arc` : "";
      return `Pulls ${several(independent, "load")} at a time${extra}, from up to ${distance(d.tool!.rangeM)} away.`;
    },
    "tractor beam pull grab salvage scrap crate loot collect",
  ],
  "salvage-arm": [
    "cargo",
    (d) => `Cuts wrecks apart, up to ${distance(d.tool!.rangeM)} away.`,
    "wreck scrap grab loot collect crane",
  ],
  "mining-laser": [
    "cargo",
    (d) =>
      `Breaks ore out of asteroids, up to ${distance(d.tool!.rangeM)} away.`,
    "ore rock asteroid dig beam",
  ],
  "drone-bay": [
    "cargo",
    (d) =>
      `Home of ${several(d.tool!.drones, "drone")} to repair the ship or fetch scrap.`,
    "repair scrap salvage crate collect robot",
  ],
  "cargo-door": [
    "cargo",
    (d) =>
      `Opens the hold to the outside, ${Math.round(d.access!.openingWidthM)} m wide.`,
    "gate hold crate load unload scrap",
  ],
  "docking-clamp": [
    "cargo",
    () => "Holds another craft or a container fast to the hull.",
    "dock hold container",
  ],
  airlock: [
    "crew",
    (d) =>
      variantOf(d) === "interior"
        ? "Tight door between two rooms. Keeps the air in."
        : "The way out in a suit, without losing the air.",
    "door exit eva spacewalk outside",
  ],
  hatch: [
    "crew",
    (d) =>
      variantOf(d) === "exterior"
        ? "Emergency way out through the roof."
        : "The way between two decks.",
    "door exit ladder outside",
  ],
  "docking-port": [
    "bridge",
    () => "Joins the ship to a station or another ship, with a way through.",
    "dock collar station door",
  ],
  console: [
    "bridge",
    (d) =>
      ({
        navigation: "You fly the ship from here.",
        command: "Orders for the crew and the fleet.",
        "fire-control": "Aims and fires the guns.",
        sensor: "Reads what the sensors find.",
        engineering: "Switches and repairs for the whole ship.",
      })[variantOf(d)!] ?? "A place to work the ship from.",
    "helm seat chair station fly pilot",
  ],
  "computer-core": [
    "bridge",
    () => "Steers the engines and the guns. Without it nobody can fly.",
    "flight computer brain",
  ],
  "sensor-dish": [
    "bridge",
    (d) => `Finds ships up to ${distance(d.sensor!.rangeM)} away.`,
    "radar scan detect find see",
  ],
  "radar-array": [
    "bridge",
    (d) => `Finds ships all round, up to ${distance(d.sensor!.rangeM)} away.`,
    "sensor scan detect find see",
  ],
  "scanner-mast": [
    "bridge",
    (d) =>
      `Looks closely at what is near: cargo and materials, up to ${distance(d.sensor!.rangeM)} away.`,
    "sensor scan detect find see",
  ],
  "relay-beacon": [
    "bridge",
    () => "Radio over long distances.",
    "communication antenna talk signal",
  ],
  "outside-camera": [
    "bridge",
    () => "Shows the outside on the screens in the ship.",
    "screen video see look",
  ],
  "life-support": [
    "crew",
    (d) =>
      `Makes the air you breathe aboard, enough for ${d.fluids.crewSupported}.`,
    "oxygen breathe o2",
  ],
  "air-filter": [
    "crew",
    () => "Keeps the air clean and moving.",
    "oxygen breathe o2",
  ],
  "oxygen-tank": [
    "crew",
    () => "Air in reserve, for when life support has no power.",
    "breathe o2 emergency",
  ],
  "gravity-unit": [
    "crew",
    () => "Keeps your feet on the floor.",
    "walk float weight",
  ],
  hydroponics: [
    "crew",
    () => "Grows food, and gives a little air.",
    "plants garden oxygen eat",
  ],
  "crew-bunk": [
    "crew",
    (d) =>
      d.crew.berths > 1
        ? `Beds for ${spelled(d.crew.berths)}. You wake up here.`
        : "A bed. You wake up here.",
    "bed sleep respawn cabin",
  ],
  "front-light": [
    "lights",
    () => "Lights up what lies ahead.",
    "lamp headlight dark see",
  ],
  "spot-light": [
    "lights",
    () => "A lamp that follows your view.",
    "lamp searchlight dark see",
  ],
};

/** Undefined for a kind that nobody described. A test holds the catalogue against that. */
export function partPurpose(
  def: Def,
  // The simulation owns shot limits. Never take reach from the raw catalogue.
  traceRange: (weapon: NonNullable<Def["weapon"]>) => number,
): PartPurpose | undefined {
  const entry = PURPOSES[def.kind];
  return (
    entry && {
      group: entry[0],
      does: entry[1](def, def.weapon ? distance(traceRange(def.weapon)) : ""),
      words: entry[2],
    }
  );
}
