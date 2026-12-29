/**
 * The people of a station near the player (#877). Everybody is drawn still, as
 * before; the few next to the player get a body that moves, one after another,
 * and lose it again when the player is far away. Presentation only: it reads
 * where players stand and what was sold, and tells nobody anything.
 */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { npcRemark, type NpcOccasion } from "@sidereal/content/npc-remarks";
import type { NpcProfile } from "@sidereal/content/npcs";
import { pairTalk } from "@sidereal/content/npc-talks";
import type { StationPoint } from "@sidereal/content/station-plan";
import { type CrewMood, talkSeconds } from "../crew/crew-talk";
import type { StationRoutes } from "@sidereal/sim/station-escape";
import type { LivingBody, Post } from "./body";
import type { LeaverPose, Leaving } from "./leaving";
import { createMind, type Act, type Mind, type Seen } from "./mind";

/** Bodies that move at the same time. */
const LIVING = 4,
  /** While everybody walks out. */
  LEAVING = 8,
  /** So far one sees them walk, metres. */
  LEAVING_M = 30;
/** They wake up this near, and stay awake a little further, metres. */
const WAKE_M = 12,
  SLEEP_M = 16,
  /** Whoever walks goes before the others. */
  WALK_FIRST_M = 1000,
  /** Behind a closed door they stay awake this long, seconds. */
  UNSEEN_S = 6;
/** Words carry this far, metres. */
const HEAR_M = 8.5;
/** Silence after a line: of the same person, and of everybody, seconds. */
const SELF_S = 7,
  ALL_S = 2.5;
/** Two who chat stop when somebody comes this near to one of them, metres. */
const INTERRUPT_M = 2.6,
  /** Whoever comes later than this after the first word hears no half talk,
   * milliseconds. */
  JOIN_MS = 1500,
  /** Between two lines, seconds. */
  BREATH_S = 0.35;
/** So long a thank-you or a goodbye waits for its turn, seconds. */
const WISH_S = 2;
/** So many say something when the light goes down, and so long they wait for their turn. */
const DIP_VOICES = 2,
  DIP_WORD_S = 5;
/** After an alarm they look where it came from, and one after another says a word. */
const LOOK_S = 9,
  /** The announcement comes first. */
  ALARM_WORD_S = 14;
/** Who walks goes round somebody in the way: from this near, metres. */
const ASIDE_M = 0.85;
/** Somebody who walks thinks of nothing else. */
const WALKING: Act = {
  ahead: 0,
  right: 0,
  yaw: 0,
  job: "rest",
  jobS: 0,
  mood: "neutral",
  eyes: 0,
};
/** A read text stays at least this long, and longer for longer ones. */
const readS = (text: string) => 1.5 + text.length * 0.035;

export interface PersonSpot {
  npc: NpcProfile;
  /** The node that stands at the post, looking to +Z, with the still body. */
  still(): TransformNode | undefined;
  wake(wanted: () => boolean): Promise<LivingBody | undefined>;
  room: string;
  /** How near they notice somebody, metres. */
  noticeM?: number;
  deck: number;
  at: StationPoint;
  /** The way they look, in the station's frame: a unit vector. */
  front: StationPoint;
  post: Post;
  /** Who they chat with now and then: the id of somebody who names them back. */
  mate?: string;
  /** They wake up this near instead of as near as everybody, metres. */
  wakeM?: number;
  /** Not bound to a post (#879): `at`, `room` and the rest change with the time of day. */
  free?: {
    /** 0 is +Y, counter-clockwise, radians. */
    facing: number;
    /** Which of their places this is. */
    stop: number;
    walks: boolean;
  };
}
export interface PeopleFrame {
  step?: import("../update-work").UpdateMark;
  gesture?: (id: string, x: number, y: number) => void;
  deck: number;
  /** The player first. */
  people: readonly { id: string; at: StationPoint }[];
  /** The first one is only a camera (#876): nobody sees or greets it. */
  onlyCamera?: boolean;
  visible: ReadonlySet<string>;
  dt: number;
  /** The clock of all players, ms. */
  sharedMs: number;
  /** Who sold something to the player since the last frame. What others buy is
   * not known here, and nobody is thanked for it. */
  sold: ReadonlySet<string>;
  /** Something happened here a moment ago: they look there and stop chatting (#879). */
  alarm?: { deck: number; x: number; y: number; sinceMs: number };
  /** The light has just gone down: its number, so that everybody says one thing about it. */
  dip?: number;
  /** Everybody has to leave: the ways out. */
  escape?: StationRoutes;
  /** No words at all: a setting. */
  quiet?: boolean;
  /** A window of the interface is open. */
  busy?: boolean;
  reducedMotion?: boolean;
}
export interface Speech {
  id: string;
  name: string;
  text: string;
  /** Letters that are out. */
  shown: number;
  /** Above the head, in the world. */
  at: Vector3;
}

/** Somebody in a conversation (#879). */
export interface Held {
  mood?: CrewMood;
  /** What they say, and how many letters of it are out. */
  text?: string;
  shown?: number;
}

export function createStationPeople(
  /** The node of a room, for those who walk from one to another. */
  roomNode: (room: string) => TransformNode | undefined = () => undefined,
  leaving?: Leaving,
) {
  interface One {
    spot: PersonSpot;
    mind: Mind;
    gesture?: number;
    body?: LivingBody;
    waking: boolean;
    unseen: number;
    /** From the player, metres. */
    m: number;
    speech?: { text: string; shown: number; left: number };
    silent: number;
    /** A word they could not say yet. */
    wish?: { on: NpcOccasion; left: number };
    heard: string[];
    /** Somebody else's words were the last. */
    spoken?: boolean;
    chat?: Chat;
    /** Of somebody without a post: the place the mind was made for, how far they go round others,
     * and the way they look while they walk. */
    stop: number;
    aside: [number, number];
    yaw?: number;
    /** Not at their place, but on the way out or back. */
    on?: LeaverPose;
  }
  /** One talk, shared by the two who have it. */
  interface Chat {
    lines: readonly string[];
    /** Whose turn it is with an even line, and with an odd one. */
    who: readonly [One, One];
    line: number;
    /** Silence before the next line, seconds. */
    rest: number;
    done?: boolean;
  }
  const all = new Map<string, One>(),
    held = new Map<string, Held>();
  let hush = 0,
    told: { id: string; text: string } | undefined,
    alarmed: number | undefined,
    dipped: number | undefined,
    alarmS = 0,
    /** What was called out in this alarm: nobody says the same after another. */
    called: string[] = [];
  let motion:
    | {
        deck: number;
        x: number;
        y: number;
        dirX: number;
        dirY: number;
        moving: boolean;
      }
    | undefined;

  function aheadPriority(
    deck: number,
    at: StationPoint,
    visible = false,
  ): number {
    if (!motion) return visible ? 1 : 100;
    const dx = at[0] - motion.x;
    const dy = at[1] - motion.y;
    const dist = Math.hypot(dx, dy);
    if (visible) return 1 + Math.min(40, dist * 0.5);
    const deckPenalty = deck === motion.deck ? 0 : 15;
    let dirBias = 0;
    if (motion.moving && dist > 0.25) {
      const cos = (dx * motion.dirX + dy * motion.dirY) / dist;
      dirBias = -cos * 12;
    }
    return Math.max(45, 65 + dist + dirBias + deckPenalty);
  }

  function sleep(one: One) {
    if (!one.body) return false;
    if (one.body.recycle) one.body.recycle();
    else one.body.dispose();
    one.body = undefined;
    if (!one.on) one.spot.still()?.setEnabled(true);
    return true;
  }
  /** The body to where the still one is. Who walks across the floor is placed by every step instead. */
  function settle({ spot, on, body }: One, still: TransformNode | undefined) {
    if (!body) return;
    const parent = on ? roomNode(on.room) : still?.parent;
    if (parent) body.node.parent = parent;
    if (on || spot.free || !still) {
      body.node.position.setAll(0);
      body.node.rotation.set(0, Math.PI, 0);
    } else {
      body.node.position.copyFrom(still.position);
      body.node.rotation.copyFrom(still.rotation);
    }
  }
  async function wake(one: One, wanted: () => boolean) {
    one.waking = true;
    const body = await one.spot
      .wake(wanted)
      .finally(() => (one.waking = false));
    const still = one.spot.still();
    if (!body) return;
    if (!still || !wanted()) {
      if (body.recycle) body.recycle();
      else body.dispose();
      return;
    }
    still.setEnabled(false);
    one.mind.rest();
    one.body = body;
    one.yaw = undefined;
    settle(one, still);
  }
  const mindOf = ({ npc, post, noticeM }: PersonSpot) =>
    createMind({
      id: npc.id,
      manner: npc.manner,
      reaction: npc.reaction,
      trade: npc.trade,
      counterM: post.counter?.gapM,
      noticeM,
      seated: !!post.seat,
      hat: !!npc.look.equippedComponents.helmet,
    });
  /** Where somebody without a post is drawn. */
  function standing(one: One, frame: PeopleFrame) {
    const { spot, aside, on } = one,
      { facing } = on ?? spot.free!,
      // They stop when the call comes, and then leave by another way.
      walks = on ? on.walks : spot.free!.walks && !leaving?.away(spot.npc.id),
      base = on ? ([on.x, on.y] as const) : spot.at;
    let x = 0,
      y = 0;
    if (walks)
      for (const { at } of frame.people.slice(frame.onlyCamera ? 1 : 0)) {
        const dx = base[0] - at[0],
          dy = base[1] - at[1],
          d = Math.hypot(dx, dy);
        if (d >= ASIDE_M) continue;
        // Head on there is no side to go to: they take their right.
        const [ax, ay] =
          d > 0.05
            ? [dx / d + Math.cos(facing) * 0.6, dy / d + Math.sin(facing) * 0.6]
            : [Math.cos(facing), Math.sin(facing)];
        x += ax * (ASIDE_M - d);
        y += ay * (ASIDE_M - d);
      }
    const soon = Math.min(1, frame.dt * 5);
    aside[0] += (x - aside[0]) * soon;
    aside[1] += (y - aside[1]) * soon;
    const turn = facing - (one.yaw ?? facing);
    one.yaw = walks
      ? (one.yaw ?? facing) +
        Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, frame.dt * 7)
      : facing;
    return {
      x: base[0] + (walks ? aside[0] : 0),
      y: base[1] + (walks ? aside[1] : 0),
      facing: one.yaw,
      walks,
    };
  }
  /** A place in the person's own frame. */
  const seenFrom = ({ at, front }: PersonSpot, id: string, p: StationPoint) => {
    const x = p[0] - at[0],
      y = p[1] - at[1];
    return {
      id,
      ahead: x * front[0] + y * front[1],
      right: x * front[1] - y * front[0],
    } satisfies Seen;
  };

  /** What somebody who chats knows of it. */
  function chatOf(one: One) {
    const { chat, spot } = one;
    if (!chat) return undefined;
    const mate = chat.who[chat.who[0] === one ? 1 : 0],
      { ahead, right } = seenFrom(spot, mate.spot.npc.id, mate.spot.at);
    return {
      ahead,
      right,
      speaks: chat.line >= 0 && chat.who[chat.line % 2] === one,
    };
  }
  /** Says a text now, over somebody's head and with their mouth. */
  function say(one: One, text: string, extraS: number) {
    const seconds = one.body ? talkSeconds(text) : 0;
    one.speech = { text, shown: 0, left: seconds + extraS };
    one.body?.talk.say(text);
    one.mind.speak(seconds + 0.6);
  }
  const fallSilent = (one: One) => {
    one.speech = undefined;
    one.body?.talk.stop();
  };
  function endChat(chat: Chat) {
    chat.done = true;
    for (const one of chat.who) {
      if (one.chat === chat) one.chat = undefined;
      one.silent = Math.max(one.silent, SELF_S);
    }
  }
  /** Small talk of two who stand or sit together: begins when the shared clock
   * says so and ends for anybody who comes to one of them. */
  function chatter(near: readonly One[], frame: PeopleFrame) {
    const { quiet, busy, dt, sharedMs, people, alarm } = frame;
    for (const one of near) {
      const mate = one.spot.mate ? all.get(one.spot.mate) : undefined;
      // Each pair once.
      if (!mate || one.spot.npc.id > mate.spot.npc.id) continue;
      const pair = [one, mate] as const,
        free =
          !quiet &&
          !busy &&
          !alarm &&
          pair.every(
            (p) =>
              near.includes(p) &&
              !p.unseen &&
              !p.spot.free?.walks &&
              !leaving?.away(p.spot.npc.id) &&
              !held.has(p.spot.npc.id) &&
              p.spot.npc.id !== told?.id &&
              people.every(
                ({ at }) =>
                  Math.hypot(at[0] - p.spot.at[0], at[1] - p.spot.at[1]) >
                  INTERRUPT_M,
              ),
          ) &&
          Math.min(one.m, mate.m) < HEAR_M + (one.chat ? 2 : 0);
      let { chat } = one;
      if (chat && !free) {
        for (const p of pair) if (p.speech) fallSilent(p);
        endChat(chat);
        hush = Math.min(hush, 0.4);
        continue;
      }
      if (!free) continue;
      if (!chat) {
        const next = pairTalk(
          [one.spot.npc.id, mate.spot.npc.id],
          one.spot.npc.trade,
          sharedMs,
        );
        if (
          !next ||
          sharedMs < next.atMs ||
          sharedMs > next.atMs + JOIN_MS ||
          hush ||
          pair.some((p) => p.speech)
        )
          continue;
        chat = {
          lines: next.talk.lines,
          who: next.first ? [mate, one] : [one, mate],
          line: -1,
          rest: 0,
        };
        one.chat = mate.chat = chat;
      }
      // Nobody talks into it.
      hush = Math.max(hush, 0.5);
      if (chat.who.some((p) => p.speech)) continue;
      if (chat.line + 1 >= chat.lines.length) {
        endChat(chat);
        hush = ALL_S;
      } else if ((chat.rest -= dt) <= 0) {
        chat.line++;
        chat.rest = BREATH_S;
        const text = chat.lines[chat.line]!;
        // The answer waits for the reader, but not as long as a lone remark.
        say(chat.who[chat.line % 2]!, text, 0.7 + text.length * 0.025);
      }
    }
  }

  return {
    add(spot: PersonSpot) {
      const { npc } = spot;
      const one: One = {
        spot,
        mind: mindOf(spot),
        stop: -1,
        aside: [0, 0],
        waking: false,
        unseen: 0,
        m: Infinity,
        silent: 0,
        heard: [],
      };
      all.set(npc.id, one);
      return () => {
        if (all.get(npc.id) !== one) return;
        all.delete(npc.id);
        leaving?.forget(npc.id);
        if (one.chat) endChat(one.chat);
        one.body?.dispose();
        one.body = undefined;
      };
    },
    /** Keeps somebody with the player, talking or listening, until it is called
     * without `how`. The words are shown by whoever holds them. */
    hold(id: string, how?: Held) {
      if (how) held.set(id, how);
      else held.delete(id);
    },
    /** What somebody says now because the server says so (#1783). They and their mate leave their own small
     * talk for it. Asked in every frame: a new text is said once. */
    tell(next?: { id: string; text: string }) {
      if (next?.id === told?.id && next?.text === told?.text) return;
      const one = next && all.get(next.id);
      // They are not there yet: the next frame asks again.
      if (next && !one) return;
      told = next;
      if (!next || !one) return;
      if (one.chat) endChat(one.chat);
      const mate = one.spot.mate ? all.get(one.spot.mate) : undefined;
      if (mate?.speech) fallSilent(mate);
      say(one, next.text, 0.8);
      hush = Math.max(hush, one.speech!.left + 1);
    },
    /** The moving body of somebody, when they have one. */
    body: (id: string) => all.get(id)?.body,
    /** Where somebody stands now: they walk a step or two. */
    place(id: string): StationPoint | undefined {
      const one = all.get(id);
      if (!one) return undefined;
      if (one.on) return [one.on.x, one.on.y];
      const { at, front } = one.spot,
        { ahead, right } =
          one.body && !one.spot.free?.walks ? one.mind.act : WALKING;
      return [
        at[0] + front[0] * ahead + front[1] * right,
        at[1] + front[1] * ahead - front[0] * right,
      ];
    },
    /** On the way out of the station, or not back yet. */
    away: (id: string) => !!leaving?.away(id),
    /** True when somebody changed bodies: something else is drawn now. */
    update(frame: PeopleFrame) {
      frame.step?.("updateStationRoutesMs");
      const player = frame.people[0];
      if (!player) return false;
      if (!motion || motion.deck !== frame.deck) {
        motion = {
          deck: frame.deck,
          x: player.at[0],
          y: player.at[1],
          dirX: 0,
          dirY: 0,
          moving: false,
        };
      } else {
        const dx = player.at[0] - motion.x;
        const dy = player.at[1] - motion.y;
        const step = Math.hypot(dx, dy);
        motion.x = player.at[0];
        motion.y = player.at[1];
        if (step > 0.04) {
          const nx = dx / step;
          const ny = dy / step;
          if (motion.moving) {
            const bx = motion.dirX * 0.65 + nx * 0.35;
            const by = motion.dirY * 0.65 + ny * 0.35;
            const bl = Math.hypot(bx, by) || 1;
            motion.dirX = bx / bl;
            motion.dirY = by / bl;
          } else {
            motion.dirX = nx;
            motion.dirY = ny;
          }
          motion.moving = true;
        }
      }
      hush = Math.max(0, hush - frame.dt);
      let changed = false;
      const { alarm } = frame,
        starts = !!alarm && alarm.sinceMs !== alarmed;
      if (starts) {
        // A moment of silence, and then the first word about it.
        hush = 0.7;
        called = [];
      }
      alarmS = starts ? 0 : alarmS + frame.dt;
      alarmed = alarm?.sinceMs;
      const dips = frame.dip !== undefined && frame.dip !== dipped && !alarm;
      dipped = frame.dip;
      for (const one of all.values())
        // Their room was released, and they with it.
        if (
          one.body &&
          (one.on ? one.body.node.isDisposed() : !one.spot.still())
        ) {
          one.body.dispose();
          one.body = undefined;
        }
      leaving?.begin(frame.escape, frame.dt);
      const near: { one: One; m: number }[] = [];
      for (const one of all.values()) {
        const { spot } = one,
          { id } = spot.npc,
          before = one.on;
        // Whoever talks with the player finishes that first.
        if (spot.room && (!held.has(id) || before))
          one.on = leaving?.step(
            {
              id,
              deck: spot.deck,
              room: spot.room,
              at: spot.at,
              free: !!spot.free,
              walks: spot.free?.walks,
            },
            frame.visible,
            frame.dt,
            !!one.body,
          );
        const { on } = one;
        if (on?.room !== before?.room || !on !== !before) {
          settle(one, spot.still());
          if (!on) one.mind.rest();
        }
        if (on) spot.still()?.setEnabled(false);
        else if (before && !one.body) {
          spot.still()?.setEnabled(true);
          changed = true;
        }
        const at = on ? ([on.x, on.y] as const) : spot.at,
          m =
            (on ?? spot).deck === frame.deck && !on?.gone
              ? Math.hypot(player.at[0] - at[0], player.at[1] - at[1])
              : Infinity;
        one.m = m;
        one.unseen = frame.visible.has((on ?? spot).room)
          ? 0
          : one.unseen + frame.dt;
        if (
          m <
            Math.max(
              one.body || one.waking ? SLEEP_M : WAKE_M,
              spot.wakeM ?? 0,
              leaving?.away(id) ? LEAVING_M : 0,
            ) &&
          !(one.unseen > UNSEEN_S)
        )
          near.push({ one, m });
        else {
          one.speech = undefined;
          if (one.chat) endChat(one.chat);
          changed = sleep(one) || changed;
        }
      }
      // Nobody walks without a moving body.
      const rank = ({ one, m }: { one: One; m: number }) =>
        (one.on ? one.on.walks : one.spot.free?.walks)
          ? m - WALK_FIRST_M
          : // Then those who still wait to get up, and last who stands at the gate.
            frame.escape && !one.on
            ? m - WALK_FIRST_M / 2
            : m;
      near.sort((a, b) => rank(a) - rank(b));
      const awake = frame.reducedMotion
        ? 0
        : near.some(({ one }) => leaving?.away(one.spot.npc.id))
          ? LEAVING
          : LIVING;
      frame.step?.("updateStationProximityMs");
      chatter(
        near.map(({ one }) => one),
        frame,
      );
      frame.step?.("updateStationChatterMs");
      near.forEach(({ one, m }, i) => {
        const { spot } = one,
          walks = one.on ? true : !!spot.free?.walks,
          seen = one.unseen === 0;
        if (spot.free && spot.free.stop !== one.stop) {
          one.stop = spot.free.stop;
          one.mind = mindOf(spot);
        }
        const { mind } = one;
        if (i >= awake) changed = sleep(one) || changed;
        else if (!one.body && !one.waking && seen && spot.still()) {
          const wanted = () =>
            all.get(spot.npc.id) === one &&
            one.unseen <= UNSEEN_S &&
            !!spot.still();
          void wake(one, wanted);
        }
        // Through a wall nobody looks at anybody.
        const people = seen
          ? frame.people
              .slice(frame.onlyCamera ? 1 : 0)
              .map((p) => seenFrom(spot, p.id, p.at))
              .filter((p) => Math.hypot(p.ahead, p.right) < SLEEP_M)
          : [];
        const noise =
          alarm?.deck === spot.deck
            ? seenFrom(spot, "", [alarm.x, alarm.y])
            : undefined;
        mind.step(frame.dt, {
          ...(noise && {
            alarm: {
              ahead: noise.ahead,
              right: noise.right,
              fresh: alarmS < LOOK_S,
            },
          }),
          people,
          busy: !!frame.busy && !held.has(spot.npc.id) && m < 4,
          held: held.get(spot.npc.id),
          bought: frame.sold.has(spot.npc.id) ? player.id : undefined,
          chat: chatOf(one),
        });
        const gesture = mind.act.gesture;
        if (
          seen &&
          !frame.onlyCamera &&
          !walks &&
          one.body &&
          m < 6 &&
          gesture?.hands &&
          gesture.count !== one.gesture
        )
          frame.gesture?.(spot.npc.id, spot.at[0], spot.at[1]);
        one.gesture = gesture?.count;
        const wished = walks ? undefined : mind.wish();
        if (starts && noise) {
          // Nobody ends a greeting first, or the job in hand.
          if (one.speech) fallSilent(one);
          one.silent = 0;
          one.wish = { on: "alarm", left: ALARM_WORD_S };
        } else if (noise && one.wish?.on !== "alarm") one.wish = undefined;
        else if (wished && !noise) one.wish = { on: wished, left: WISH_S };
        else if (one.wish && (one.wish.left -= frame.dt) <= 0)
          one.wish = undefined;
        // One or two of those who stand near have a word for it.
        if (dips && i < DIP_VOICES && !one.speech) {
          one.silent = 0;
          one.wish = { on: "dip", left: DIP_WORD_S };
        }
        // It is over, for instance while the page lay in the background.
        if (!alarm && one.wish?.on === "alarm") one.wish = undefined;
        const wish = one.wish?.on;
        one.silent = Math.max(0, one.silent - frame.dt);
        // The conversation is over: nothing of it stays in the mouth.
        if (one.spoken && !held.has(spot.npc.id)) {
          one.spoken = false;
          one.body?.talk.stop();
        }
        const said = one.speech,
          talk = one.body?.talk,
          words = held.get(spot.npc.id);
        if (words) {
          one.speech = undefined;
          if (talk && talk.text !== (words.text ?? ""))
            talk.say(words.text ?? "");
          if (words.shown !== undefined) talk?.letters(words.shown);
          one.spoken = true;
        } else if (said) {
          said.left -= frame.dt;
          // What is still in the air when the shop's window opens is over.
          if (frame.busy && m < HEAR_M) said.left = hush = 0;
          if (said.left <= 0 || m > HEAR_M + 2 || !seen || frame.quiet) {
            fallSilent(one);
          }
        } else if (
          wish &&
          !frame.quiet &&
          !frame.busy &&
          seen &&
          m < HEAR_M &&
          !hush &&
          // A thank-you and a goodbye come when they come.
          (!one.silent || wish === "buy" || wish === "leave")
        ) {
          one.wish = undefined;
          const remark = npcRemark(
            spot.npc,
            wish,
            frame.sharedMs,
            wish === "alarm" ? called : one.heard,
          );
          if (remark && !(wish === "alarm" && called.includes(remark.id))) {
            if (wish === "alarm") called.push(remark.id);
            one.heard = [...one.heard.slice(-5), remark.id];
            say(one, remark.text, readS(remark.text));
            one.silent = one.speech!.left + SELF_S;
            hush = one.speech!.left + ALL_S;
          }
        }
        if (one.body && (spot.free || one.on)) {
          const still = spot.still();
          // From room to room.
          if (!one.on && still && one.body.node.parent !== still.parent)
            one.body.node.parent = still.parent;
          one.body.step(
            frame.dt,
            walks
              ? noise
                ? { ...WALKING, mood: mind.act.mood }
                : WALKING
              : mind.act,
            one.on ? {} : spot.post,
            standing(one, frame),
          );
        } else one.body?.step(frame.dt, mind.act, spot.post);
        if (one.speech)
          one.speech.shown =
            one.body?.talk.text === one.speech.text
              ? one.body.talk.shown
              : one.speech.text.length;
      });
      return changed;
    },
    /** Heads of who may speak to the player now: what lies on the screen beside
     * them leaves the face and the words free. */
    faces: () =>
      [...all.values()].flatMap(({ body, m, unseen }) =>
        body && !unseen && m < HEAR_M
          ? [{ top: body.crown(new Vector3()), chin: body.chin(new Vector3()) }]
          : [],
      ),
    /** Above the heads of some of them, where the player sees them: for a mark. */
    heads: (ids: Iterable<string>, withinM: number) =>
      [...ids].flatMap((id) => {
        const one = all.get(id),
          still = one?.spot.still();
        if (!still || one!.unseen || one!.m > withinM || one!.speech) return [];
        const { body } = one!;
        return [
          {
            id,
            at: body
              ? body.crown(new Vector3())
              : still.getAbsolutePosition().add(new Vector3(0, 1.68, 0)),
          },
        ];
      }),
    speech: (): Speech[] =>
      [...all.values()].flatMap(({ spot, speech, body }) => {
        const still = spot.still();
        if (!speech || !still) return [];
        const at = body
          ? body.crown(new Vector3())
          : still.getAbsolutePosition().add(new Vector3(0, 1.68, 0));
        return [
          {
            id: spot.npc.id,
            name: spot.npc.name,
            text: speech.text,
            shown: speech.shown,
            at,
          },
        ];
      }),
    /** Priority score (> 0) for dressing someone ahead of the player's walking direction. */
    aheadPriority,
    /** Registered people in unopened rooms ahead of the player (even before the room node is built), walking direction first. */
    upcoming(
      roomBuilt: (roomId: string) => boolean,
      visible: ReadonlySet<string>,
      maxDistM = 35,
    ) {
      const list: { spot: PersonSpot; priority: number }[] = [];
      for (const { spot } of all.values()) {
        if (!spot.room || visible.has(spot.room)) continue;
        const built = roomBuilt(spot.room);
        if (!built) {
          if (!motion || spot.deck !== motion.deck) continue;
          const dist = Math.hypot(spot.at[0] - motion.x, spot.at[1] - motion.y);
          if (dist > maxDistM) continue;
        }
        list.push({
          spot,
          priority: aheadPriority(spot.deck, spot.at, false),
        });
      }
      list.sort((a, b) => a.priority - b.priority);
      return list;
    },
    dispose() {
      for (const one of all.values()) one.body?.dispose();
      all.clear();
    },
  };
}
export type StationPeople = ReturnType<typeof createStationPeople>;
