import { afterEach, expect, test, vi } from "vitest";
import { admitGameplay, gameplayPageKey } from "./gameplay-client";

afterEach(() => vi.useRealTimers());

test("a new page gets a fresh key even with the same browser storage", () => {
  const key = gameplayPageKey();
  expect(key).toMatch(/^[a-f0-9]{32}$/);
  expect(gameplayPageKey()).not.toBe(key);
});

test("a reload can outlast a late close, but another open page gets one refusal", async () => {
  vi.useFakeTimers();
  const claimGameplay = vi
    .fn()
    .mockRejectedValue(new Error("Account already playing"));
  const connection = { isActive: true, reducers: { claimGameplay } };
  const key = gameplayPageKey();
  const refused = admitGameplay(connection, key);
  await vi.runAllTimersAsync();
  expect(await refused).toBe("busy");
  expect(claimGameplay).toHaveBeenCalledTimes(2);
  const reloaded = admitGameplay(connection, key);
  claimGameplay.mockResolvedValueOnce(undefined);
  await vi.runAllTimersAsync();
  expect(await reloaded).toBe("ready");
  expect(claimGameplay).toHaveBeenLastCalledWith({ pageKey: key });
});

test("lost transport cannot retry the claim, other failures are not a duplicate login", async () => {
  vi.useFakeTimers();
  const claimGameplay = vi
    .fn()
    .mockRejectedValueOnce(new Error("Account already playing"))
    .mockRejectedValueOnce(new Error("Game session expired"));
  const connection = { isActive: true, reducers: { claimGameplay } };
  const pending = admitGameplay(connection, gameplayPageKey());
  connection.isActive = false;
  await vi.runAllTimersAsync();
  expect(await pending).toBe("closed");
  connection.isActive = true;
  expect(await admitGameplay(connection, gameplayPageKey())).toBe("failed");
});
