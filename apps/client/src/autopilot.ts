import { gameplayIntent } from "@sidereal/canvas-ui";
import { DIRECTIONS } from "./flight-controls";
import type { ContextNotice } from "@sidereal/canvas-ui";
import {
  metres,
  type DockingPanelState,
} from "@sidereal/canvas-ui/docking-panel";
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  NOBODY_FLIES,
  routeSeconds,
  type RouteStage,
} from "@sidereal/sim/autopilot";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";

type Fix = { x: number; y: number };
/** The ship's own order as everybody aboard sees it (`own_ship_autopilot`). */
export type ShipOrder = {
  active: boolean;
  goalX: number;
  goalY: number;
  stage: string;
  reason: string;
};
/** Stages beside those of a flight to a point: into a berth or out of it, and to a stop. */
type OwnStage = "Docking" | "Undocking" | "Waiting" | "Queueing" | "Stopping";
/** Routine stops do not count as a failure in the flight panel. */
const QUIET = ["Stopped", "Manual control", "Docked", NOBODY_FLIES];
/** It ended because it did what it was asked to. */
const DONE: Record<string, string> = {
  Arrived: "The ship has stopped.",
  "Clear of the station": "The pilot has the ship.",
};
/** So long the flight panel says why the autopilot gave up. */
const TOLD_MS = 20_000;
/** How long the helm trusts its own command before the server has answered it. */
const ANSWER_MS = 3000;

/** Whoever comes so near by hand has reached the mark. */
const REACH_M = 250;
/** A jump lands two to five kilometres beside its goal, and a longer step than this is a jump. */
const JUMP_STEP_M = 5000,
  JUMP_REACH_M = 6000;
/** How near the way from `a` to `b` comes to `p`: a fast ship may pass between two readings. */
function passes(p: Fix, a: Fix, b: Fix) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    long = dx * dx + dy * dy,
    t = long
      ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long))
      : 0;
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
}

/** The mark on this player's chart, and the order the server flies. The server steers; the helm
 * only starts, changes and stops it. */
export function createAutopilot(now = () => performance.now()) {
  let mark: (Fix & { scope: string }) | undefined,
    order: ShipOrder | undefined,
    scope = "",
    /** The ship at the last reading, and how near it has to come to the mark. */
    seen: Fix | undefined,
    reachM = 0,
    gaveUp: { why: string; at: number } | undefined,
    asked:
      { on: boolean; at: number; before: ShipOrder | undefined } | undefined;
  const waiting = () =>
    asked && now() - asked.at < ANSWER_MS ? asked : undefined;
  return {
    /** Every new state from the server. */
    follow(nextScope: string, next: ShipOrder | undefined, ship?: Fix) {
      // There: the mark has done its work, and would only point back at this place.
      if (
        order?.active &&
        next?.reason === "Arrived" &&
        !next.active &&
        mark &&
        Math.hypot(mark.x - next.goalX, mark.y - next.goalY) < 1
      )
        mark = undefined;
      const from = nextScope === scope ? seen : undefined;
      seen = ship && { x: ship.x, y: ship.y };
      // By hand, too. While the server flies, it says itself when the ship is there.
      if (ship && mark?.scope === nextScope && !next?.active && !waiting()) {
        const away = Math.hypot(mark.x - ship.x, mark.y - ship.y),
          jumped =
            !!from &&
            Math.hypot(ship.x - from.x, ship.y - from.y) > JUMP_STEP_M;
        // A mark set close by must not be gone at once.
        reachM ||= Math.min(REACH_M, away / 2);
        if (
          jumped
            ? away <= JUMP_REACH_M
            : passes(mark, from ?? ship, ship) <= reachM
        )
          mark = undefined;
      }
      if (next?.active || nextScope !== scope) gaveUp = undefined;
      else if (
        order?.active &&
        next?.reason &&
        !QUIET.includes(next.reason) &&
        !DONE[next.reason]
      )
        gaveUp = { why: next.reason, at: now() };
      scope = nextScope;
      order = next;
      // The server may stop beside something solid: the mark goes to where the ship goes.
      if (
        asked?.on &&
        mark &&
        next?.active &&
        (next.goalX !== asked.before?.goalX ||
          next.goalY !== asked.before.goalY) &&
        !/^(Docking|Undocking|Waiting)$/.test(next.stage)
      )
        mark = { scope: mark.scope, x: next.goalX, y: next.goalY };
      // Another row than the one we saw when asking: that is the answer.
      if (asked && next !== asked.before && !!next?.active === asked.on)
        asked = undefined;
    },
    /** The ship flies by itself, or was just told to. */
    get active() {
      return waiting()?.on ?? !!order?.active;
    },
    /** A real order from another helm supersedes this tab's old cruise. The
     * automatic brake while the lease was absent is not a new destination. */
    get ordered() {
      return (
        waiting()?.on ?? (!!order?.active && order.reason !== NOBODY_FLIES)
      );
    },
    /** Why it gave up, for the flight panel, for a while. */
    get gaveUp() {
      return gaveUp && now() - gaveUp.at < TOLD_MS ? gaveUp.why : undefined;
    },
    get stage(): RouteStage | OwnStage | undefined {
      if (!this.active) return undefined;
      return order?.active
        ? (order.stage as RouteStage | OwnStage)
        : "Aligning";
    },
    /** The running goal, or this player's own mark. */
    get waypoint(): (Fix & { scope: string }) | undefined {
      return order?.active && !waiting()
        ? { scope, x: order.goalX, y: order.goalY }
        : mark;
    },
    set(at: string, point: Fix | undefined) {
      reachM = 0;
      mark =
        point &&
        [point.x, point.y].every(
          (x) => Number.isFinite(x) && Math.abs(x) <= 1e9,
        )
          ? { scope: at, x: point.x, y: point.y }
          : undefined;
    },
    asked(on: boolean) {
      asked = { on, at: now(), before: order };
    },
    /** The server said no: show what is really so. */
    refused() {
      asked = undefined;
    },
  };
}

/** A goal this close to a station or gate is called by its name. A course to a station stops 1 km
 * before its hull; the points of a patrol lie at 1.5 km and are not the station. */
const NEAR_PLACE_M = 1300;
/** Short duration shared by the helm and the map. */
export function formatEta(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 90) return `${Math.max(5, Math.ceil(seconds / 5) * 5)} s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60),
    m = mins % 60;
  return m && h < 10 ? `${h} h ${m} min` : `${h} h`;
}
export function timeLeft(seconds: number) {
  const text = formatEta(seconds);
  return text ? `${text} left` : "";
}
export interface ShipRoute {
  /** The place by its name. */
  readonly goal: string;
  /** The time left, or what the ship does there. */
  readonly left?: string;
  /** How much of the way is done, 0 to 1. It moves together with the time left. */
  readonly progress?: number;
}
/** For everybody aboard: where the ship flies by itself, and how long still. */
export function createShipRoute() {
  let way: { goal: string; total: number; at?: ShipRoute } | undefined;
  return (
    order: ShipOrder,
    ship: Fix,
    /** `reachM`: only a goal so near is about this place. */
    places: readonly (Fix & { name: string; reachM?: number })[],
    envelope: FlightEnvelope | undefined,
    inField: boolean,
  ): ShipRoute => {
    if (order.stage === "Stopping") return { goal: "Stopping" };
    if (
      order.stage === "Queueing" ||
      (order.stage === "Waiting" && order.reason)
    )
      return { goal: order.reason || "Waiting for a turn" };
    const distance = (at: Fix) =>
        Math.hypot(at.x - order.goalX, at.y - order.goalY),
      place = places
        .filter((at) => distance(at) <= (at.reachM ?? NEAR_PLACE_M))
        .sort((a, b) => distance(a) - distance(b))[0]?.name;
    if (/^(Docking|Undocking|Waiting)$/.test(order.stage))
      return place ? { goal: place, left: order.stage } : { goal: order.stage };
    const key = `${order.goalX} ${order.goalY}`,
      far = Math.max(0, distance(ship)),
      goal = place ?? "Waypoint",
      left =
        (envelope && timeLeft(routeSeconds(far, envelope, inField))) ||
        undefined;
    if (way?.goal !== key) way = { goal: key, total: far };
    way.total = Math.max(way.total, far);
    // The bar steps with the words, so it costs no paint of its own.
    if (way.at?.goal !== goal || way.at.left !== left)
      way.at = {
        ...{ goal, left },
        progress: left && way.total > 0 ? 1 - far / way.total : undefined,
      };
    return way.at;
  };
}
/** The same in one row of words. A narrow screen cuts its end: that is the name, never the time. */
export const routeLine = ({ goal, left }: ShipRoute) =>
  [left, goal].filter(Boolean).join(" · ");

/** The helm's time left or travel stage for the map, without the trailing "left". */
export function shortRouteEta(
  route: ShipRoute,
  stage?: string,
): string | undefined {
  if (route.left) return route.left.replace(/ left$/, "");
  if (
    stage === "Stopping" ||
    stage === "Queueing" ||
    stage === "Docking" ||
    stage === "Undocking" ||
    stage === "Waiting"
  )
    return route.goal;
  return undefined;
}

export type ShipMotionSample = Fix & {
  vx: number;
  vy: number;
  heading: number;
};

/** Real speed closing toward `goal`. In supercruise the ship's motion lies in the field speed along heading. */
export function closingSpeed(
  ship: ShipMotionSample,
  goal: Fix,
  transit?: { speed: number },
) {
  const dx = goal.x - ship.x,
    dy = goal.y - ship.y,
    distance = Math.hypot(dx, dy);
  if (!Number.isFinite(distance) || distance < 1)
    return { distance: 0, closing: 0, speed: 0 };
  const vx =
      transit && transit.speed > 0
        ? -Math.sin(ship.heading) * transit.speed
        : ship.vx,
    vy =
      transit && transit.speed > 0
        ? Math.cos(ship.heading) * transit.speed
        : ship.vy,
    speed = Math.hypot(vx, vy),
    closing = (vx * dx + vy * dy) / distance;
  return { distance, closing, speed };
}

/** Steady travel ETA for the tactical map: shares the helm's route for autopilot and jumps,
 * and computes manual ETA from real closing speed (hidden when standing or turning away). */
export function createWaypointEta(now = () => performance.now()) {
  let held:
    | {
        key: string;
        at: number;
        seconds: number;
        text: string;
        pending?: { text: string; since: number };
      }
    | undefined;
  return (opts: {
    waypoint?: Fix;
    ship?: ShipMotionSample;
    shipRoute?: ShipRoute;
    active?: boolean;
    stage?: string;
    envelope?: FlightEnvelope;
    transit?: { speed: number; ending?: string };
    jumpStatus?: string;
    onStation?: boolean;
  }): string | undefined => {
    const {
      waypoint,
      ship,
      shipRoute,
      active,
      stage,
      envelope,
      transit,
      jumpStatus,
      onStation,
    } = opts;
    if (!waypoint || !ship || onStation) {
      held = undefined;
      return undefined;
    }
    if (jumpStatus) {
      held = undefined;
      return jumpStatus;
    }
    if (shipRoute) {
      held = undefined;
      return shortRouteEta(shipRoute, stage);
    }
    if (active) {
      held = undefined;
      if (!envelope) return undefined;
      const far = Math.hypot(waypoint.x - ship.x, waypoint.y - ship.y);
      return formatEta(routeSeconds(far, envelope, !!transit)) || undefined;
    }
    const { distance, closing, speed } = closingSpeed(ship, waypoint, transit);
    const key = `${waypoint.x},${waypoint.y}|${transit ? "sc" : "man"}`;
    const wasClosing = held?.key === key;
    const minClosing = wasClosing ? 1 : 1.5,
      minCos = wasClosing ? 0.22 : 0.28;
    if (
      distance < 1 ||
      !(speed > 0) ||
      closing < minClosing ||
      closing / speed < minCos
    ) {
      held = undefined;
      return undefined;
    }
    const seconds = distance / closing,
      next = formatEta(seconds);
    if (!next) {
      held = undefined;
      return undefined;
    }
    const t = now();
    if (!held || held.key !== key) {
      held = { key, at: t, seconds, text: next };
      return next;
    }
    if (t - held.at < 1000) return held.text;
    if (next === held.text) {
      held = { key, at: t, seconds, text: next };
      return held.text;
    }
    const band = Math.min(seconds, held.seconds) < 90 ? 1.5 : 10;
    const pending =
      held.pending?.text === next ? held.pending : { text: next, since: t };
    if (Math.abs(seconds - held.seconds) >= band || t - pending.since >= 2000) {
      held = { key, at: t, seconds, text: next };
      return next;
    }
    held = { ...held, at: t, pending };
    return held.text;
  };
}
/** A station near enough to ask for a berth, and none asked for yet. */
type Port = Pick<
  DockingPanelState,
  "station" | "rangeM" | "phase" | "tooFar" | "refusal"
>;
/** The ship stops a kilometre away, where the station is often outside the picture. */
const atPort = (port: Port | undefined) =>
  port && !port.phase && !port.tooFar && !port.refusal
    ? `${nameText(port.station)} is ${metres(port.rangeM)} away. Select it and ask for a berth.`
    : undefined;
/** For everybody aboard: hits during the flight, and why it ended. */
export function createAutopilotNotice() {
  let shipId: string | undefined,
    flying = false,
    ended = "",
    news = "";
  return (
    ship: string | undefined,
    order: (ShipOrder & { struckUntilMicros: bigint }) | undefined,
    nowMs = Date.now(),
    /** This player sits at the helm: the ship brakes because no key is pressed, not for want of a pilot. */
    seated = false,
    port?: () => Port | undefined,
  ): ContextNotice | undefined => {
    if (ship !== shipId) {
      shipId = ship;
      flying = false;
      ended = "";
    }
    if (!order) return;
    if (order.active) {
      flying = true;
      ended = "";
      if (order.reason === NOBODY_FLIES)
        return seated
          ? undefined
          : {
              title: NOBODY_FLIES,
              lines: ["The ship comes to rest by itself."],
              ...{ seconds: 8, icon: "autopilot", tone: "warning" },
            };
      return Number(order.struckUntilMicros / 1000n) > nowMs
        ? {
            title: "Ship under fire",
            lines: ["The autopilot flies on."],
            ...{ icon: "siren", tone: "danger", rank: 2, folds: true },
          }
        : undefined;
    }
    if (flying && order.reason !== "Docked" && order.reason !== NOBODY_FLIES) {
      ended = order.reason;
      // Once: a distance that counts on would be a new message each time.
      news =
        (ended === "Arrived" && seated && atPort(port?.())) ||
        (DONE[ended] ?? `${ended}.`);
    }
    flying = false;
    if (ended === "Manual control" || ended === "Stopped")
      return {
        title:
          ended === "Stopped"
            ? "Autopilot off · Stop command"
            : "Autopilot off · Manual control",
        lines: [],
        ...{ seconds: 3, icon: "autopilot" },
      };
    return ended
      ? {
          title: DONE[ended] ? ended : "Autopilot ended",
          lines: [news],
          ...{ seconds: 6, icon: "autopilot" },
          tone: DONE[ended] ? "good" : "warning",
        }
      : undefined;
  };
}

// Windows own new presses. Only directions already down at the helm can
// continue through the chart, using the same live set that key-up updates.
export function flightInput(
  keys: Set<string>,
  seated: boolean,
  interior: boolean,
  suspended: boolean,
  windowOpen: boolean | "chart",
  sceneLoading = false,
  stick?: { readonly x: number; readonly y: number },
  strafing = false,
) {
  // Suppress input during visual restoration, but remember a held walk key.
  const chart = seated && windowOpen === "chart";
  const blocked = suspended || (!!windowOpen && !chart) || sceneLoading;
  if (suspended || (windowOpen && !chart) || (sceneLoading && seated))
    keys.clear();
  else if (chart) {
    // Dropping the brake must never turn a suppressed direction into thrust.
    if (keys.has("brake")) keys.clear();
    for (const key of keys)
      if (!DIRECTIONS.some((direction) => direction === key)) keys.delete(key);
  }
  const intent = gameplayIntent(
    keys,
    seated,
    interior,
    blocked,
    chart ? undefined : stick,
  );
  const side =
    seated && strafing && !blocked
      ? Number(keys.has("right")) - Number(keys.has("left"))
      : 0;
  if (side) intent.turn = 0;
  return { blocked, intent, strafe: side };
}
