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
import type { StationPoint } from "@sidereal/content/station-plan";
import { type CrewMood, talkSeconds } from "../crew/crew-talk";
import type { LivingBody, Post } from "./body";
import { createMind, type Mind, type Seen } from "./mind";

/** Bodies that move at the same time. */
const LIVING = 4;
/** They wake up this near, and stay awake a little further, metres. */
const WAKE_M = 12,
  SLEEP_M = 16,
  /** Behind a closed door they stay awake this long, seconds. */
  UNSEEN_S = 6;
/** Words carry this far, metres. */
const HEAR_M = 8.5;
/** Silence after a line: of the same person, and of everybody, seconds. */
const SELF_S = 7,
  ALL_S = 2.5;
/** So long a thank-you or a goodbye waits for its turn, seconds. */
const WISH_S = 2;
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
}
export interface PeopleFrame {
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

export function createStationPeople() {
  interface One {
    spot: PersonSpot;
    mind: Mind;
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
  }
  const all = new Map<string, One>(),
    held = new Map<string, Held>();
  let hush = 0;

  function sleep(one: One) {
    if (!one.body) return false;
    one.body.dispose();
    one.body = undefined;
    one.spot.still()?.setEnabled(true);
    return true;
  }
  async function wake(one: One, wanted: () => boolean) {
    one.waking = true;
    const body = await one.spot
      .wake(wanted)
      .finally(() => (one.waking = false));
    const still = one.spot.still();
    if (!body) return;
    if (!still || !wanted()) return body.dispose();
    body.node.parent = still.parent;
    body.node.position.copyFrom(still.position);
    body.node.rotation.copyFrom(still.rotation);
    still.setEnabled(false);
    one.mind.rest();
    one.body = body;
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

  return {
    add(spot: PersonSpot) {
      const { npc, post } = spot;
      const one: One = {
        spot,
        mind: createMind({
          id: npc.id,
          manner: npc.manner,
          trade: npc.trade,
          counterM: post.counter?.gapM,
          noticeM: spot.noticeM,
        }),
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
    /** The moving body of somebody, when they have one. */
    body: (id: string) => all.get(id)?.body,
    /** Where somebody stands now: they walk a step or two. */
    place(id: string): StationPoint | undefined {
      const one = all.get(id);
      if (!one) return undefined;
      const { at, front } = one.spot,
        { ahead, right } = one.body ? one.mind.act : { ahead: 0, right: 0 };
      return [
        at[0] + front[0] * ahead + front[1] * right,
        at[1] + front[1] * ahead - front[0] * right,
      ];
    },
    /** True when somebody changed bodies: something else is drawn now. */
    update(frame: PeopleFrame) {
      const player = frame.people[0];
      if (!player) return false;
      hush = Math.max(0, hush - frame.dt);
      let changed = false;
      for (const one of all.values())
        // Their room was released, and they with it.
        if (one.body && !one.spot.still()) {
          one.body.dispose();
          one.body = undefined;
        }
      const near: { one: One; m: number }[] = [];
      for (const one of all.values()) {
        const { spot } = one,
          m =
            spot.deck === frame.deck
              ? Math.hypot(player.at[0] - spot.at[0], player.at[1] - spot.at[1])
              : Infinity;
        one.m = m;
        one.unseen = frame.visible.has(spot.room) ? 0 : one.unseen + frame.dt;
        if (
          m < (one.body || one.waking ? SLEEP_M : WAKE_M) &&
          !(one.unseen > UNSEEN_S)
        )
          near.push({ one, m });
        else {
          one.speech = undefined;
          changed = sleep(one) || changed;
        }
      }
      near.sort((a, b) => a.m - b.m);
      const awake = frame.reducedMotion ? 0 : LIVING;
      near.forEach(({ one, m }, i) => {
        const { spot, mind } = one,
          seen = one.unseen === 0;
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
        mind.step(frame.dt, {
          people,
          busy: !!frame.busy && !held.has(spot.npc.id) && m < 4,
          held: held.get(spot.npc.id),
          bought: frame.sold.has(spot.npc.id) ? player.id : undefined,
        });
        const wished = mind.wish();
        if (wished) one.wish = { on: wished, left: WISH_S };
        else if (one.wish && (one.wish.left -= frame.dt) <= 0)
          one.wish = undefined;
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
            one.speech = undefined;
            one.body?.talk.stop();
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
          const remark = npcRemark(spot.npc, wish, frame.sharedMs, one.heard);
          if (remark) {
            one.heard = [...one.heard.slice(-5), remark.id];
            const { text } = remark,
              seconds = one.body ? talkSeconds(text) : 0;
            one.speech = { text, shown: 0, left: seconds + readS(text) };
            one.silent = one.speech.left + SELF_S;
            hush = one.speech.left + ALL_S;
            one.body?.talk.say(text);
            mind.speak(seconds + 0.6);
          }
        }
        one.body?.step(frame.dt, mind.act, spot.post);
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
    dispose() {
      for (const one of all.values()) one.body?.dispose();
      all.clear();
    },
  };
}
export type StationPeople = ReturnType<typeof createStationPeople>;
