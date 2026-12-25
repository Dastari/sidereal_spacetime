import { expect, test } from "vitest";
import { onePress, SWITCH_REST_MS } from "./one-press";
import type { ObjectTip } from "./object-tip";

const tip = (name: string): ObjectTip => ({
  object: { id: name, name, box: [0, 0, 0, 1, 1, 1], offers: [] },
  by: "pointer",
  rows: [{ id: "switch:" + name, label: "Switch on", key: "E", allowed: true }],
  commands: new Map([
    ["switch:" + name, { kind: "object", action: "switch:" + name }],
  ]),
});

test("while the answer is open the prompt stays on the pressed reactor and takes no press (#1220)", () => {
  for (const answerMs of [300, 1500]) {
    let now = 0;
    const press = onePress(() => now);
    press.begin(tip("port reactor"), "switch:port reactor");
    now = answerMs - 1;
    const waiting = press.shown()!;
    expect(waiting.object.name).toBe("port reactor");
    expect(waiting.rows[0]).toMatchObject({
      allowed: false,
      why: "Waiting for the answer",
    });
    expect(waiting.rows[0].key).toBeUndefined();
    expect(waiting.commands.size).toBe(0);
    // A press made just before the answer must not switch it back.
    now = answerMs;
    press.answered();
    now += SWITCH_REST_MS - 1;
    expect(press.shown()).toBeDefined();
    now += 1;
    expect(press.shown()).toBeUndefined();
  }
});
