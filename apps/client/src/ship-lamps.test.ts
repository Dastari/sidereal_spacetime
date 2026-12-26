import { expect, it, vi } from "vitest";
import {
  createSpotAim,
  helmLamps,
  shipLampStates,
  SPOT_SEND_MS,
} from "./ship-lamps";

it("shows the helm only the lamps that the ship has, front lights on until the server says otherwise", () => {
  const front = [{ component: "front-light.sm" }],
    both = [...front, { component: "spot-light.md" }];
  expect(helmLamps([{ component: "radiator.md" }], undefined)).toBeUndefined();
  expect(helmLamps(front, undefined)).toEqual({ front: true });
  expect(helmLamps(both, { front: false, spot: true })).toEqual({
    front: false,
    spot: true,
  });
  const row = { shipId: "a", front: true, spot: true, out: "l,r" };
  expect(shipLampStates([row], [{ shipId: "a", heading: 1 }]).get("a")).toEqual(
    { ...{ front: true, spot: true }, heading: 1, out: new Set(["l", "r"]) },
  );
});

it("sends the direction of the spot light a few times a second at most, and only while somebody can see it", () => {
  const send = vi.fn(),
    spot = createSpotAim(send),
    seen = () => true;
  // The pointer moves in every picture for one second.
  for (let ms = 0; ms < 1000; ms += 16) spot.aim("s", ms / 500, seen, ms);
  expect(send.mock.calls.length).toBeGreaterThan(2);
  expect(send.mock.calls.length).toBeLessThanOrEqual(1000 / SPOT_SEND_MS);
  send.mockClear();
  // It rests, or trembles.
  const last = 992 / 500;
  spot.aim("s", last, seen, 2000);
  send.mockClear();
  for (let ms = 2300; ms < 4000; ms += 16)
    spot.aim("s", last + 0.01 * Math.sin(ms), seen, ms);
  expect(send).not.toHaveBeenCalled();
  // Alone, nothing is sent; whoever comes by is told at once.
  for (let ms = 5000; ms < 6000; ms += 16) spot.aim("s", -1, () => false, ms);
  expect(send).not.toHaveBeenCalled();
  spot.aim("s", -1, seen, 6300);
  expect(send).toHaveBeenCalledExactlyOnceWith(-1);
});
