import { expect, test } from "vitest";
import { resolveWorldStart } from "./world-start";

test("60 s on the character roster keeps the world stopped until ENTER", () => {
  let startedKey: string | undefined;
  // Simulate 60 seconds (3,600 frames) idling on the ready roster.
  for (let i = 0; i < 60; i++) {
    const step = resolveWorldStart({
      status: "ready",
      worldKey: "acct-1",
      startedKey,
      entering: false,
      enteredWorld: false,
    });
    startedKey = step.nextStartedKey;
    expect(step.worldStarted).toBe(false);
    expect(startedKey).toBeUndefined();
  }
  // Pressing ENTER starts the world cleanly.
  const onEnter = resolveWorldStart({
    status: "ready",
    worldKey: "acct-1",
    startedKey,
    entering: true,
    enteredWorld: false,
  });
  expect(onEnter.worldStarted).toBe(true);
});

test("pressing ENTER at once starts the world as soon as connection is ready", () => {
  const connecting = resolveWorldStart({
    status: "connecting",
    worldKey: "acct-1",
    startedKey: undefined,
    entering: true,
    enteredWorld: false,
  });
  expect(connecting.worldStarted).toBe(false);

  const ready = resolveWorldStart({
    status: "ready",
    worldKey: "acct-1",
    startedKey: connecting.nextStartedKey,
    entering: true,
    enteredWorld: false,
  });
  expect(ready.worldStarted).toBe(true);
});

test("cancelling back to the roster stops the world so another character starts fresh, while live play survives disconnects", () => {
  // Press ENTER for character A, then cancel back to the roster before entering.
  const firstEnter = resolveWorldStart({
    status: "ready",
    worldKey: "acct-1",
    startedKey: undefined,
    entering: true,
    enteredWorld: false,
  });
  expect(firstEnter.worldStarted).toBe(true);

  const backToRoster = resolveWorldStart({
    status: "ready",
    worldKey: "acct-1",
    startedKey: firstEnter.nextStartedKey,
    entering: false,
    enteredWorld: false,
  });
  expect(backToRoster.worldStarted).toBe(false);
  expect(backToRoster.nextStartedKey).toBeUndefined();

  // Select character B and press ENTER, then enter the world.
  const secondEnter = resolveWorldStart({
    status: "ready",
    worldKey: "acct-1",
    startedKey: backToRoster.nextStartedKey,
    entering: true,
    enteredWorld: false,
  });
  expect(secondEnter.worldStarted).toBe(true);

  const inWorld = resolveWorldStart({
    status: "ready",
    worldKey: "acct-1",
    startedKey: secondEnter.nextStartedKey,
    entering: false,
    enteredWorld: true,
  });
  expect(inWorld.worldStarted).toBe(true);
  expect(inWorld.nextStartedKey).toBe("acct-1");

  // Connection drop during play keeps the active world alive.
  const reconnecting = resolveWorldStart({
    status: "connecting",
    worldKey: "acct-1",
    startedKey: inWorld.nextStartedKey,
    entering: false,
    enteredWorld: true,
  });
  expect(reconnecting.worldStarted).toBe(true);

  // Switching to a different account identity resets.
  const otherAccount = resolveWorldStart({
    status: "ready",
    worldKey: "acct-2",
    startedKey: inWorld.nextStartedKey,
    entering: false,
    enteredWorld: false,
  });
  expect(otherAccount.worldStarted).toBe(false);
});
