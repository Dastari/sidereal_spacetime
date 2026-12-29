/**
 * People of a station who have no shop (#877): guards, dock staff and visitors.
 * They stand or sit where the plan leaves room, always the same ones at the same
 * place. A place on the floor is a body in the way like any furniture, and a
 * taken seat is taken for everybody (`@sidereal/sim/station-posts`).
 *
 * They only look the part: what the station's guards see, warn and shoot at is
 * decided by its cameras and drones (#799). A plan can give somebody eyes and
 * ears for them (`watches`, #876). Of those who ship with the game only the heavies in the port have
 * them.
 */
import nelcynda from "./station-nelcynda-people.v1.json";
import type { NpcManner, NpcReaction } from "./npcs";
import type { StationPlan, StationPoint } from "./station-plan";
import { VISITOR_ROUNDS, type PostRound } from "./station-rounds";
import type { WatchBeat } from "./station-watch";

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
  /** How they meet a player, when it is not left to their manner (#876). */
  reaction?: NpcReaction;
  /** Mates and neighbours look different: a cut and a colour. */
  hair: readonly [style: `hair.${string}`, colour: string];
  /** What they wear: an outfit of `station-wardrobe.ts`, or only their kind of work. */
  clothes: string;
  place:
    | {
        deck: number;
        /** On the station, metres. */
        at: StationPoint;
        /** 0 looks to +Y, counter-clockwise, like a seat. */
        faceDeg: number;
        /** Where people stand who talk with them, when a bar is in between. */
        desk?: StationPoint;
      }
    | { /** `<room>/<piece>-<n>/<place>`, a seat of the plan. */ seat: string };
  /** The post they chat with now and then; it names this one back. */
  mate?: string;
  /** They go from place to place by the clock (#879). `place` is the first stop. */
  round?: PostRound;
  /** What they see and hear, the security of the station knows. */
  watches?: PostWatch;
  /** On a bed or a bench with closed eyes: they see and answer nobody. */
  asleep?: boolean;
  /** Seated at a monitor. During a break the seat stays reserved. */
  cameraDesk?: boolean;
}
export interface PostWatch {
  /** Metres. */
  seesM: number;
  /** Of the whole view, round the way they look, degrees. */
  angleDeg: number;
  /** A noise is heard this near, if walls let it through. 0: only eyes. */
  hearsM: number;
}

/** What a plan says about somebody behind a counter. The rest stays as it ships. */
export interface StationKeeper {
  shopId: string;
  /** From the sourced lists. */
  name?: string;
  bodyType?: StationPost["bodyType"];
  manner?: NpcManner;
  reaction?: NpcReaction;
  hair?: StationPost["hair"];
  clothes?: string;
}
/** The people of a station, kept in a plan that was published in the game (#876). */
export interface StationPeople {
  posts: readonly StationPost[];
  keepers: readonly StationKeeper[];
  /** Patrols of drones. Not there in plans of before they could be changed: `stationBeats`. */
  beats?: readonly WatchBeat[];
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
    id: "camera-desk",
    trade: "watch",
    role: "Camera operator",
    bodyType: "female",
    manner: "brisk",
    hair: ["hair.bun", "#1F1B1E"],
    clothes: SECURITY,
    place: { seat: "hq/chair.desk-1/1" },
    cameraDesk: true,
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
  {
    // Behind the counter, with an eye on the street door.
    id: "store-clerk",
    trade: "dock",
    role: "Store clerk",
    bodyType: "female",
    manner: "dry",
    hair: ["hair.high_ponytail", "#1F1B1E"],
    clothes: MECHANIC,
    place: stands(71.7, 66, 90),
  },
  {
    id: "traffic-1",
    trade: "dock",
    role: "Traffic controller",
    bodyType: "female",
    manner: "brisk",
    hair: ["hair.short_bob", "#5A3A28"],
    clothes: ENGINEER,
    place: { seat: "traffic/chair.desk-5/1" },
    mate: "traffic-2",
  },
  {
    id: "traffic-2",
    trade: "dock",
    role: "Traffic controller",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.short_side", "#8A8D93"],
    clothes: ENGINEER,
    place: { seat: "traffic/chair.desk-6/1" },
    mate: "traffic-1",
  },
  {
    id: "freight-control",
    trade: "dock",
    role: "Freight controller",
    bodyType: "male",
    manner: "grumpy",
    hair: ["hair.crop", "#5A3A28"],
    clothes: ENGINEER,
    place: { seat: "fcontrol/chair.desk-9/1" },
  },
  {
    id: "office-clerk",
    trade: "dock",
    role: "Clerk",
    bodyType: "female",
    manner: "cheerful",
    hair: ["hair.bun", "#5A3A28"],
    clothes: CIVILIAN_F,
    place: { seat: "office/chair.desk-2/1" },
  },
  {
    id: "reactor-operator",
    trade: "dock",
    role: "Reactor operator",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.tousled", "#1F1B1E"],
    clothes: ENGINEER,
    place: { seat: "plant/chair.desk-2/1" },
  },
  {
    id: "air-hand",
    trade: "dock",
    role: "Plant hand",
    bodyType: "female",
    manner: "cheerful",
    hair: ["hair.short_bob", "#743A2A"],
    clothes: ENGINEER,
    place: { seat: "life/chair.desk-2/1" },
  },
  {
    id: "refinery-hand",
    trade: "dock",
    role: "Plant hand",
    bodyType: "male",
    manner: "bored",
    hair: ["hair.crop", "#743A2A"],
    clothes: MECHANIC,
    place: stands(33.6, 75.4, 300, 1),
  },
  {
    id: "factory-hand",
    trade: "dock",
    role: "Plant hand",
    bodyType: "female",
    manner: "brisk",
    hair: ["hair.high_ponytail", "#743A2A"],
    clothes: MECHANIC,
    place: stands(97.6, 49, 20, 1),
  },
  {
    id: "recycling-hand",
    trade: "dock",
    role: "Plant hand",
    bodyType: "male",
    manner: "cheerful",
    hair: ["hair.short_side", "#5A3A28"],
    clothes: MECHANIC,
    place: stands(72.4, 31.8, 180, 1),
  },
  {
    id: "refit-hand",
    trade: "dock",
    role: "Mechanic",
    bodyType: "female",
    manner: "brisk",
    hair: ["hair.bun", "#1F1B1E"],
    clothes: MECHANIC,
    place: stands(184, 36.9, 0),
  },
  {
    id: "parts-hand",
    trade: "dock",
    role: "Mechanic",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.crop", "#2A211C"],
    clothes: MECHANIC,
    place: stands(165.5, 64.3, 180, 1),
  },
  {
    id: "suit-fitter",
    trade: "dock",
    role: "Suit fitter",
    bodyType: "male",
    manner: "cheerful",
    hair: ["hair.tousled", "#743A2A"],
    clothes: ENGINEER,
    place: stands(106, 123.4, -90),
  },
  {
    id: "medic",
    trade: "dock",
    role: "Medic",
    bodyType: "female",
    manner: "gentle",
    hair: ["hair.short_bob", "#1F1B1E"],
    clothes: SCIENTIST,
    place: { seat: "medical/chair.desk-1/1" },
  },
  {
    id: "counter-clerk",
    trade: "dock",
    role: "Clerk",
    bodyType: "male",
    manner: "brisk",
    hair: ["hair.short_side", "#5A3A28"],
    clothes: CIVILIAN,
    place: { seat: "counter/chair.desk-1/1" },
  },
  {
    id: "hotel-host",
    trade: "dock",
    role: "Receptionist",
    bodyType: "female",
    manner: "cheerful",
    hair: ["hair.high_ponytail", "#8A8D93"],
    clothes: CIVILIAN_F,
    place: { seat: "hotel/chair.desk-1/1" },
  },
];
/** The outpost at the wild gate: who works there and who waits for a berth. */
const TUMBE: readonly Omit<StationPost, "planId">[] = [
  {
    id: "fuel-hand",
    trade: "dock",
    role: "Fuel hand",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.short_side", "#1F1B1E"],
    clothes: MECHANIC,
    place: stands(28.5, 21.2, 0),
  },
  {
    id: "plant-hand",
    trade: "dock",
    role: "Plant hand",
    bodyType: "female",
    manner: "grumpy",
    hair: ["hair.bun", "#743A2A"],
    clothes: ENGINEER,
    place: stands(59.8, 8.1, 332),
  },
  {
    // Goes round with what the ships bring, from the pier to the workshop.
    id: "loader",
    trade: "dock",
    role: "Loader",
    bodyType: "female",
    manner: "cheerful",
    hair: ["hair.high_ponytail", "#8A8D93"],
    clothes: MECHANIC,
    place: stands(5.6, 18.8, 180),
  },
  {
    id: "visitor-hall",
    trade: "visitor",
    role: "Visitor",
    bodyType: "male",
    manner: "cheerful",
    hair: ["hair.tousled", "#5A3A28"],
    clothes: CIVILIAN,
    place: { seat: "hall/chair.cafe-2/1" },
  },
  {
    id: "visitor-quay",
    trade: "visitor",
    role: "Visitor",
    bodyType: "female",
    manner: "bored",
    hair: ["hair.short_bob", "#1F1B1E"],
    clothes: CIVILIAN_F,
    place: { seat: "quay/seat.row.3-1/2" },
  },
  {
    // Minds the gauges between the two large tanks.
    id: "tank-hand",
    trade: "dock",
    role: "Fuel hand",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.crop", "#1F1B1E"],
    clothes: MECHANIC,
    place: stands(32.7, 8.3, 180),
  },
];
const PIER_POSTS: StationPost[] = [
  {
    planId: "nelcynda",
    id: "heavy-pier",
    trade: "watch",
    role: "House heavy",
    bodyType: "male",
    manner: "dry",
    hair: ["hair.crop", "#8A8D93"],
    clothes: MECHANIC,
    reaction: "wary",
    place: { deck: 2, at: [44, 80], faceDeg: -45 },
    watches: { seesM: 14, angleDeg: 145, hearsM: 14 },
  },
  {
    planId: "nelcynda",
    id: "pier-desk",
    trade: "dock",
    role: "Pier lookout",
    bodyType: "male",
    manner: "brisk",
    hair: ["hair.short_side", "#1F1B1E"],
    clothes: MECHANIC,
    place: { seat: "pier/chair.desk-1/1" },
    cameraDesk: true,
  },
];
export const STATION_POSTS: readonly StationPost[] = [
  ...KEYSTONE.map((post) => ({ planId: "keystone", ...post })),
  ...TUMBE.map((post) => ({ planId: "tumbe", ...post })),
  ...(nelcynda.posts as unknown as Omit<StationPost, "planId">[]).map(
    (post) => ({ planId: "nelcynda", ...post }),
  ),
  ...PIER_POSTS,
].map(({ planId, ...post }) => {
  const known = VISITOR_ROUNDS.find(
    (round) => round.planId === planId && round.postId === post.id,
  );
  if (!known) return { planId, ...post };
  const { planId: _plan, postId: _post, ...round } = known;
  return { planId, ...post, round };
});
/** The earlier layout has no pier, chair or monitors for these two posts. */
export const NELCYNDA_PEOPLE_V2: StationPeople = {
  posts: STATION_POSTS.filter(
    (post) =>
      post.planId === "nelcynda" && !PIER_POSTS.some((p) => p.id === post.id),
  ),
  keepers: [],
};
const SHIPPED = new Map<string, StationPeople>();
/** The people of a plan: its own list, or the one that ships with the game. */
export function stationPeople({
  id,
  people,
}: Pick<StationPlan, "id" | "people">): StationPeople {
  let own = people ?? SHIPPED.get(id);
  if (!own) {
    const posts = STATION_POSTS.filter((post) => post.planId === id);
    SHIPPED.set(id, (own = { posts, keepers: [] }));
  }
  return own;
}
