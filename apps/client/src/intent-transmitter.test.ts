import { expect, it, vi } from "vitest";
import { createIntentTransmitter } from "./intent-transmitter";
import { solveFlight, pilotDesiredMotion } from "@sidereal/sim/ifcs";
import {
  LAB_FLIGHT_MASS,
  LAB_FLIGHT_ACTUATORS,
  LAB_FLIGHT_PROFILE,
} from "@sidereal/content/flight";
const idle = { throttle: 0, turn: 0, dx: 0, dy: 0, sprint: false };
const walk = { ...idle, dx: 1 };
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
function setup(send = vi.fn(async (_target: object) => {})) {
  let now = 0;
  const error = vi.fn();
  const stalled = vi.fn();
  const tx = createIntentTransmitter({
    now: () => now,
    send,
    onError: error,
    onStalled: stalled,
  });
  return {
    tx,
    send,
    error,
    stalled,
    at: (n: number) => {
      now = n;
    },
  };
}
it("suppresses redundant acknowledged idle traffic while sending changes and piloting heartbeats immediately", async () => {
  const f = setup(),
    c = {};
  expect(f.tx.offer(c, idle)).toBe(true);
  await flush();
  for (let i = 50; i <= 5000; i += 50) {
    f.at(i);
    expect(f.tx.offer(c, idle)).toBe(false);
  }
  f.at(5010);
  expect(f.tx.offer(c, walk)).toBe(true);
  await flush();
  f.at(5020);
  expect(f.tx.offer(c, idle)).toBe(true);
  await flush();
  f.at(8000);
  expect(f.tx.offer(c, idle)).toBe(false);
  // Entering piloting mode resumes the IFCS heartbeat immediately even from idle.
  f.at(8020);
  expect(f.tx.offer(c, idle, true)).toBe(true);
  await flush();
  f.at(8120);
  expect(f.tx.offer(c, idle, true)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenCalledTimes(5);
});
it("retries an unacknowledged idle send on a 1s cadence so stalled sockets are still detected", async () => {
  const f = setup(vi.fn(() => new Promise<void>(() => {}))),
    c = {};
  expect(f.tx.offer(c, idle)).toBe(true);
  await flush();
  f.at(950);
  expect(f.tx.offer(c, idle)).toBe(false);
  f.at(1000);
  expect(f.tx.offer(c, idle)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenCalledTimes(2);
  f.tx.dispose();
});
it("keeps moving commands fresh well inside the 300ms server expiry", async () => {
  const f = setup(),
    c = {};
  f.tx.offer(c, walk);
  await flush();
  f.at(50);
  expect(f.tx.offer(c, walk)).toBe(false);
  f.at(100);
  expect(f.tx.offer(c, walk)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenCalledTimes(2);
});
it("sends a fresh snapshot for a replacement socket and bounds in-flight work", async () => {
  let complete!: () => void;
  const f = setup(
      vi.fn(
        () =>
          new Promise<void>((r) => {
            complete = r;
          }),
      ),
    ),
    a = {},
    b = {};
  f.tx.offer(a, idle);
  await flush();
  f.at(999);
  expect(f.tx.offer(a, walk)).toBe(true);
  complete();
  await flush();
  expect(f.tx.offer(b, idle)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenLastCalledWith(b, idle);
  complete();
  await flush();
});
it("backs off reducer errors and does not report late disposed failures", async () => {
  const f = setup(
      vi.fn(async () => {
        throw new Error("denied");
      }),
    ),
    c = {};
  f.tx.offer(c, walk);
  await flush();
  expect(f.error).toHaveBeenCalledOnce();
  f.at(50);
  expect(f.tx.offer(c, walk)).toBe(false);
  f.at(1000);
  expect(f.tx.offer(c, walk)).toBe(true);
  f.tx.dispose();
  await flush();
  expect(f.error).toHaveBeenCalledOnce();
  expect(f.tx.offer(c, idle)).toBe(false);
});

it("replaces an old socket with an indefinitely pending send and ignores its late rejection", async () => {
  const a = {},
    b = {};
  let rejectOld!: (error: unknown) => void;
  const send = vi.fn((target: object) =>
    target === a
      ? new Promise<void>((_, reject) => {
          rejectOld = reject;
        })
      : Promise.resolve(),
  );
  const f = setup(send);
  expect(f.tx.offer(a, walk)).toBe(true);
  await flush();
  expect(f.tx.offer(b, idle)).toBe(true);
  await flush();
  expect(send).toHaveBeenLastCalledWith(b, idle);
  rejectOld(Error("old socket closed"));
  await flush();
  expect(f.error).not.toHaveBeenCalled();
  f.at(100);
  expect(f.tx.offer(b, walk)).toBe(true);
  await flush();
  expect(send).toHaveBeenCalledTimes(3);
  f.tx.dispose();
});
it("keeps held controls and releases flowing before earlier acknowledgements", async () => {
  const c = {},
    send = vi.fn(() => new Promise<void>(() => {})),
    f = setup(send);
  f.tx.offer(c, walk);
  await flush();
  f.at(100);
  expect(f.tx.offer(c, walk)).toBe(true);
  await flush();
  f.at(110);
  expect(f.tx.offer(c, idle)).toBe(true);
  await flush();
  expect(send).toHaveBeenLastCalledWith(c, idle);
  f.at(200);
  f.tx.offer(c, walk);
  f.tx.dispose();
  await flush();
  expect(send).toHaveBeenCalledTimes(3);
});

it("waits for a busy server, and asks for a replacement socket once when no answer comes", async () => {
  const c = {},
    answers: (() => void)[] = [],
    send = vi.fn(() => new Promise<void>((done) => answers.push(done))),
    f = setup(send);
  const offer = async (from: number, to: number) => {
    for (let at = from; at < to; at += 100) {
      f.at(at);
      f.tx.offer(c, idle, true);
      await flush();
    }
  };
  await offer(0, 6000);
  expect(send).toHaveBeenCalledTimes(30);
  for (const done of answers.splice(0)) done();
  await flush();
  expect(f.stalled).not.toHaveBeenCalled();
  send.mockClear();
  await offer(6000, 15_000);
  expect(send).toHaveBeenCalledTimes(30);
  expect(f.stalled).toHaveBeenCalledExactlyOnceWith(c);
  expect(f.tx.offer({}, idle, true)).toBe(true);
  await flush();
  expect(send).toHaveBeenCalledTimes(31);
});

it("keeps IFCS enabled through released-input braking, even with delayed ACKs", async () => {
  let now = 0,
    lastInput = -Infinity;
  const c = {},
    intent = { ...idle, throttle: 1 };
  const tx = createIntentTransmitter({
    now: () => now,
    send: async () => {
      lastInput = now;
      // The server accepts input immediately; the response can be delayed.
      await new Promise<void>(() => {});
    },
    onError: vi.fn(),
    onStalled: vi.fn(),
  });
  let motion = { x: 0, y: 0, vx: 0, vy: 10, heading: 0, omega: 0 };
  for (now = 0; now <= 2200; now += 50) {
    tx.offer(c, now < 200 ? intent : idle, true);
    await flush();
    expect(now - lastInput).toBeLessThan(300);
    if (now >= 200) {
      const before = motion.vy;
      for (let step = 0; step < 3; step++) {
        motion = solveFlight(
          motion,
          pilotDesiredMotion(motion, idle, 30, 12, 0.65),
          LAB_FLIGHT_MASS,
          LAB_FLIGHT_ACTUATORS,
          now - lastInput < 300,
          LAB_FLIGHT_PROFILE,
        ).motion;
      }
      expect(motion.vy).toBeLessThan(before);
    }
  }
  tx.dispose();
});

it("ignores an older failure after newer input has been accepted", async () => {
  let reject!: (e: unknown) => void;
  const send = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((_, r) => {
          reject = r;
        }),
    )
    .mockResolvedValue(undefined);
  const f = setup(send),
    c = {};
  f.tx.offer(c, walk);
  await flush();
  f.at(100);
  f.tx.offer(c, idle, true);
  await flush();
  reject(Error("old request"));
  await flush();
  expect(f.error).not.toHaveBeenCalled();
  f.at(200);
  expect(f.tx.offer(c, idle, true)).toBe(true);
});
const stalePower = new Error(
  "SenderError: Ship power state is stale; wait for the next server power tick",
);
const ahead = { ...idle, throttle: 1 };
it("tries again after two world steps and only sends the latest controls", async () => {
  const f = setup(),
    c = {};
  f.send.mockRejectedValueOnce(stalePower);
  f.tx.offer(c, ahead, true);
  await flush();
  f.at(50);
  expect(f.tx.offer(c, ahead, true)).toBe(false);
  f.at(100);
  expect(f.tx.offer(c, { ...idle, turn: -1 }, true)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenLastCalledWith(c, { ...idle, turn: -1 });
  expect(f.error).not.toHaveBeenCalled();
});
it("allows an immediate brake without replaying thrust", async () => {
  const f = setup(),
    c = {};
  f.send.mockRejectedValueOnce(stalePower);
  f.tx.offer(c, ahead, true);
  await flush();
  expect(f.tx.offer(c, idle, true)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenLastCalledWith(c, idle);
});
it("asks again at most every 100 ms and tells the pilot when the server stays behind", async () => {
  const f = setup(),
    c = {};
  f.send.mockRejectedValue(stalePower);
  for (let i = 0; i <= 8; i++) {
    f.at(i * 50);
    f.tx.offer(c, ahead, true);
    await flush();
  }
  expect(f.error).toHaveBeenCalledExactlyOnceWith(stalePower);
  expect(f.send).toHaveBeenCalledTimes(4);
});
it("keeps steering when a command waited too long in the server's queue", async () => {
  const f = setup(),
    c = {};
  f.send.mockRejectedValueOnce(
    new Error(
      "SenderError: Steering command arrived too late; send the current controls again",
    ),
  );
  f.tx.offer(c, ahead, true);
  await flush();
  f.at(100);
  expect(f.tx.offer(c, { ...idle, turn: -1 }, true)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenLastCalledWith(c, { ...idle, turn: -1 });
  expect(f.error).not.toHaveBeenCalled();
});
it("never retries a control refusal as a stale tick", async () => {
  const f = setup(),
    c = {};
  f.send.mockRejectedValue(new Error("Occupy a control station"));
  f.tx.offer(c, ahead, true);
  await flush();
  expect(f.error).toHaveBeenCalledOnce();
  expect(f.tx.offer(c, ahead, true)).toBe(false);
});

it("keeps the current turn responsive across a damage rebuild", async () => {
  const f = setup(),
    c = {};
  f.send.mockRejectedValueOnce(
    new Error("SenderError: Ship systems recalculating after damage"),
  );
  f.tx.offer(c, ahead, true);
  await flush();
  f.at(50);
  expect(f.tx.offer(c, ahead, true)).toBe(false);
  f.at(100);
  expect(f.tx.offer(c, { ...idle, turn: -1 }, true)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenLastCalledWith(c, { ...idle, turn: -1 });
  expect(f.error).not.toHaveBeenCalled();
});

it("clears pending intents on disconnect reset and ignores late rejections on the same connection object", async () => {
  const f = setup();
  const c = {};
  let rejectOld!: (err: Error) => void;
  f.send.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectOld = reject;
      }),
  );
  expect(f.tx.offer(c, ahead, true)).toBe(true);
  await flush();

  // Disconnect resets transmitter without waiting for a new connection ref.
  f.tx.reset();
  rejectOld(new Error("UnknownCallResultError"));
  await flush();
  expect(f.error).not.toHaveBeenCalled();

  // Recovery on the SAME connection object immediately accepts fresh intent.
  expect(f.tx.offer(c, idle, true)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenCalledTimes(2);
  expect(f.send).toHaveBeenLastCalledWith(c, idle);
});

it("paces repeats under load and returns to 100 ms as replies arrive", async () => {
  const c = {},
    answers: (() => void)[] = [],
    f = setup(vi.fn(() => new Promise<void>((done) => answers.push(done))));
  for (const intent of [walk, ahead, idle]) {
    const pilot = intent !== walk;
    f.tx.reset();
    for (const at of [0, 100, 200, 300, 400, 450, 500]) {
      f.at(at);
      expect(f.tx.offer(c, intent, pilot)).toBe(at <= 300 || at === 500);
      await flush();
    }
    for (const done of answers.splice(0)) done();
    await flush();
    f.at(600);
    expect(f.tx.offer(c, intent, pilot)).toBe(true);
    await flush();
    answers.pop()!();
    await flush();
  }
});

it("leaves room for steering and braking even behind a queue of held thrust", async () => {
  const c = {},
    f = setup(vi.fn(() => new Promise<void>(() => {})));
  for (let at = 0; at < 7000; at += 50) {
    f.at(at);
    f.tx.offer(c, ahead, true);
    await flush();
  }
  expect(f.send).toHaveBeenCalledTimes(30);
  f.at(7000);
  expect(f.tx.offer(c, { ...ahead, turn: 1 }, true)).toBe(true);
  f.at(7050);
  expect(f.tx.offer(c, idle, true)).toBe(true);
  await flush();
  expect(f.send).toHaveBeenLastCalledWith(c, idle);
  expect(f.tx.offer(c, ahead, true)).toBe(false);
  f.at(8000);
  f.tx.offer(c, idle, true);
  expect(f.stalled).toHaveBeenCalledExactlyOnceWith(c);
  f.tx.dispose();
});
