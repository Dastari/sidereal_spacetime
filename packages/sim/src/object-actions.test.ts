import { describe, expect, test } from "vitest";
import {
  ACTION_RULES,
  type ActionTarget,
  type ActorCondition,
  chooseActionTarget,
  defaultAction,
  objectActions,
  type OfferedAction,
  REACH_MARGIN_M,
} from "./object-actions";

const offer = (
  verb: OfferedAction["verb"],
  more: Partial<OfferedAction> = {},
): OfferedAction => ({
  id: verb,
  verb,
  label: verb,
  distanceM: 0.5,
  reachM: 1.8,
  ...more,
});
const standing: ActorCondition = { pose: "standing" },
  seated: ActorCondition = { pose: "seated" };
const why = (offers: OfferedAction[], actor: ActorCondition) =>
  objectActions(offers, actor).map((a) => a.why ?? a.key ?? "-");

describe("the list of one object", () => {
  test("the first two that are possible have the keys", () => {
    const list = objectActions(
      [
        offer("sit", { id: "a", refusal: "Taken" }),
        offer("lie", { id: "b" }),
        offer("rack", { id: "c" }),
        offer("screen", { id: "d" }),
      ],
      standing,
    );
    expect(list.map(({ id, key, allowed }) => [id, key, allowed])).toEqual([
      ["a", undefined, false],
      ["b", "E", true],
      ["c", "X", true],
      ["d", undefined, true],
    ]);
    expect(list[0]!.why).toBe("Taken");
    expect(defaultAction(list)?.id).toBe("b");
  });
  test("deleting never comes to a key, not even when nothing else is left", () => {
    const list = objectActions(
      [
        offer("crate", { id: "open", distanceM: 2 }),
        offer("crate", {
          id: "move",
          distanceM: 2,
          reachM: 3,
          clickOnly: true,
        }),
        offer("crate", { id: "delete", clickOnly: true }),
      ],
      standing,
    );
    expect(list.map(({ key, allowed }) => [key, allowed])).toEqual([
      [undefined, false],
      [undefined, true],
      [undefined, true],
    ]);
    expect(defaultAction(list)).toBeUndefined();
  });
  test("each one has its own reach", () => {
    expect(
      why(
        [
          offer("rack", { distanceM: 2.2, reachM: 2.4 }),
          offer("sit", { distanceM: 2.2, reachM: 1.6 }),
        ],
        standing,
      ),
    ).toEqual(["E", "Too far away"]);
  });
  test("it is offered a little later than the server takes it", () => {
    expect(why([offer("sit", { distanceM: 1.8 })], standing)).toEqual([
      "Too far away",
    ]);
    expect(
      why([offer("sit", { distanceM: 1.8 - REACH_MARGIN_M })], standing),
    ).toEqual(["E"]);
  });
  test("a broken distance is never near", () => {
    expect(why([offer("sit", { distanceM: Number.NaN })], standing)).toEqual([
      "Too far away",
    ]);
  });
  test("distance is said before anything else about the object", () => {
    expect(
      why([offer("sit", { distanceM: 6, refusal: "Taken" })], seated),
    ).toEqual(["Too far away"]);
  });
  test("the dead have no list", () => {
    expect(objectActions([offer("sit")], { ...standing, dead: true })).toEqual(
      [],
    );
  });
});

describe("what the body is doing", () => {
  test("another chair says why not, and nothing about the own one", () => {
    expect(why([offer("sit")], seated)).toEqual(["Stand up first"]);
    expect(objectActions([offer("stand")], standing)).toEqual([]);
    expect(why([offer("stand")], seated)).toEqual(["E"]);
  });
  test("at the helm: what the ship does, and no word about what needs hands", () => {
    const helm: ActorCondition = { pose: "helm" },
      far = { distanceM: 9 };
    expect(
      why(
        [
          offer("crate"),
          offer("sit"),
          offer("button", far),
          offer("switch", { blocked: true }),
        ],
        helm,
      ),
    ).toEqual([]);
    expect(
      why(
        [
          offer("switch", { distanceM: 0, clickOnly: true }),
          offer("salvage", far),
          offer("salvage", { refusal: "No crate on the cargo grid" }),
        ],
        helm,
      ),
    ).toEqual(["-", "Too far away", "No crate on the cargo grid"]);
  });
  test("nothing between two decks of a ship", () => {
    expect(
      why([offer("door"), offer("stand")], {
        pose: "seated",
        way: "traversal",
      }),
    ).toEqual(["Not between two decks", "Not between two decks"]);
  });
  test("a lift takes a deck, but nobody sits down in it", () => {
    expect(
      why([offer("lift"), offer("sit")], { pose: "standing", way: "link" }),
    ).toEqual(["E", "Not between two decks"]);
  });
  test("in space: hatches and the buttons on the outside", () => {
    const space: ActorCondition = { pose: "space" };
    expect(
      why(
        [
          offer("board"),
          offer("button", { outside: true }),
          offer("button"),
          offer("sit"),
        ],
        space,
      ),
    ).toEqual(["E", "-", "Only from inside", "Only from inside"]);
    expect(why([offer("button", { outside: true })], standing)).toEqual([
      "Only from outside",
    ]);
  });
  test("an arm is shorter than a step, where the rules say so", () => {
    const rules = { ...ACTION_RULES, armM: 1.2 },
      door = [offer("door", { distanceM: 1.6, reachM: 2.2 })];
    expect(objectActions(door, seated, rules)[0]!.why).toBe("Too far away");
    expect(objectActions(door, standing, rules)[0]!.key).toBe("E");
    // A little farther away than the owner's 1.3 m, and just within it.
    expect(objectActions(door, seated)[0]!.why).toBe("Too far away");
    const near = [offer("door", { distanceM: 1.15, reachM: 2.2 })];
    expect(objectActions(near, seated)[0]!.key).toBe("E");
  });
});

describe("which object is meant", () => {
  const at = (
    id: string,
    distanceM: number,
    bearing = 0,
    more: Partial<ActionTarget> = {},
  ): ActionTarget => ({ id, distanceM, bearing, usable: true, ...more });
  const choose = (
    targets: ActionTarget[],
    more: Partial<Parameters<typeof chooseActionTarget>[0]> = {},
  ) => chooseActionTarget({ targets, facing: 0, ...more });

  test("clicked, then under the pointer, then near", () => {
    const targets = [at("near", 0.5), at("under", 2), at("clicked", 30)];
    expect(choose(targets, { selected: "clicked", pointer: "under" })).toEqual({
      id: "clicked",
      by: "selected",
    });
    expect(choose(targets, { pointer: "under" })).toEqual({
      id: "under",
      by: "pointer",
    });
    expect(choose(targets)).toEqual({ id: "near", by: "near" });
    expect(choose(targets, { selected: "gone" })?.id).toBe("near");
  });
  test("the pointer does not wake up things across the hall", () => {
    expect(
      choose([at("near", 0.5), at("far", 9)], { pointer: "far" })?.id,
    ).toBe("near");
  });
  test("in front before behind, unless it is much farther", () => {
    expect(choose([at("back", 0.6, Math.PI), at("front", 1.2)])?.id).toBe(
      "front",
    );
    expect(choose([at("back", 0.3, Math.PI), at("front", 1.7)])?.id).toBe(
      "back",
    );
  });
  test("higher priority near action wins over a closer locker unless the pointer is on the locker", () => {
    const locker = at("locker", 0.3, 0);
    const airlockPanel = at("panel:cycle", 1.1, Math.PI, { priority: 1 });
    expect(choose([locker, airlockPanel])).toEqual({
      id: "panel:cycle",
      by: "near",
    });
    expect(choose([locker, airlockPanel], { pointer: "locker" })).toEqual({
      id: "locker",
      by: "pointer",
    });
  });
  test("in the airlock with a controller the way one looks decides, hatch or locker", () => {
    const locker = at("locker", 0.3, 0),
      hatch = at("hatch", 1.1, Math.PI, { byFacing: true });
    expect(choose([locker, hatch])?.id).toBe("locker");
    expect(choose([locker, hatch], { facing: Math.PI })?.id).toBe("hatch");
    // Turning round is enough, also right after the other one was meant.
    expect(
      choose([locker, hatch], { facing: Math.PI, previous: "locker" })?.id,
    ).toBe("hatch");
  });
  test("a row of lockers does not flicker while one walks past", () => {
    const seen: string[] = [];
    let previous: string | undefined;
    for (let x = 0; x <= 3; x += 0.05) {
      const jitter = Math.sin(x * 90) * 0.05,
        targets = [0, 1, 2, 3].map((n) =>
          at(
            `locker-${n}`,
            Math.hypot(n - x - jitter, 0.8),
            Math.atan2(n - x - jitter, 0.8),
          ),
        );
      previous = choose(targets, { previous })?.id;
      if (seen.at(-1) !== previous) seen.push(previous!);
    }
    expect(seen).toEqual(["locker-0", "locker-1", "locker-2", "locker-3"]);
  });
  test("what is out of use is not chosen by itself, and not kept", () => {
    expect(choose([at("a", 0.5, 0, { usable: false })])).toBeUndefined();
    expect(
      choose([at("a", 0.5, 0, { usable: false }), at("b", 1.5)], {
        previous: "a",
      })?.id,
    ).toBe("b");
  });
  test("whoever sits means their own seat until they point elsewhere", () => {
    const targets = [at("seat", 0, 0, { own: true }), at("switch", 0.5)];
    expect(choose(targets)?.id).toBe("seat");
    expect(choose(targets, { pointer: "switch" })?.id).toBe("switch");
  });
});
