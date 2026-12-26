/** The screens of the hosted stations: where their glass is, and which cameras
 * each one can show. Who may look is decided by the server. */
import { stationCameras, type StationCamera } from "./station-cameras";
import { KEYSTONE_FURNISH } from "./station-furnish";
import { KEYSTONE_PLAN } from "./station-plan";
import { stationGlass } from "./station-screen-glass";
import {
  placeTheme,
  type ScreenShape,
  type ScreenTheme,
} from "./world-screens";

/** `public`: places where anybody may be. `security`: every camera of the station,
 * for its staff and for who got in. */
export type ScreenAccess = "public" | "security";

/** One camera picture on a screen, 0..1 from the top left of the glass. */
export interface ScreenSlot {
  x: number;
  y: number;
  w: number;
  h: number;
  /** What it shows until somebody chooses another camera. */
  camera: string;
  /** The one that people look at: drawn more often. */
  main?: boolean;
  /** Goes through these by itself. */
  cycle?: readonly string[];
  /** Goes through its own as well, until somebody chooses one. */
  choose?: true;
}
/** Somebody may put a camera on it. */
export const canChoose = ({ cycle, choose }: ScreenSlot) => !cycle || !!choose;
/** So long a screen that goes by itself stays with one camera. */
export const SCREEN_CYCLE_MS = 8_000;
/** After this it goes on by itself, when it does so at all. */
export const SCREEN_HOLD_MS = 180_000;
/** From this near somebody switches a screen to another camera, metres. */
export const SCREEN_REACH_M = 5;
/** The camera a slot shows by itself at this moment. */
export const slotCamera = (slot: ScreenSlot, nowMs: number) =>
  slot.cycle?.length
    ? slot.cycle[Math.floor(nowMs / SCREEN_CYCLE_MS) % slot.cycle.length]!
    : slot.camera;
/** The one after it, when the cut is at most this far away. */
export function comingCamera(
  slot: ScreenSlot,
  nowMs: number,
  withinMs: number,
) {
  const next = slotCamera(slot, nowMs + withinMs);
  return next === slotCamera(slot, nowMs) ? undefined : next;
}
export interface StationScreen {
  id: string;
  deck: number;
  room: string;
  /** Middle of the glass over the floor of the deck, station metres. */
  at: readonly [x: number, y: number, z: number];
  facingDeg: number;
  leanDeg: number;
  widthM: number;
  heightM: number;
  pixelsWide: number;
  shape: ScreenShape;
  theme: ScreenTheme;
  /** Hangs on a wall and goes with it when that is cut low. */
  hung: boolean;
  /** From the glass back to that wall. */
  wallM?: number;
  readM: number;
  /** From this near, in the same room, somebody gets its live pictures, metres. */
  seeM: number;
  access: ScreenAccess;
  /** The page of the interface that lies over the picture, with its words. */
  page?: "cameras";
  slots: readonly ScreenSlot[];
}

/** Height over width of a camera picture. */
export const FEED_SHAPE = 9 / 16;

/** Slots in metres of a glass, from its top left; the height follows from the width. */
const slotsOf =
  (widthM: number, heightM: number) =>
  (
    ...slots: (readonly [
      camera: string,
      x: number,
      y: number,
      w: number,
      main?: "main",
    ])[]
  ): ScreenSlot[] =>
    slots.map(([camera, x, y, w, main]) => ({
      camera,
      x: x / widthM,
      y: y / heightM,
      w: w / widthM,
      h: (w * FEED_SHAPE) / heightM,
      ...(main && { main: true }),
    }));

/** What travellers want to see: where they arrive, eat and leave. */
const PLACES = [
  "cam-liner-1",
  "cam-street-2",
  "cam-lounge-1",
  "cam-promw-2",
  "cam-arrivals-2",
];
/** What the watch wants on its large screen: the places where people meet, deal and
 * wait. Each is taken from where no kiosk stands before the lens. */
const ROUNDS = [
  "cam-liner-1",
  "cam-inspect-1",
  "cam-lounge-1",
  "cam-arrivals-2",
  "cam-counter-1",
  "cam-armoury-1",
];
/** The ways through the station. */
const WALKS = ["cam-arrivals-3", "cam-promw-1", "cam-liner-2", "cam-armoury-2"];
const glasses = stationGlass(KEYSTONE_PLAN, KEYSTONE_FURNISH);
/** The glass of a piece of furniture on a wall of Keystone. The first one in that
 * room, or the one that looks this way. */
function hung(
  piece: string,
  room: string,
  facingDeg?: number,
): Omit<
  StationScreen,
  "id" | "pixelsWide" | "readM" | "seeM" | "access" | "slots"
> {
  const glass = glasses.find(
    (g) =>
      g.piece === piece &&
      g.room === room &&
      (facingDeg === undefined || g.facingDeg === facingDeg),
  );
  if (!glass) throw Error(`${room} has no ${piece}`);
  const { deck, at, leanDeg, widthM, heightM, wallM } = glass;
  return {
    ...{ deck, room, at, leanDeg, widthM, heightM, wallM },
    theme: placeTheme(
      KEYSTONE_PLAN,
      KEYSTONE_PLAN.rooms.find((r) => r.id === room),
    ),
    ...{ facingDeg: glass.facingDeg, shape: "flat", hung: true },
  };
}
const HQ_WALL = hung("screen.wall.4", "hq"),
  ATRIUM_BOARD = hung("screen.wall.1", "atrium", 180);
/** One picture on the whole glass, with the page of the interface over it. */
const BRIEFING: Pick<
  StationScreen,
  "readM" | "seeM" | "access" | "page" | "slots"
> = {
  ...{ readM: 5, seeM: 14, access: "public", page: "cameras" },
  slots: [
    {
      ...{ x: 0, y: 0, w: 1, h: 1 },
      ...{ camera: PLACES[0]!, main: true, cycle: PLACES, choose: true },
    },
  ],
};
const KEYSTONE: readonly StationScreen[] = [
  {
    id: "screen-hq-wall",
    ...HQ_WALL,
    pixelsWide: 768,
    ...{ readM: 5, seeM: 14 },
    access: "security",
    slots: slotsOf(HQ_WALL.widthM, HQ_WALL.heightM)(
      // Under the large one there is room for its name.
      [ROUNDS[0]!, 0, 0, 2.7, "main"],
      ["cam-vault-1", 2.76, 0, 1],
      ["cam-security-1", 2.76, 0.608, 1],
      ["cam-cargo-1", 2.76, 1.2175, 1],
    ).map((slot) =>
      slot.main ? { ...slot, cycle: ROUNDS, choose: true as const } : slot,
    ),
  },
  {
    id: "screen-hq-north",
    ...hung("screen.wall.2", "hq"),
    pixelsWide: 512,
    ...{ readM: 5, seeM: 14 },
    access: "security",
    slots: [
      {
        // Its name stands under it.
        ...{ x: 0, y: 0, w: 1, h: 0.83 },
        ...{ camera: WALKS[0]!, main: true, cycle: WALKS, choose: true },
      },
    ],
  },
  {
    id: "screen-atrium-north",
    ...ATRIUM_BOARD,
    pixelsWide: 384,
    ...{ readM: 4, seeM: 12 },
    access: "public",
    slots: slotsOf(
      ATRIUM_BOARD.widthM,
      ATRIUM_BOARD.heightM,
    )([PLACES[0]!, 0, 0, ATRIUM_BOARD.widthM, "main"]).map((slot) => ({
      ...slot,
      cycle: PLACES,
    })),
  },
  {
    id: "screen-ready-brief",
    ...hung("screen.wall.1", "ready"),
    pixelsWide: 512,
    ...BRIEFING,
  },
  {
    id: "screen-council-west",
    ...hung("chart.orbit", "council", 90),
    pixelsWide: 1024,
    ...BRIEFING,
  },
];

const PLANS: Readonly<Record<string, readonly StationScreen[]>> = {
  keystone: KEYSTONE,
};
export const stationScreens = (planId: string): readonly StationScreen[] =>
  PLANS[planId] ?? [];

/** Something painted or lit at this point, in the frame of `at`, lies under the glass
 * of a screen and is not seen any more. */
export function isBehindGlass(
  { at, facingDeg, widthM, heightM }: StationScreen,
  [x, y, z]: readonly [x: number, y: number, z: number],
): boolean {
  const a = (facingDeg * Math.PI) / 180,
    [dx, dy] = [x - at[0], y - at[1]];
  return (
    Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < 0.25 &&
    Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < widthM / 2 &&
    Math.abs(z - at[2]) < heightM / 2
  );
}

/** The cameras that a screen can be switched to. */
export function screenCameras(
  planId: string,
  planRevision: number,
  screen: Pick<StationScreen, "access">,
  isPublic: (roomId: string) => boolean,
): readonly StationCamera[] {
  const all = stationCameras(planId, planRevision);
  return screen.access === "security"
    ? all
    : all.filter(({ room }) => isPublic(room));
}

/** The next camera for the large picture, or the one before. */
export function turnedCamera(
  cameras: readonly { id: string }[],
  now: string,
  step: 1 | -1,
): string | undefined {
  const at = cameras.findIndex(({ id }) => id === now),
    count = cameras.length;
  return cameras[
    at < 0 ? (step > 0 ? 0 : count - 1) : (at + step + count) % count
  ]?.id;
}
