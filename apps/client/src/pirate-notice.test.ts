import { expect, it } from "vitest";
import { pirateMark, pirateNotice } from "./pirate-notice";

type Db = Parameters<typeof pirateNotice>[0];
const world = (
  stage: string | undefined,
  it?: { x: number; y: number },
  patrol?: string,
  tooSmall = false,
  attackMicros = 20_000_000n,
) => {
  const ships: Record<string, object | undefined> = {
    // The bow points to -x.
    own: { x: 1000, y: 0, heading: Math.PI / 2 },
    pirate: it,
  };
  return {
    ownPirateNotices: {
      iter: () =>
        (stage
          ? [
              {
                ...{ shipId: "pirate", stage, name: "" },
                ...{ stageMicros: 0n, attackMicros, fromLevel: 8 },
                tooSmall,
              },
            ]
          : []
        ).values(),
    },
    ownPatrolNotices: {
      iter: () =>
        (patrol
          ? [{ shipId: "watch", name: "Fiddler", stage: patrol }]
          : []
        ).values(),
    },
    visibleShipMotion: { shipId: { find: (id: string) => ships[id] } },
  } as unknown as Db;
};
const text = (db: Db, outside?: string, now = 0, helmOut = false) => {
  const notice = pirateNotice(db, "own", { outside, helmOut }, now);
  return notice && [notice.title, ...notice.lines].join(" ");
};

it("says where the pirate is, or that the ship cannot see it", () => {
  expect(text(world("warning"))).toContain("Too far away");
  expect(text(world("warning", { x: 684, y: 0 }), "Tab")).toContain(
    "Ahead, 320 m away. Tab looks outside.",
  );
  // North of a ship that flies west is starboard.
  expect(text(world("attack", { x: 1000, y: 232 }))).toContain(
    "To starboard, 230 m away.",
  );
  expect(text(world("attack", { x: 1000, y: -232 }))).toContain("To port");
  expect(text(world("watching"))).toContain("only from level 8 on");
  expect(text(world("watching", undefined, undefined, true))).toContain(
    "no cargo from a ship this small",
  );
});

it("tells once that the pirate stopped, and nothing to a ship that met none", () => {
  text(world("attack"));
  expect(text(world(undefined, { x: 800, y: 0 }), "", 50)).toContain(
    "lets you go",
  );
  expect(text(world(undefined, { x: 800, y: 0 }), "", 59)).toContain(
    "lets you go",
  );
  expect(text(world(undefined), "", 61)).toBeUndefined();
  expect(text(world(undefined), "", 62)).toBeUndefined();
  // Beaten is an end of its own.
  text(world("attack"));
  expect(text(world("beaten"))).toContain("given up");
  // The wreck is what the fight pays, so it says where that is.
  expect(text(world("beaten", { x: 1000, y: 232 }))).toContain(
    "yours for 30 minutes. To starboard, 230 m away.",
  );
  expect(text(world(undefined), "", 80)).toBeUndefined();
});

it("tells a pilot with a broken helm what to do, until it is mended", () => {
  text(world("attack"));
  const later = (now: number, helmOut: boolean) =>
    text(world(undefined), "", now, helmOut);
  expect(later(50, true)).toContain("patch the helm");
  expect(later(90, true)).toContain("patch the helm");
  expect(later(91, false)).toBeUndefined();
});

it("says that the patrol of a station comes, and what it does", () => {
  const says = (stage: string, patrol: string) =>
    text(world(stage, { x: 684, y: 0 }, patrol));
  expect(says("warning", "coming")).toContain("Help is on its way: Fiddler");
  expect(says("attack", "warning")).toContain("Fiddler tells it to stop");
  expect(says("attack", "home")).not.toContain("Fiddler");
  expect(says("leaving", "attack")).toContain("driven it off");
});

it("names the key that lets the guns shoot back, and marks the pirate while it can be seen", () => {
  const db = world("attack", { x: 684, y: 0 }),
    lines = (on: boolean) =>
      pirateNotice(db, "own", { returnFire: { key: "T", on } })!.lines.join();
  expect(lines(false)).toContain("T: your guns shoot back");
  expect(lines(true)).toContain("by themselves");
  expect(pirateMark(db)).toMatchObject({ x: 684, y: 0, wreck: false });
  expect(pirateMark(world("beaten", { x: 684, y: 0 }))?.wreck).toBe(true);
  expect(pirateMark(world("attack"))).toBeUndefined();
  expect(pirateMark(world("leaving", { x: 684, y: 0 }))).toBeUndefined();
});

it("offers payment only for a current demand, and avoids promising safety on loss of sight", () => {
  const db = world("warning", { x: 800, y: 0 });
  const replies: string[][] = [];
  const opts = {
    payment: {
      key: "R",
      send: (key: string, id: string) => replies.push([key, id]),
    },
  };
  expect(pirateNotice(db, "own", opts)?.action).toBeUndefined();
  const offer = { shipId: "pirate", kind: "toll", credits: 8n, since: 0n };
  db.ownFlightCalls = {
    shipId: { find: () => offer },
  } as unknown as Db["ownFlightCalls"];
  expect(pirateNotice(db, "own")?.action).toBeUndefined();
  const button = pirateNotice(db, "own", opts)?.action;
  expect(button?.label).toBe("Pay 8 cr · R");
  button?.run();
  expect(replies).toEqual([["space:ship:pirate", "radio:pirate:toll:0:8"]]);
  const expired = world("warning", { x: 800, y: 0 }, undefined, false, 0n);
  expired.ownFlightCalls = db.ownFlightCalls;
  expect(pirateNotice(expired, "own", opts)?.action).toBeUndefined();
  offer.since++;
  expect(pirateNotice(db, "own", opts)?.action).toBeUndefined();
  expect(text(world(undefined))).toContain("out of sight");
});
