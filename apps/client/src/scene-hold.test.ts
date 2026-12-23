import { expect, it } from "vitest";
import { createSceneHold, RESUME_MS } from "./scene-hold";

const aboard = { key: "aboard", scene: "rooms" },
  nowhere = { key: "nowhere", scene: "outside" };

it("follows the rows while the connection stands", () => {
  const hold = createSceneHold<string>();
  expect(hold(nowhere, { started: false, ready: false, now: 0 })).toEqual({
    ...nowhere,
    held: false,
  });
  expect(hold(aboard, { started: true, ready: true, now: 1 })).toEqual({
    ...aboard,
    held: false,
  });
  expect(hold(nowhere, { started: true, ready: true, now: 2 }).scene).toBe(
    "outside",
  );
});

it("keeps the place through a drop until the character is in it again", () => {
  const hold = createSceneHold<string>();
  hold(aboard, { started: true, ready: true, now: 0 });
  for (const now of [10, 60_000])
    expect(hold(nowhere, { started: true, ready: false, now })).toEqual({
      ...aboard,
      held: true,
    });
  // Connected, but the server has not let the character in yet.
  expect(hold(nowhere, { started: true, ready: true, now: 60_100 })).toEqual({
    ...aboard,
    held: true,
  });
  expect(hold(aboard, { started: true, ready: true, now: 60_300 })).toEqual({
    ...aboard,
    held: false,
  });
  // From here on it is an ordinary walk out of the ship again.
  expect(hold(nowhere, { started: true, ready: true, now: 60_400 }).held).toBe(
    false,
  );
});

it("shows the new place when the old one does not come back", () => {
  const hold = createSceneHold<string>();
  hold(aboard, { started: true, ready: true, now: 0 });
  hold(nowhere, { started: true, ready: false, now: 1_000 });
  const back = 5_000;
  expect(hold(nowhere, { started: true, ready: true, now: back }).held).toBe(
    true,
  );
  // A second drop starts the wait again.
  hold(nowhere, { started: true, ready: false, now: back + 1_000 });
  hold(nowhere, { started: true, ready: true, now: back + 2_000 });
  expect(
    hold(nowhere, { started: true, ready: true, now: back + RESUME_MS }).held,
  ).toBe(true);
  expect(
    hold(nowhere, {
      started: true,
      ready: true,
      now: back + 2_000 + RESUME_MS,
    }),
  ).toEqual({ ...nowhere, held: false });
});

it("lets go when the account's world ends", () => {
  const hold = createSceneHold<string>();
  hold(aboard, { started: true, ready: true, now: 0 });
  hold(nowhere, { started: true, ready: false, now: 1 });
  expect(hold(nowhere, { started: false, ready: false, now: 2 })).toEqual({
    ...nowhere,
    held: false,
  });
});
