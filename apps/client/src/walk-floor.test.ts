import { describe, expect, it } from "vitest";
import { createWalkFloor } from "./walk-floor";

const setup = () => {
  let time = 0,
    refuse = false;
  const told: string[] = [];
  const floor = createWalkFloor<object>({
    now: () => time,
    tell: (_c, id) => {
      told.push(id);
      return refuse
        ? Promise.reject(Error("Not on that floor"))
        : Promise.resolve();
    },
  });
  return {
    floor,
    told,
    wait: async (ms: number) => {
      await Promise.resolve();
      await Promise.resolve();
      time += ms;
    },
    refuse: (on: boolean) => (refuse = on),
  };
};

describe("the floor of the walk commands", () => {
  const c = {};
  it("is told once for each change, connection and character", () => {
    const { floor, told } = setup();
    for (const id of [undefined, "ship", "ship", "station", "station", "ship"])
      floor.offer(c, "ada", id);
    expect(told).toEqual(["ship", "station", "ship"]);
    floor.offer({}, "ada", "ship");
    floor.offer(c, "ada", "ship");
    floor.offer(c, "bo", "ship");
    expect(told).toHaveLength(6);
  });
  it("is told again after a refusal, but not for ever", async () => {
    const { floor, told, wait, refuse } = setup();
    refuse(true);
    floor.offer(c, "ada", "ship");
    await wait(100);
    floor.offer(c, "ada", "ship");
    expect(told).toHaveLength(1);
    for (let i = 0; i < 20; i++) {
      await wait(250);
      floor.offer(c, "ada", "ship");
    }
    expect(told).toHaveLength(8);
    refuse(false);
    floor.offer(c, "ada", "station");
    await wait(1000);
    floor.offer(c, "ada", "station");
    expect(told.slice(8)).toEqual(["station"]);
  });
});
