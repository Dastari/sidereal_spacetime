import { SALVAGE } from "@sidereal/content/asteroid-fields";
/** Where pirates wait, with which ship, and whom they leave alone (wiki `Design/Features/Proposed/Pirates
 * by Place and Level`). What they do is in `pirate-ships`. */
import {
  BLUEPRINT_SIZE_CLASS_IDS,
  type BlueprintSizeClassId,
} from "@sidereal/content/construction-grammar";
import { DARK_FIELD } from "@sidereal/content/mapped-fields";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { WILD_GATES } from "@sidereal/content/wild-gates";
import { PATROL } from "@sidereal/sim/ship-patrol";

type Fix = { x: number; y: number };

const GREGALE = ACUBENS.map.bodies.find(({ name }) => name === "Gregale")!;
const WILD_GATE = WILD_GATES[1];
/** All figures are a proposal. A base in the first system, where beginners live, spares whoever has not
 * reached a level. */
export const PIRATE_BASES: readonly (Fix & {
  id: string;
  systemId: string;
  prefabId: string;
  /** Its place counts from the middle of this station. */
  station?: string;
  /** Ships with nobody of this level aboard are told so and left alone, unless they shoot first. */
  fromLevel?: number;
  /** So are ships smaller than this, whoever flies them. */
  fromSize?: BlueprintSizeClassId;
  /** One new ship in this time. Not set: `PIRATES.buildMicros`. */
  buildMicros?: bigint;
  /** Personal gear in the wreck. Not set: that of a Jackal. */
  gear?: { level: number; share: number };
})[] = [
  {
    id: "gregale",
    systemId: ACUBENS.id,
    /** The middle of the area it watches: free space behind the ice rocks, with their far half. */
    x: GREGALE.x + 60,
    y: GREGALE.y + 2050,
    prefabId: "rj.s.jackal-plan",
  },
  {
    id: "alisio",
    systemId: ACUBENS.id,
    /** In front of the wild gate at Alisio (#248). Whoever flies straight on out of it has as far to go
     * as from the gate at Gregale. */
    x: WILD_GATE.x + Math.sin(WILD_GATE.heading) * 2250,
    y: WILD_GATE.y - Math.cos(WILD_GATE.heading) * 2250,
    prefabId: "rj.s.jackal-plan",
    fromLevel: 8,
  },
  {
    id: "keystone-ice",
    systemId: HOME_SYSTEM,
    station: "keystone",
    /** The middle of the Keystone ice field, 4.6 km north-west of the station. */
    x: Math.cos(2.375) * 4600,
    y: Math.sin(2.375) * 4600,
    prefabId: "rj.s.jackal-plan",
    fromLevel: 5,
  },
  {
    id: "dark-field",
    systemId: HOME_SYSTEM,
    station: "keystone",
    /** A clearing in the fog, on the side of the dark field that is away from the way to Bise. In its
     * middle the rocks stand too close together for a ship of this size. */
    x: DARK_FIELD.x + 1202,
    y: DARK_FIELD.y - 1202,
    prefabId: "rj.m.marauder-plan",
    fromLevel: 12,
    // A starter ship loses its helm to this one in 18 s, however good its pilot is.
    fromSize: "M",
    buildMicros: 86_400_000_000n,
    gear: {
      level: 15,
      get share() {
        return SALVAGE.heavy;
      },
    },
  },
];

export type PirateBase = (typeof PIRATE_BASES)[number];
/** A base this near to its station is there only while the station sends help. */
export const needsPatrol = ({ station, x, y }: PirateBase) =>
  !!station && Math.hypot(x, y) <= PATROL.reachM;
export const tooSmallFor = (
  { fromSize }: PirateBase,
  size: BlueprintSizeClassId | undefined,
) =>
  !!fromSize &&
  !!size &&
  BLUEPRINT_SIZE_CLASS_IDS.indexOf(size) <
    BLUEPRINT_SIZE_CLASS_IDS.indexOf(fromSize);
