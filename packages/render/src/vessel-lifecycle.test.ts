import { expect, test, vi } from "vitest";
import { createVesselLifecycle } from "./vessel-lifecycle";
test("revocation clears the occupied assembly immediately and discards a late import", async () => {
  let finish!: (value: string) => void;
  const clear = vi.fn(),
    cancel = vi.fn(),
    install = vi.fn(),
    discard = vi.fn();
  const lifecycle = createVesselLifecycle({
    initialKey: "deck",
    clear,
    prepare: () => ({
      cancel,
      ready: new Promise<string>((r) => (finish = r)),
    }),
    install,
    discard,
  });
  const loading = lifecycle.replace("another-deck", true);
  expect(clear).toHaveBeenCalledTimes(1);
  await lifecycle.replace("outside");
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(clear).toHaveBeenCalledTimes(2);
  finish("revoked-private-mesh");
  expect(await loading).toBe(false);
  expect(install).not.toHaveBeenCalled();
  expect(discard).toHaveBeenCalledWith("revoked-private-mesh");
  await lifecycle.replace("outside");
  expect(clear).toHaveBeenCalledTimes(2);
  lifecycle.dispose();
  lifecycle.dispose();
  expect(clear).toHaveBeenCalledTimes(3);
});
test("same-context updates reuse assembly, failed loads can retry, and disposal rejects replacements", async () => {
  const prepare = vi
    .fn()
    .mockReturnValueOnce({
      cancel: vi.fn(),
      ready: Promise.reject(Error("load")),
    })
    .mockReturnValue({ cancel: vi.fn(), ready: Promise.resolve("deck") });
  const install = vi.fn();
  const lifecycle = createVesselLifecycle({
    initialKey: "outside",
    clear: vi.fn(),
    prepare,
    install,
    discard: vi.fn(),
  });
  await expect(lifecycle.replace("deck", {})).rejects.toThrow("load");
  expect(await lifecycle.replace("deck", {})).toBe(true);
  expect(await lifecycle.replace("deck", {})).toBe(true);
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(install).toHaveBeenCalledTimes(1);
  lifecycle.dispose();
  expect(await lifecycle.replace("new", {})).toBe(false);
});
test("same-ship rebuild with keepCurrent keeps the previous assembly visible until the replacement resolves", async () => {
  let finish!: (value: string) => void;
  const events: string[] = [];
  const lifecycle = createVesselLifecycle({
    initialKey: "ship-r1",
    clear: () => events.push("clear"),
    prepare: () => ({
      cancel: () => events.push("cancel"),
      ready: new Promise<string>((r) => (finish = r)),
    }),
    install: (v) => events.push(`install:${v}`),
    discard: (v) => events.push(`discard:${v}`),
  });
  const rebuild = lifecycle.replace("ship-r2", true, true);
  // Old ship stays visible while new ship loads (zero blank-starfield flash).
  expect(events).toEqual([]);
  finish("ship-r2-mesh");
  expect(await rebuild).toBe(true);
  // Clears right before installing in one atomic swap.
  expect(events).toEqual(["clear", "install:ship-r2-mesh"]);
});

test("room updates keep the current lease, and cannot take over another deck", async () => {
  const clear = vi.fn();
  const lifecycle = createVesselLifecycle({
    initialKey: "one-room",
    clear,
    prepare: () => ({ cancel: vi.fn(), ready: Promise.resolve("deck") }),
    install: vi.fn(),
    discard: vi.fn(),
  });
  expect(lifecycle.revise("two-rooms")).toBe(true);
  await lifecycle.replace("two-rooms", {});
  expect(clear).not.toHaveBeenCalled();
  const moving = lifecycle.replace("another-deck", {}, true);
  expect(lifecycle.revise("three-rooms")).toBe(false);
  await moving;
  await lifecycle.replace("another-deck", {});
  expect(clear).toHaveBeenCalledOnce();
  lifecycle.dispose();
  expect(lifecycle.revise("three-rooms")).toBe(false);
});
