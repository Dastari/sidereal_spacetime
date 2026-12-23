import { expect, it, vi } from "vitest";
import { createReleaseWatch, programOf } from "./new-release";

const page = (name: string) =>
  `<html><head><script src="/assets/asset-list-${name}.js"></script><script type="module" crossorigin src="/assets/index-${name}.js"></script></head></html>`;

function create(own = page("a")) {
  let clock = 0;
  const f = {
    live: page("a") as string | undefined,
    hidden: false,
    busy: false,
    read: vi.fn(async () => f.live),
    dispose: vi.fn(),
    later: () => {},
    show: vi.fn((later: () => void) => {
      f.later = later;
      return { dispose: f.dispose };
    }),
    pass(ms: number) {
      for (const end = clock + ms; clock < end; clock += 500) watch.look();
    },
  };
  const watch = createReleaseWatch({
    page: own,
    read: f.read,
    hidden: () => f.hidden,
    busy: () => f.busy,
    show: f.show,
    now: () => clock,
  });
  return { ...f, f, watch };
}

it("knows a release by the program files its page names", () => {
  expect(programOf(page("a"))).toBe(
    "/assets/asset-list-a.js /assets/index-a.js",
  );
  expect(programOf(page("a"))).not.toBe(programOf(page("b")));
  expect(programOf("<h1>502 Bad Gateway</h1>")).toBe("");
  expect(programOf('<script type="module" src="/src/main.tsx"></script>')).toBe(
    "",
  );
});

it("says once that a newer release is live, and takes it back", async () => {
  const { f, watch } = create();
  f.pass(60_000);
  await watch.check();
  f.pass(60_000);
  expect(f.show).not.toHaveBeenCalled();
  f.live = page("b");
  await watch.check();
  f.pass(60_000);
  expect(f.show).toHaveBeenCalledOnce();
  f.live = page("a");
  await watch.check();
  expect(f.dispose).toHaveBeenCalledOnce();
});

it("asks rarely, and never for a hidden tab or a development page", async () => {
  const { f, watch } = create();
  await watch.check();
  expect(f.read).not.toHaveBeenCalled();
  f.pass(60_000);
  f.hidden = true;
  await watch.check();
  expect(f.read).not.toHaveBeenCalled();
  f.hidden = false;
  await Promise.all([watch.check(), watch.check()]);
  await watch.check();
  expect(f.read).toHaveBeenCalledOnce();
  // A missing part of the program asks at once.
  await watch.check(0);
  expect(f.read).toHaveBeenCalledTimes(2);

  const development = create('<script src="/src/main.tsx"></script>');
  development.f.pass(600_000);
  await development.watch.check();
  expect(development.f.read).not.toHaveBeenCalled();
});

it("waits while the player is busy and goes away when they get busy", async () => {
  const { f, watch } = create();
  f.busy = true;
  f.live = page("b");
  await watch.check(0);
  f.pass(120_000);
  expect(f.show).not.toHaveBeenCalled();
  f.busy = false;
  f.pass(2_500);
  expect(f.show).not.toHaveBeenCalled();
  f.pass(2_000);
  expect(f.show).toHaveBeenCalledOnce();
  f.busy = true;
  f.pass(500);
  expect(f.dispose).toHaveBeenCalledOnce();
});

it("comes back half an hour after it was closed", async () => {
  const { f, watch } = create();
  f.live = page("b");
  await watch.check(0);
  f.pass(5_000);
  f.later();
  expect(f.dispose).toHaveBeenCalledOnce();
  f.pass(29 * 60_000);
  expect(f.show).toHaveBeenCalledOnce();
  f.pass(2 * 60_000);
  expect(f.show).toHaveBeenCalledTimes(2);
});

it("keeps what it knows when the server gives no answer", async () => {
  const { f, watch } = create();
  f.live = page("b");
  await watch.check(0);
  f.pass(5_000);
  f.live = undefined;
  await watch.check(0);
  f.read.mockRejectedValueOnce(new Error("offline"));
  await watch.check(0);
  f.live = "<h1>Not found</h1>";
  await watch.check(0);
  f.pass(5_000);
  expect(f.show).toHaveBeenCalledOnce();
  expect(f.dispose).not.toHaveBeenCalled();
  watch.dispose();
  expect(f.dispose).toHaveBeenCalledOnce();
});

it("asks at once and often while the connection is gone, and lets the outage speak", async () => {
  const { f, watch } = create();
  watch.outage(true);
  await Promise.resolve();
  expect(f.read).toHaveBeenCalledTimes(1);
  f.live = page("b");
  for (let i = 0; i < 11; i++) {
    f.pass(1_000);
    await new Promise((done) => setTimeout(done));
  }
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(watch.newer).toBe(true);
  expect(f.show).not.toHaveBeenCalled();
  // Back at the helm of the old page: the message does not wait for calm hours.
  f.busy = true;
  watch.outage(false);
  f.pass(5_000);
  expect(f.show).toHaveBeenCalledExactlyOnceWith(expect.anything(), true);
});

it("finds a page that is released a little after its world", async () => {
  const { f, watch } = create();
  watch.outage(true);
  watch.outage(false);
  await new Promise((done) => setTimeout(done));
  f.live = page("b");
  f.pass(11_000);
  await new Promise((done) => setTimeout(done));
  f.pass(4_000);
  expect(f.show).toHaveBeenCalledOnce();
  const asked = f.read.mock.calls.length;
  for (let i = 0; i < 30; i++) {
    f.pass(10_000);
    await new Promise((done) => setTimeout(done));
  }
  expect(f.read.mock.calls.length - asked).toBeLessThan(13);
});
