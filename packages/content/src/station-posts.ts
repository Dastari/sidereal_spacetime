/**
 * People of a station who have no shop (#877): guards, dock staff and visitors.
 * They stand or sit where the plan leaves room, always the same ones at the same
 * place. A place on the floor is a body in the way like any furniture, and a
 * taken seat is taken for everybody (`@sidereal/sim/station-posts`).
 *
 * They only look the part. What the station's guards see, warn and shoot at is
 * decided by its cameras and drones (#799); nobody here watches for them.
 */
import type { NpcManner } from "./npcs";
import type { StationPlan, StationPoint } from "./station-plan";

export interface StationPost {
  /** Unique in its plan, beside the shops: `npcId(planId, id)` is the person. */
  id: string;
  planId: string;
  trade: "watch" | "dock" | "visitor";
  /** What others call them, and their name until one from the sourced lists. */
  role: string;
  /** From the sourced lists, when the plan gives them one (#876). */
  name?: string;
  bodyType: "male" | "female";
  manner: NpcManner;
  /** Mates and neighbours look different: a cut and a colour. */
  hair: readonly [style: `hair.${string}`, colour: string];
  /** What they wear over the plain body and the deck boots. */
  clothes: string;
  place:
    | {
        deck: number;
        /** On the station, metres. */
        at: StationPoint;
        /** 0 looks to +Y, counter-clockwise, like a seat. */
        faceDeg: number;
      }
    | { /** `<room>/<piece>-<n>/<place>`, a seat of the plan. */ seat: string };
  /** The post they chat with now and then; it names this one back. */
  mate?: string;
}

/** What a plan says about somebody behind a counter. The rest stays as it ships. */
export interface StationKeeper {
  shopId: string;
  /** From the sourced lists. */
  name?: string;
  bodyType?: StationPost["bodyType"];
  manner?: NpcManner;
  hair?: StationPost["hair"];
  clothes?: string;
}
/** The people of a station, kept in a plan that was published in the game (#876). */
export interface StationPeople {
  posts: readonly StationPost[];
  keepers: readonly StationKeeper[];
}

const CIVILIAN = "wardrobe-study-clothing-civilian",
  CIVILIAN_F = "wardrobe-study-clothing-civilian_f",
  ENGINEER = "wardrobe-study-clothing-engineer",
  MECHANIC = "wardrobe-study-clothing-mechanic",
  SCIENTIST = "wardrobe-study-clothing-scientist",
  SECURITY = "wardrobe-study-clothing-security";
const stands = (
  x: number,
  y: number,
  faceDeg: number,
  deck = 2,
): StationPost["place"] => ({ deck, at: [x, y], faceDeg });

const KEYSTONE: readonly Omit<StationPost, "planId">[] = [
  // On both sides of the belt behind the scanner, where the bags come out.
  {
    id: "arrivals-gate",
    trade: "watch",
    role: "Gate guard",
    bodyType: "female",
    manner: "cheerful",
    hair: ["hair.short_bob", "#8A8D93"],
    clothes: SECURITY,
    place: stands(136.2, 101.4, -115),
    mate: "arrivals-baggage",
  },
  {
    id: "arrivals-baggage",
    trade: "watch",
    role: "Baggage guard",
    bodyType: "male",
    manner: "bored",
    hair: ["hair.crop", "#1F1B1E"],
    clothes: SECURITY,
    place: stands(138.9, 101.4, 115),
    mate: "arrivals-gate",
  },
  {
    id: "crew-checkpoint",
    trade: "watch",
    role: "Checkpoint guard",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.tousled", "#743A2A"],
    clothes: SECURITY,
    place: stands(66.4, 83.6, -90),
  },
  {
    id: "cargo-inspector",
    trade: "dock",
    role: "Cargo inspector",
    bodyType: "female",
    manner: "brisk",
    hair: ["hair.bun", "#1F1B1E"],
    clothes: ENGINEER,
    place: stands(77.2, 114.9, 130),
    mate: "cargo-loader",
  },
  {
    id: "cargo-loader",
    trade: "dock",
    role: "Loader",
    bodyType: "male",
    manner: "grumpy",
    hair: ["hair.short_side", "#5A3A28"],
    clothes: MECHANIC,
    place: stands(75.4, 113.4, -50),
    mate: "cargo-inspector",
  },
  {
    id: "berth-steward",
    trade: "dock",
    role: "Berth steward",
    bodyType: "female",
    manner: "gentle",
    hair: ["hair.high_ponytail", "#743A2A"],
    clothes: ENGINEER,
    place: stands(124.5, 133.9, -140),
    mate: "wharf-loader",
  },
  {
    id: "wharf-loader",
    trade: "dock",
    role: "Loader",
    bodyType: "male",
    manner: "grumpy",
    hair: ["hair.crop", "#8A8D93"],
    clothes: MECHANIC,
    place: stands(126.6, 133.9, 140),
    mate: "berth-steward",
  },
  {
    id: "visitor-lounge-1",
    trade: "visitor",
    role: "Visitor",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.short_side", "#1F1B1E"],
    clothes: CIVILIAN,
    place: { seat: "lounge/chair.cafe-1/1" },
    mate: "visitor-lounge-2",
  },
  {
    id: "visitor-lounge-2",
    trade: "visitor",
    role: "Visitor",
    bodyType: "female",
    manner: "bored",
    hair: ["hair.high_ponytail", "#5A3A28"],
    clothes: SCIENTIST,
    place: { seat: "lounge/chair.cafe-3/1" },
    mate: "visitor-lounge-1",
  },
  {
    id: "visitor-atrium",
    trade: "visitor",
    role: "Visitor",
    bodyType: "female",
    manner: "gentle",
    hair: ["hair.bun", "#1F1B1E"],
    clothes: CIVILIAN_F,
    place: { seat: "atrium/bench.2-3/1" },
  },
  {
    id: "visitor-terrace-1",
    trade: "visitor",
    role: "Visitor",
    bodyType: "male",
    manner: "cheerful",
    hair: ["hair.tousled", "#743A2A"],
    clothes: MECHANIC,
    place: { seat: "canteen/chair.cafe-17/1" },
    mate: "visitor-terrace-2",
  },
  {
    id: "visitor-terrace-2",
    trade: "visitor",
    role: "Visitor",
    bodyType: "female",
    manner: "dry",
    hair: ["hair.short_bob", "#1F1B1E"],
    clothes: CIVILIAN_F,
    place: { seat: "canteen/chair.cafe-19/1" },
    mate: "visitor-terrace-1",
  },
  {
    id: "visitor-arrivals",
    trade: "visitor",
    role: "Visitor",
    bodyType: "male",
    manner: "bored",
    hair: ["hair.crop", "#8A8D93"],
    clothes: CIVILIAN,
    place: { seat: "arrivals/seat.row.3-1/2" },
  },
];
export const STATION_POSTS: readonly StationPost[] = KEYSTONE.map((post) => ({
  planId: "keystone",
  ...post,
}));
/** The people of a plan: its own list, or the one that ships with the game. */
export const stationPeople = ({
  id,
  people,
}: Pick<StationPlan, "id" | "people">): StationPeople =>
  people ?? {
    posts: STATION_POSTS.filter((post) => post.planId === id),
    keepers: [],
  };
