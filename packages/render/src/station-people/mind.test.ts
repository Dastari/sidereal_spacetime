import { expect, it } from "vitest";
import type { NpcManner, NpcTrade } from "@sidereal/content/npcs";
import { NPC_MANNERS, NPC_TRADES, npcsOf } from "@sidereal/content/npcs";
import { jobHands, type Job } from "./hands";
import { createMind, type Act, type Seen } from "./mind";

const DT = 1 / 30;
const keeper = (manner: NpcManner, trade: NpcTrade = "goods", id = "k") =>
  createMind({ id, manner, trade, counterM: 0.7 });
type Mind = ReturnType<typeof keeper>;
interface Told {
  busy?: boolean;
  bought?: string;
  chat?: { ahead: number; right: number; speaks: boolean };
}
/** Runs a mind; `where` is the player's place at a time, seconds. */
function live(
  mind: Mind,
  seconds: number,
  where: (t: number) => Omit<Seen, "id"> | undefined,
  each: (act: Readonly<Act>, t: number) => void = () => {},
  told: (t: number) => Told = () => ({}),
) {
  const said: string[] = [];
  for (let i = 0; i < seconds / DT; i++) {
    const t = i * DT,
      at = where(t);
    mind.step(DT, {
      people: at ? [{ id: "self", ...at }] : [],
      busy: false,
      ...told(t),
    });
    const wish = mind.wish();
    if (wish) said.push(wish);
    each(mind.act, t);
  }
  return said;
}
const nobody = () => undefined;

it("does several jobs of the trade, and everybody in their own order", () => {
  for (const manner of NPC_MANNERS)
    for (const trade of NPC_TRADES) {
      const done = new Set<Job>();
      live(keeper(manner, trade), 180, nobody, ({ job }) => done.add(job));
      expect(done.size, `${manner} ${trade}`).toBeGreaterThanOrEqual(4);
    }
  const day = (id: string) => {
    const jobs: string[] = [];
    live(keeper("dry", "bar", id), 90, nobody, ({ job }, t) => {
      if (jobs.at(-1)?.split("@")[0] !== job)
        jobs.push(`${job}@${t.toFixed(1)}`);
    });
    return jobs.join(" ");
  };
  expect(day("a")).toBe(day("a"));
  expect(day("a")).not.toBe(day("b"));
});

it("never jumps: body and hands move no faster than people do", () => {
  for (const npc of npcsOf("keystone").slice(0, 8)) {
    const mind = createMind({
      ...npc,
      counterM: npc.at.shopId!.startsWith("kiosk") ? undefined : 0.7,
    });
    let before: Act | undefined;
    live(
      mind,
      120,
      (t) =>
        t % 40 < 25
          ? { ahead: 1.6 + Math.sin(t) * 0.4, right: Math.cos(t / 3) * 2.5 }
          : undefined,
      (act) => {
        if (before) {
          expect(
            Math.hypot(act.ahead - before.ahead, act.right - before.right) / DT,
          ).toBeLessThan(0.8);
          expect(Math.abs(act.yaw - before.yaw) / DT).toBeLessThan(3.2);
        }
        // Never into the counter, never with the back to it.
        expect(act.ahead).toBeLessThan(0.5);
        expect(act.ahead).toBeGreaterThan(-0.05);
        expect(Math.abs(act.yaw)).toBeLessThan(1.12);
        before = { ...act };
      },
    );
  }
});

it("has hands only where arms reach, and above the counter", () => {
  const counter = { topM: 0.9, aheadM: 0.23 };
  for (const job of [
    "lean",
    "type",
    "wipe",
    "tablet",
    "fold",
    "hips",
    "chin",
    "stretch",
  ] as const)
    for (let t = 0; t < 14; t += 0.1) {
      const hands = jobHands(job, t, counter);
      for (const [side, hand] of Object.entries(hands)) {
        const shoulder = side === "R" ? 0.24 : -0.27,
          [x, y, z] = hand.at,
          reach = Math.hypot(x - shoulder, y - 0.985, z);
        expect(reach, `${job} ${side} ${t.toFixed(1)}`).toBeLessThan(0.52);
        if (-z > counter.aheadM && job !== "tablet")
          expect(y, `${job} ${side}`).toBeGreaterThanOrEqual(0.93);
      }
    }
});

it("turns its eyes to who comes, then the body when the neck is not enough", () => {
  const mind = keeper("dry");
  live(mind, 5, nobody);
  let looked = 0,
    turned = 0;
  live(
    mind,
    3,
    () => ({ ahead: 1.5, right: 3 }),
    (act, t) => {
      if (act.look && !looked) looked = t + DT;
      if (act.yaw < -0.35 && !turned) turned = t + DT;
    },
  );
  expect(looked).toBeGreaterThan(0);
  expect(turned).toBeGreaterThan(looked);
});

it("looks away sometimes, and goes back to work when it is alone", () => {
  const mind = keeper("cheerful");
  let away = 0,
    at = 0;
  const seen = (t: number) => ({ ahead: 1.8, right: t < 60 ? 0.3 : 0.3 });
  live(mind, 60, seen, ({ look }, t) => {
    if (t < 2) return;
    if (look?.ahead === 1.8) at++;
    else away++;
  });
  expect(at / (at + away)).toBeGreaterThan(0.6);
  expect(away).toBeGreaterThan(15);
  live(mind, 8, nobody);
  const jobs = new Set<string>();
  live(mind, 60, nobody, ({ job, look }) => {
    jobs.add(job);
    if (look) expect(Math.hypot(look.ahead, look.right)).toBeLessThan(2.4);
  });
  expect(jobs.size).toBeGreaterThan(2);
});

it("greets once, thanks after the window is closed, and says goodbye", () => {
  let greeted = 0,
    thanked = 0,
    parted = 0;
  const all = 40;
  for (let i = 0; i < all; i++) {
    const mind = keeper("cheerful", "guns", `k${i}`);
    live(mind, 2, nobody);
    const hello = live(mind, 8, () => ({ ahead: 1.8, right: 0 }));
    expect(hello.filter((w) => w === "greet").length).toBeLessThanOrEqual(1);
    greeted += hello.length;
    const quiet = live(
      mind,
      6,
      () => ({ ahead: 1.8, right: 0 }),
      undefined,
      (t) => ({
        busy: true,
        bought: Math.abs(t - 3) < DT / 2 ? "self" : undefined,
      }),
    );
    expect(quiet).toEqual([]);
    thanked += live(mind, 3, () => ({ ahead: 1.8, right: 0 })).filter(
      (w) => w === "buy",
    ).length;
    const bye = live(mind, 4, (t) => ({ ahead: 1.8 + t * 1.5, right: 0 }));
    parted += bye.filter((w) => w === "leave").length;
    // Back in a minute later: they know each other.
    live(mind, 30, nobody);
    expect(live(mind, 6, () => ({ ahead: 1.8, right: 0 }))).not.toContain(
      "greet",
    );
  }
  for (const often of [greeted, thanked, parted]) {
    expect(often / all).toBeGreaterThan(0.7);
    expect(often / all).toBeLessThanOrEqual(1);
  }
});

it("thanks only the one who bought", () => {
  let thanked = 0;
  for (let i = 0; i < 40; i++) {
    const mind = keeper("cheerful", "guns", `t${i}`);
    const step = (bought?: string) => {
      mind.step(DT, {
        people: [
          { id: "self", ahead: 1.8, right: 0.6 },
          { id: "mate", ahead: 1.7, right: -0.6 },
        ],
        busy: false,
        bought,
      });
      return mind.wish();
    };
    for (let n = 0; n < 150; n++) step();
    // Somebody who is not here, as far as they can see.
    const nobodyHere = [
      step("far"),
      ...Array.from({ length: 60 }, () => step()),
    ];
    expect(nobodyHere).not.toContain("buy");
    const after = [step("self"), ...Array.from({ length: 60 }, () => step())];
    if (after.includes("buy")) thanked++;
  }
  expect(thanked).toBeGreaterThan(28);
});

it("mostly keeps quiet", () => {
  for (const manner of NPC_MANNERS) {
    const said = live(keeper(manner), 600, () => ({ ahead: 1.9, right: 0.4 }));
    expect(said.length, manner).toBeLessThan(11);
    // Out of reach, but in the room.
    const alone = live(keeper(manner), 600, () => ({ ahead: 6, right: 0.4 }));
    expect(alone.length, manner).toBeGreaterThan(0);
    expect(alone.length, manner).toBeLessThan(10);
  }
});

it("serves who stands at the counter, not who walks by", () => {
  const mind = keeper("brisk");
  const both = (busyRight: number) => ({
    people: [
      { id: "self", ahead: 4.5, right: busyRight },
      { id: "mate", ahead: 1.7, right: 0 },
    ],
    busy: false,
  });
  for (let i = 0; i < 90; i++) mind.step(DT, both(Math.sin(i / 10) * 3));
  expect(mind.target).toBe("mate");
});

it("stays with somebody who talks to it for real", () => {
  const mind = keeper("bored");
  live(mind, 3, () => ({ ahead: 1.8, right: 0 }));
  for (let i = 0; i < 900; i++) {
    mind.step(DT, {
      people: [{ id: "self", ahead: 1.8, right: 0 }],
      busy: false,
      held: { mood: "worried" },
    });
    expect(mind.wish()).toBeUndefined();
    expect(mind.act.mood).toBe("worried");
    if (i > 60) expect(mind.act.look?.ahead).toBe(1.8);
  }
});

it("looks at the mate in a chat, turns to them, and greets later who came", () => {
  const guard = () =>
      createMind({ id: "g", manner: "cheerful", trade: "watch" }),
    beside = { ahead: 0.4, right: 2 },
    mind = guard(),
    looks: number[] = [];
  const said = live(
    mind,
    20,
    () => ({ ahead: 2, right: 0 }),
    (act, t) => {
      if (t > 3 && act.look?.up === undefined) looks.push(act.look!.right);
    },
    (t) => ({
      chat:
        t < 20 ? { ...beside, speaks: Math.floor(t / 3) % 2 === 0 } : undefined,
    }),
  );
  expect(said).not.toContain("greet");
  expect(new Set(looks)).toEqual(new Set([2]));
  // To their right is a negative turn.
  expect(mind.act.yaw).toBeLessThan(-0.6);
  live(mind, 6, () => ({ ahead: 2, right: 0 }));
  expect(Math.abs(mind.act.yaw)).toBeLessThan(0.6);
});

it("keeps who sits on the chair", () => {
  for (const manner of NPC_MANNERS) {
    const mind = createMind({
        id: manner,
        manner,
        trade: "visitor",
        seated: true,
      }),
      jobs = new Set<Job>();
    live(
      mind,
      90,
      (t) => ({ ahead: 1.5, right: Math.sin(t / 5) * 2 }),
      (act) => {
        jobs.add(act.job);
        expect([act.ahead, act.right, act.yaw]).toEqual([0, 0, 0]);
        expect(act.gesture).toBeUndefined();
      },
    );
    expect([...jobs].every((job) => job === "rest" || job === "tablet")).toBe(
      true,
    );
  }
});
