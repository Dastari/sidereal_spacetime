/**
 * What somebody on a station does next (#877): the small jobs of their trade,
 * a look at who comes near, a nod, a word. Pure and steered by the seed of the
 * person, so it can be tested without a body. Everything is in the person's own
 * frame: metres ahead of their post and to their right, turns to their left.
 */
import {
  type NpcManner,
  type NpcReaction,
  type NpcTrade,
  servesShop,
} from "@sidereal/content/npcs";
import type { NpcOccasion } from "@sidereal/content/npc-remarks";
import type { CrewMood } from "../crew/crew-talk";
import {
  AT_COUNTER_M,
  type Job,
  needsCounter,
  type Side,
  STRETCH_S,
} from "./hands";

/** Clips of the crew that they use. */
export type Gesture = "nod" | "wave" | "shrug" | "thumbs_up";

export interface Seen {
  id: string;
  ahead: number;
  right: number;
}
export interface Sense {
  /** Everybody they could see: in the same room or through its opening. */
  people: readonly Seen[];
  /** Somebody has the shop's window open: work, no words. */
  busy: boolean;
  /** Who bought something here since the last step. */
  bought?: string;
  /** A real conversation holds them: eyes on the one they talk with, no
   * remarks of their own. */
  held?: { mood?: CrewMood };
  /** They chat with their mate, who is there: eyes on them, and one of the two
   * speaks. */
  chat?: { ahead: number; right: number; speaks: boolean };
  /** There is an alarm. `fresh`: they look where it came from. */
  alarm?: { ahead: number; right: number; fresh: boolean };
}
export interface Act {
  ahead: number;
  right: number;
  yaw: number;
  look?: { ahead: number; right: number; up?: number };
  /** Where the eyes are before the head: left, ahead, right. */
  eyes: -1 | 0 | 1;
  job: Job;
  /** Seconds into it. */
  jobS: number;
  gesture?: { clip: Gesture; count: number; hands?: Side | "both" };
  mood: CrewMood;
}

/** They notice somebody this near, metres, and lose them again a bit further. */
const NOTICE_M = 4.6,
  LOSE_M = 2,
  /** Sure that somebody comes to them, this much nearer than noticed. */
  WELCOME_M = 0.9,
  /** Near enough to be served. */
  SERVE_M = 2.9;
/** Turns of the body from its post. The room that watches agrees with it, so
 * nobody turns their back to the counter they look after. */
const TURN_MAX = 1.05,
  /** Without a counter. */
  TURN_FREE = 2.2,
  /** The head does this much alone, radians. */
  NECK_ALONE = 0.5;
const PACE = 0.55;

interface Ways {
  /** How often they greet with words, and stand talking to themselves. */
  talk: number;
  mutter: number;
  greeting: readonly (Gesture | undefined)[];
  thanks: readonly Gesture[];
  farewell: readonly (Gesture | undefined)[];
  /** How they stand when somebody is there. */
  serve: readonly Job[];
  /** Added to the jobs of the trade. */
  own: readonly Job[];
  welcome: CrewMood;
  /** After a long look around without buying. */
  waiting: CrewMood;
  /** Seconds they keep their eyes on somebody who only looks around. */
  patience: number;
  /** Pace of their jobs. */
  tempo: number;
}
const WAYS: Readonly<Record<NpcManner, Ways>> = {
  cheerful: {
    talk: 0.95,
    mutter: 0.5,
    greeting: ["wave", "wave", "nod"],
    thanks: ["thumbs_up", "nod"],
    farewell: ["wave"],
    serve: ["lean", "lean", "hips"],
    own: ["wipe", "hips"],
    welcome: "friendly",
    waiting: "friendly",
    patience: 13,
    tempo: 1.05,
  },
  brisk: {
    talk: 0.7,
    mutter: 0.5,
    greeting: ["nod"],
    thanks: ["nod"],
    farewell: ["nod", undefined],
    serve: ["lean", "type"],
    own: ["type", "tablet"],
    welcome: "neutral",
    waiting: "neutral",
    patience: 7,
    tempo: 1.25,
  },
  gentle: {
    talk: 0.85,
    mutter: 0.6,
    greeting: ["nod", "wave"],
    thanks: ["nod"],
    farewell: ["wave", "nod"],
    serve: ["lean", "rest"],
    own: ["wipe", "shelf"],
    welcome: "friendly",
    waiting: "friendly",
    patience: 11,
    tempo: 0.85,
  },
  dry: {
    talk: 0.75,
    mutter: 0.6,
    greeting: ["nod", undefined],
    thanks: ["nod"],
    farewell: ["nod", undefined],
    serve: ["fold", "lean", "chin"],
    own: ["chin", "tablet"],
    welcome: "neutral",
    waiting: "amused",
    patience: 9,
    tempo: 0.95,
  },
  bored: {
    talk: 0.55,
    mutter: 0.8,
    greeting: [undefined, "nod"],
    thanks: ["nod", "shrug"],
    farewell: [undefined, "nod"],
    serve: ["lean", "chin", "rest"],
    own: ["chin", "stretch", "lean"],
    welcome: "neutral",
    waiting: "neutral",
    patience: 5,
    tempo: 0.8,
  },
  grumpy: {
    talk: 0.6,
    mutter: 0.6,
    greeting: [undefined, "nod"],
    thanks: ["nod"],
    farewell: [undefined],
    serve: ["fold", "fold", "lean"],
    own: ["fold", "tablet"],
    welcome: "annoyed",
    waiting: "annoyed",
    patience: 10,
    tempo: 0.95,
  },
};
/** What a reaction to players changes about their ways. */
const MEETS: Readonly<Record<NpcReaction, Partial<Ways>>> = {
  friendly: {
    talk: 1,
    greeting: ["wave", "nod"],
    farewell: ["wave", "nod"],
    welcome: "friendly",
    waiting: "friendly",
  },
  // Arms folded, eyes on the player for as long as they are near.
  wary: {
    talk: 0.2,
    greeting: [undefined],
    thanks: ["nod"],
    farewell: [undefined],
    serve: ["fold", "hips"],
    welcome: "annoyed",
    waiting: "annoyed",
    patience: 60,
  },
  silent: { greeting: ["nod", undefined], farewell: [undefined] },
};
const TRADES: Readonly<Record<NpcTrade, readonly Job[]>> = {
  guns: ["wipe", "repair", "polish", "shelf", "write"],
  armour: ["polish", "repair", "shelf", "type", "write"],
  goods: ["type", "wipe", "shelf", "count", "write"],
  space: ["repair", "type", "shelf", "tablet"],
  ship: ["type", "repair", "write", "tablet"],
  food: ["wipe", "polish", "shelf", "snack", "count"],
  bar: ["polish", "polish", "wipe", "shelf"],
  coffee: ["polish", "wipe", "drink", "shelf"],
  supplies: ["write", "shelf", "wipe", "count", "repair"],
  freight: ["type", "write", "tablet", "count", "radio"],
  crest: ["type", "book", "tablet", "shelf"],
  watch: ["hips", "fold", "radio", "peer", "drink"],
  dock: ["write", "tablet", "hips", "count", "radio", "peer"],
  visitor: ["tablet", "book", "drink", "snack", "wrist", "chin"],
};
/** What somebody does besides, each their own two of these. */
const HABITS: readonly Job[] = [
  "drink",
  "scratch",
  "rub",
  "snack",
  "hips",
  "chin",
  "wrist",
  "fold",
];
/** So many of the jobs of a trade somebody has made their own: two at one gate are not alike. */
const OWN_JOBS = 4;
/** What one can do on a chair. */
const SEATED: ReadonlySet<Job> = new Set([
  "rest",
  "tablet",
  "wrist",
  "explain",
  "drink",
  "snack",
  "book",
  "write",
  "scratch",
  "rub",
]);
/** Done a step away from the counter, or the hands are over it. */
const IN_HAND: ReadonlySet<Job> = new Set([
  "tablet",
  "stretch",
  "count",
  "drink",
  "snack",
  "polish",
  "write",
  "repair",
  "book",
  "rub",
]);
/** How often somebody talks with their hands. */
const EXPLAINS: Readonly<Record<NpcManner, number>> = {
  cheerful: 0.85,
  brisk: 0.5,
  gentle: 0.6,
  dry: 0.4,
  bored: 0.25,
  grumpy: 0.45,
};
/** A word of less than this many seconds needs none. */
const EXPLAIN_S = 1.3;
/** Visitors have their own things to think about. */
const SHY = 0.45;
/** Seconds that a job takes. */
const LASTS: Readonly<Record<Job, readonly [number, number]>> = {
  rest: [3, 7],
  lean: [6, 13],
  type: [5, 11],
  wipe: [5, 10],
  tablet: [6, 12],
  fold: [6, 14],
  hips: [4, 9],
  chin: [6, 12],
  stretch: [STRETCH_S, STRETCH_S],
  shelf: [4, 8],
  explain: [2, 5],
  radio: [4, 8],
  wrist: [1.7, 2.6],
  peer: [3, 6],
  count: [4, 8],
  drink: [6, 13],
  snack: [6.5, 10],
  polish: [6, 12],
  write: [6, 12],
  repair: [6, 13],
  book: [11, 22],
  scratch: [1.6, 2.6],
  rub: [2.5, 4.5],
};
const GESTURE_S: Partial<Record<Gesture, number>> = {
  nod: 20 / 24,
  wave: 36 / 24,
  shrug: 1,
  thumbs_up: 1,
};
const GESTURE_HANDS: Partial<Record<Gesture, Side | "both">> = {
  wave: "R",
  thumbs_up: "R",
  shrug: "both",
};

const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));

/** Critically damped, with a speed that it does not exceed. */
function drift(halfLifeS: number, most: number) {
  let x = 0,
    v = 0;
  return {
    get x() {
      return x;
    },
    get moving() {
      return Math.abs(v) > 0.02;
    },
    stop() {
      x = v = 0;
    },
    to(goal: number, dt: number) {
      const y = (2 * Math.LN2) / halfLifeS,
        near = x + clamp(goal - x, (-most * 1.4) / y, (most * 1.4) / y),
        d = x - near,
        j = v + d * y,
        e = Math.exp(-y * dt);
      x = near + (d + j * dt) * e;
      v = clamp((v - j * y * dt) * e, -most, most);
      return x;
    },
  };
}

interface Visit {
  /** Seconds since they came near. */
  s: number;
  gone: number;
  nearest: number;
  far: number;
  welcomed: boolean;
  bought: boolean;
  left: boolean;
  /** Seconds until the next word about their looking around. */
  browse: number;
  at: { ahead: number; right: number };
}
/** People are strangers again after this long, seconds. */
const FORGET_S = 240;

export interface MindOptions {
  id: string;
  manner: NpcManner;
  reaction?: NpcReaction | undefined;
  trade: NpcTrade;
  /** From the middle of the body at its post to the edge of the counter. */
  counterM?: number;
  /** How near somebody is noticed: further in a shop with a room of its own
   * than beside a street where people only pass. */
  noticeM?: number;
  /** On a chair: no steps, and only the head turns. */
  seated?: boolean;
  /** Something on the head that a hand would go through. */
  hat?: boolean;
}
/** For who has a room of their own. */
export const NOTICE_ROOM_M = 6.6;

export function createMind(person: MindOptions) {
  let state = 0x9e3779b9;
  for (const letter of person.id)
    state = Math.imul(state ^ letter.charCodeAt(0), 0x01000193) >>> 0;
  const random = () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) / 0x100000000;
  };
  const within = (lo: number, hi: number) => lo + random() * (hi - lo);
  const one = <T>(from: readonly T[]): T | undefined =>
    from[Math.floor(random() * from.length)];
  const shop = servesShop(person.trade),
    ways: Ways = {
      ...WAYS[person.manner],
      ...(person.reaction && MEETS[person.reaction]),
    },
    talk = ways.talk * (person.trade === "visitor" ? SHY : 1),
    turnMax = person.seated ? 0 : shop ? TURN_MAX : TURN_FREE,
    can = (job: Job) =>
      (stepUp !== undefined || !needsCounter(job)) &&
      // Shelves are where the goods are.
      (shop || job !== "shelf") &&
      !(person.hat && job === "scratch") &&
      (!person.seated || SEATED.has(job));
  const noticeM = person.noticeM ?? NOTICE_M,
    stepUp =
      person.counterM === undefined
        ? undefined
        : Math.max(0, person.counterM - AT_COUNTER_M),
    some = (from: readonly Job[], count: number) => {
      const left = [...new Set(from)].filter(can);
      while (left.length > count)
        left.splice(Math.floor(random() * left.length), 1);
      return left;
    },
    jobs = [
      ...some(TRADES[person.trade], OWN_JOBS),
      ...some(HABITS, 2),
      ...ways.own,
      "stretch" as const,
      ...(shop ? [] : (["rest"] as const)),
    ].filter(can),
    serving = [...ways.serve.filter(can)];
  if (!serving.length) serving.push("rest");

  const act: Act = {
    ahead: 0,
    right: 0,
    yaw: 0,
    eyes: 0,
    job: "rest",
    jobS: 0,
    mood: "neutral",
  };
  const visits = new Map<string, Visit>(),
    ahead = drift(0.32, PACE),
    right = drift(0.4, PACE),
    yaw = drift(0.2, 2.6);
  let target: string | undefined,
    attend = 0,
    jobLeft = within(0.5, 4),
    place = { ahead: 0, right: 0, yaw: 0 },
    shift = 0,
    shiftLeft = within(2, 6),
    /** Looks at something else for a moment. */
    away: { left: number; to: number; down: number } | undefined,
    awayIn = within(4, 8),
    glance = 0,
    glanceIn = within(3, 7),
    turned = 0,
    eyesLeft = 0,
    seenAt = 0,
    gestureLeft = 0,
    count = 0,
    moodLeft = 0,
    speaking = 0,
    mutterIn = within(20, 90),
    /** Things they are about to do. */
    plans: { in: number; run: () => void }[] = [],
    want: NpcOccasion | undefined,
    chatting = false,
    speaks = false,
    startled = false,
    /** Guards tell the others what they saw, once in each alarm. */
    reported = false;

  const after = (s: number, run: () => void) => plans.push({ in: s, run });
  function feel(mood: CrewMood, s: number) {
    act.mood = mood;
    moodLeft = s;
  }
  function gesture(clip: Gesture | undefined) {
    if (!clip || gestureLeft > 0 || person.seated) return;
    // Arms that hang down for a shrug would go into the counter.
    if (clip === "shrug" && act.ahead > 0.12) clip = "nod";
    act.gesture = { clip, count: ++count, hands: GESTURE_HANDS[clip] };
    gestureLeft = GESTURE_S[clip] ?? 1;
  }
  function begin(job: Job) {
    const again = act.job === job;
    act.job = job;
    if (!again) act.jobS = 0;
    const [lo, hi] = LASTS[job];
    jobLeft = within(lo, hi) / (job === "stretch" ? 1 : ways.tempo);
    const up = needsCounter(job);
    place = {
      ahead: up ? stepUp! : IN_HAND.has(job) ? 0 : place.ahead,
      right: up ? within(-0.22, 0.22) * (job === "type" ? 0 : 1) : place.right,
      yaw:
        job === "shelf"
          ? (random() < 0.5 ? -1 : 1) * within(0.7, TURN_MAX)
          : job !== "stretch" &&
              job !== "count" &&
              IN_HAND.has(job) &&
              !person.seated
            ? within(-0.35, 0.35)
            : job === "peer" || job === "count"
              ? within(-0.7, 0.7)
              : 0,
    };
  }
  /** The hands join in, unless they lean on the counter or are up in a wave. */
  function explain(seconds: number) {
    if (
      seconds < EXPLAIN_S ||
      gestureLeft > 0 ||
      act.ahead > 0.12 ||
      person.reaction === "wary" ||
      person.reaction === "silent" ||
      random() > EXPLAINS[person.manner]
    )
      return;
    const { yaw } = place;
    begin("explain");
    place.yaw = yaw;
    jobLeft = seconds;
  }
  const nextJob = (attending: boolean) =>
    begin(
      (attending
        ? one(serving)
        : // Between two jobs people often just stand there.
          act.job !== "rest" && random() < 0.35
          ? "rest"
          : one(jobs.filter((job) => job !== act.job))) ??
        // Some on a chair have nothing else to do.
        "rest",
    );

  function follow(sense: Sense, dt: number) {
    for (const [id, visit] of visits) {
      visit.gone += dt;
      if (visit.gone > FORGET_S) visits.delete(id);
    }
    let best = Infinity,
      next: string | undefined;
    for (const p of sense.people) {
      const m = Math.hypot(p.ahead, p.right);
      let visit = visits.get(p.id);
      if (m > noticeM + (visit && visit.gone < 1 ? LOSE_M : 0)) continue;
      if (!visit)
        visits.set(
          p.id,
          (visit = {
            s: 0,
            gone: 0,
            nearest: m,
            far: m,
            welcomed: false,
            bought: false,
            left: false,
            browse: within(24, 45),
            at: { ahead: p.ahead, right: p.right },
          }),
        );
      if (visit.gone > 4) {
        // Back again: no second welcome, only a look.
        visit.s = 0;
        visit.nearest = m;
        visit.left = false;
        attend = within(3, 6);
      }
      visit.gone = 0;
      visit.s += dt;
      visit.nearest = Math.min(visit.nearest, m);
      visit.far = m;
      if (
        Math.hypot(visit.at.ahead - p.ahead, visit.at.right - p.right) > 0.9
      ) {
        visit.at = { ahead: p.ahead, right: p.right };
        if (p.id === target) attend = Math.max(attend, within(2, 5));
      }
      // Who stands at the counter comes first, then who was there before.
      const worth = m - (p.id === target ? 1.2 : 0) - (m < SERVE_M ? 1 : 0);
      if (worth < best) {
        best = worth;
        next = p.id;
      }
    }
    if (next !== target) {
      const before = target && visits.get(target);
      if (before && !next) farewell(before);
      target = next;
      away = undefined;
      awayIn = within(3, 7);
      seenAt = 0;
      if (next) attend = Math.max(attend, within(0.7, 1.3) * ways.patience);
    }
    const visit = target ? visits.get(target) : undefined;
    if (!visit) return undefined;
    if (!visit.welcomed && visit.nearest < noticeM - WELCOME_M) {
      visit.welcomed = true;
      const hello = one(ways.greeting);
      after(within(0.45, 0.9), () => {
        gesture(hello);
        feel(ways.welcome, 6);
        if (random() < talk) after(0.35, () => (want = "greet"));
      });
    }
    if (visit.nearest < 3.4 && visit.far > noticeM - WELCOME_M) farewell(visit);
    return visit;
  }
  function farewell(visit: Visit) {
    if (visit.left || visit.s < 5) return;
    visit.left = true;
    after(0.15, () => {
      gesture(one(ways.farewell));
      if (random() < talk * (visit.bought ? 1 : 0.7)) want = "leave";
    });
  }

  return {
    act: act as Readonly<Act>,
    get target() {
      return target;
    },
    /** The line they want to say now; asking takes it. */
    wish() {
      const now = want;
      want = undefined;
      // Whoever is silent answers a talk and an alarm, and says nothing else.
      return person.reaction === "silent" ? undefined : now;
    },
    /** They say something that takes this long. */
    speak(seconds: number) {
      speaking = seconds;
      attend = Math.max(attend, target ? seconds + 1 : 0);
      if (away) away.left = 0;
      explain(seconds);
    },
    step(dt: number, sense: Sense) {
      const visit = follow(sense, dt),
        buyer = sense.bought ? visits.get(sense.bought) : undefined;
      const them = visit && sense.people.find((person) => person.id === target);
      attend = Math.max(0, attend - dt);
      speaking = Math.max(0, speaking - dt);
      const close = !!visit && visit.far < SERVE_M;
      const chat = sense.held
          ? sense.chat
          : sense.alarm?.fresh
            ? { ...sense.alarm, speaks: false }
            : sense.chat,
        // Who chats sees nobody else until it is over.
        attending = !chat && !!them && (attend > 0 || close || !!sense.held),
        watched = chat ?? (attending ? them : undefined);
      if (!!chat !== chatting) {
        chatting = !!chat;
        seenAt = 0;
        away = undefined;
        // A greeting for somebody who left in the meantime comes too late.
        if (!chat && !them) plans = [];
        if (!chat && them) attend = Math.max(attend, within(2, 4));
      }
      if (chat && !sense.alarm && speaks !== chat.speaks) {
        // What the other one said gets an answer of the head at least.
        if (gestureLeft <= 0 && random() < 0.3)
          gesture(chat.speaks && random() < 0.3 ? "shrug" : "nod");
        speaks = chat.speaks;
        // How long is not known here: until the other one has the word.
        if (speaks && act.job !== "explain") explain(60);
        else if (!speaks && act.job === "explain")
          jobLeft = Math.min(jobLeft, 0.2);
      }

      // Only who bought something is thanked for it, by eye and by word.
      if (buyer && !buyer.gone) {
        buyer.bought = true;
        buyer.browse = within(30, 60);
        feel(
          person.reaction !== "friendly" &&
            (person.reaction || person.manner === "grumpy")
            ? "neutral"
            : "friendly",
          5,
        );
        // Words wait until the shop's window is closed.
        plans.push({
          in: 0.3,
          run() {
            gesture(one(ways.thanks));
            if (random() < 0.9 && !buyer.gone) want = "buy";
          },
        });
      }
      if (visit && attending && !sense.busy && visit.s > 6) {
        visit.browse -= dt;
        if (visit.browse <= 0 && !speaking) {
          visit.browse = within(70, 140);
          if (random() < talk) {
            want = "browse";
            feel(ways.waiting, 4);
          }
        }
      }
      if (!them && sense.people.length) {
        mutterIn -= dt;
        if (mutterIn <= 0) {
          mutterIn = within(70, 170) / ways.mutter;
          want = "idle";
        }
      }
      if (!sense.busy && !chat) {
        const due: (() => void)[] = [];
        for (const plan of plans) if ((plan.in -= dt) <= 0) due.push(plan.run);
        plans = plans.filter((plan) => plan.in > 0);
        for (const run of due) run();
      }
      moodLeft -= dt;
      if (moodLeft <= 0) act.mood = "neutral";
      if (sense.alarm) {
        plans = [];
        act.mood = sense.alarm.fresh ? "alarmed" : "worried";
      }
      // The hands rest while they look where it came from.
      const fresh = !!sense.alarm?.fresh;
      if (fresh && !startled) {
        if (act.job !== "rest") begin("rest");
        gestureLeft = 0;
      }
      if (fresh) jobLeft = Math.max(jobLeft, within(0.5, 2));
      startled = fresh;
      if (!sense.alarm) reported = false;
      else if (!fresh && !reported && !chat && person.trade === "watch") {
        // First a long look, then a word to the others.
        reported = true;
        begin("peer");
      }
      if (sense.held) {
        want = undefined;
        act.mood = sense.held.mood ?? "neutral";
        away = undefined;
        awayIn = Math.max(awayIn, 2);
      }

      // Jobs: finish the one in hand, but not in somebody's face.
      const tempo = attending && !close ? 1 : ways.tempo;
      act.jobS += dt * (act.job === "stretch" ? 1 : tempo);
      jobLeft -= dt;
      const fits = sense.busy
        ? act.job === "type" || act.job === "lean" || stepUp === undefined
        : serving.includes(act.job) ||
          act.job === "explain" ||
          (!close && act.job !== "stretch");
      if (attending && !fits) jobLeft = Math.min(jobLeft, 0.35);
      if (jobLeft <= 0) {
        if (attending && sense.busy && stepUp !== undefined)
          begin(act.job === "type" ? "lean" : "type");
        else if (sense.alarm && act.job === "peer") begin("radio");
        else nextJob(attending && close);
      }

      // The weight goes from one leg to the other now and then.
      shiftLeft -= dt;
      if (shiftLeft <= 0) {
        shift = person.seated ? 0 : (shift > 0 ? -1 : 1) * within(0.008, 0.018);
        shiftLeft = within(4, 11);
      }

      // The eyes go first, the head follows, and the body when the neck alone
      // would have to strain.
      act.look = undefined;
      act.eyes = 0;
      let round = place.yaw;
      if (watched) {
        const angle = Math.atan2(
          -(watched.right - act.right),
          watched.ahead - act.ahead,
        );
        seenAt += dt;
        awayIn -= dt;
        if (away) {
          away.left -= dt;
          if (away.left <= 0) away = undefined;
        } else if (
          awayIn <= 0 &&
          person.reaction !== "wary" &&
          !speaking &&
          gestureLeft <= 0
        ) {
          away = {
            left: within(0.7, 1.7),
            to: act.yaw + (random() < 0.5 ? -1 : 1) * within(0.35, 0.8),
            down: within(0.75, 1.15),
          };
          awayIn = within(4, 9);
          eyesLeft = 0.2;
        }
        if (away) {
          act.look = {
            ahead: act.ahead + Math.cos(away.to) * 1.4,
            right: act.right - Math.sin(away.to) * 1.4,
            up: away.down,
          };
          act.eyes = away.to > act.yaw ? -1 : 1;
        } else act.look = { ahead: watched.ahead, right: watched.right };
        if (seenAt < 0.22 && Math.abs(angle - act.yaw) > 0.3)
          act.eyes = angle > act.yaw ? -1 : 1;
        // The body waits a moment, and stays while the neck can do it.
        if (seenAt > 0.4) {
          const off = angle - turned;
          if (Math.abs(off) > NECK_ALONE)
            turned = clamp(angle - Math.sign(off) * 0.12, -turnMax, turnMax);
        }
        round = needsCounter(act.job) ? turned * 0.55 : turned;
      } else {
        turned = 0;
        seenAt = 0;
        glanceIn -= dt;
        if (them && glanceIn <= 0) {
          glance = within(0.8, 1.8);
          glanceIn = within(4, 10);
        }
        glance = Math.max(0, glance - dt);
        if (them && glance > 0)
          act.look = { ahead: them.ahead, right: them.right };
        else act.look = eyesOnJob();
      }
      eyesLeft -= dt;
      if (eyesLeft > 0 && away) act.eyes = away.to > act.yaw ? -1 : 1;

      gestureLeft -= dt;
      if (gestureLeft <= 0) act.gesture = undefined;
      act.yaw = yaw.to(round, dt);
      act.ahead = ahead.to(place.ahead, dt);
      act.right = right.to(place.right + shift, dt);
      return act;
    },
    /** At once at the post with empty hands, as the still one stands: a body
     * takes over from it there. */
    rest() {
      act.job = "rest";
      act.jobS = 0;
      jobLeft = within(0.4, 2.5);
      place = { ahead: 0, right: 0, yaw: 0 };
      shift = turned = 0;
      for (const way of [ahead, right, yaw]) way.stop();
      act.ahead = act.right = act.yaw = 0;
      act.look = undefined;
    },
  };

  /** Where one looks to do it well. */
  function eyesOnJob(): Act["look"] {
    const at = (forward: number, side: number, up: number) => ({
      ahead: act.ahead + Math.cos(act.yaw) * forward + Math.sin(act.yaw) * side,
      right: act.right - Math.sin(act.yaw) * forward + Math.cos(act.yaw) * side,
      up,
    });
    switch (act.job) {
      case "type":
        // Up to the screen, down to the keys.
        return at(0.7, 0, Math.sin(act.jobS * 0.8) > 0.45 ? 0.85 : 1.12);
      case "wipe":
        return at(0.55, 0.15 + Math.sin(act.jobS * 0.45) * 0.1, 0.8);
      case "tablet":
        return Math.sin(act.jobS * 0.55) > 0.86
          ? undefined
          : at(0.4, -0.05, 0.85);
      case "shelf": {
        // Along the shelves, one after the other.
        const row = Math.floor(act.jobS / 1.6);
        return at(
          1.4,
          ((row * 7) % 5) * 0.28 - 0.56,
          0.7 + ((row * 3) % 4) * 0.3,
        );
      }
      case "wrist":
        return at(0.3, 0.02, 0.88);
      case "polish":
        return at(0.35, 0, 0.9);
      case "write":
        // What it is about lies further ahead.
        return Math.sin(act.jobS * 0.7) < -0.4
          ? at(1.6, 0.4, 0.8)
          : at(0.38, -0.02, 0.85);
      case "repair":
        return at(0.35, -0.02, 0.88);
      case "book":
        return at(0.4, 0.02, 0.85);
      case "rub":
        return at(0.6, 0, 0.8);
      case "radio":
        // Down and aside, as one does who listens.
        return at(1.2, 0.5 + Math.sin(act.jobS * 0.5) * 0.4, 0.8);
      case "peer":
        // Slowly along everything there is, with stops.
        return at(
          4,
          Math.sin(act.jobS * 0.7 + Math.sin(act.jobS * 1.4) * 0.4) * 3,
          1.2,
        );
      case "count":
        return at(1.6, 0.7 - ((act.jobS * 1.35) % 5) * 0.3, 0.75);
      default:
        // A guard on a chair looks at the floor until somebody comes by.
        return person.seated && person.trade === "watch"
          ? at(0.55, 0.1, 0.3)
          : undefined;
    }
  }
}
export type Mind = ReturnType<typeof createMind>;
