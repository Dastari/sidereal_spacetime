import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FileToolsOptions } from "@babylonjs/core/Misc/fileTools";
import type { WebRequest } from "@babylonjs/core/Misc/webRequest";
import { downloads, installAssetDownloads } from "./asset-downloads";
import { installBabylonDownloads } from "./babylon-downloads";

const FILE = "/assets/crew/body.bin",
  line = vi.fn<typeof fetch>(),
  gone = () => Promise.reject(new TypeError("Failed to fetch"));
const broken = (sent = false) =>
  Promise.resolve(
    new Response(
      new ReadableStream({
        pull(to) {
          if (sent) to.error(new TypeError("network error"));
          else to.enqueue(new Uint8Array(3));
          sent = true;
        },
      }),
    ),
  );
vi.stubGlobal("window", { fetch: line });
vi.stubGlobal("PerformanceObserver", undefined);
vi.stubGlobal("document", { querySelectorAll: () => [] });
installAssetDownloads();
installBabylonDownloads();
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  line.mockReset();
});

it("asks again for a file that is lost, refused for now or cut off, and says so", async () => {
  line
    .mockImplementationOnce(gone)
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockImplementationOnce(() => broken())
    .mockImplementation(async () => new Response("whole"));
  const text = window.fetch(FILE).then((answer) => answer.text());
  await vi.advanceTimersByTimeAsync(500);
  expect(downloads.state().again).toBe(true);
  await vi.advanceTimersByTimeAsync(8000);
  expect(await text).toBe("whole");
  expect(line).toHaveBeenCalledTimes(4);
  expect(downloads.state().again).toBe(false);
});

it("gives up after a while, and at once where asking again cannot help", async () => {
  line.mockImplementation(gone);
  const lost = expect(window.fetch(FILE)).rejects.toThrow("Failed to fetch");
  await vi.advanceTimersByTimeAsync(16_000);
  await lost;
  expect(line).toHaveBeenCalledTimes(5);
  expect(downloads.state().failed).toBe(FILE);
  line.mockReset().mockResolvedValue(new Response("", { status: 404 }));
  expect((await window.fetch(FILE)).status).toBe(404);
  expect(line).toHaveBeenCalledOnce();
});

it("asks again for a part of the program, but not for one with a mistake", async () => {
  const part = vi
    .fn()
    .mockRejectedValueOnce(
      new TypeError("Failed to fetch dynamically imported module: /a.js"),
    )
    .mockResolvedValue("part");
  const loaded = siderealPart!(part);
  await vi.advanceTimersByTimeAsync(1100);
  expect(await loaded).toBe("part");
  const wrong = vi.fn().mockRejectedValue(new TypeError("x is undefined"));
  await expect(siderealPart!(wrong)).rejects.toThrow("undefined");
  expect(wrong).toHaveBeenCalledOnce();
});

it("wants whole files after a part of the program did not arrive", async () => {
  // It may have been the difference to an older one that failed.
  const ask = async (file: string) => {
    document.cookie = "";
    line
      .mockImplementationOnce(() => broken())
      .mockResolvedValue(new Response("x"));
    const read = window.fetch(file).then((answer) => answer.text());
    await vi.advanceTimersByTimeAsync(1100);
    expect(await read).toBe("x");
    return document.cookie;
  };
  expect(await ask("/assets/src-Ab_d-234.js")).toMatch(/^whole=1;/);
  expect(await ask(FILE)).toBe("");
});

it("lets the engine ask again by the same rule", () => {
  const wait = (status: number, tries: number) =>
    FileToolsOptions.DefaultRetryStrategy(
      FILE,
      { status } as WebRequest,
      tries,
    );
  expect([wait(0, 0), wait(503, 3)]).toEqual([1000, 8000]);
  expect([wait(0, 4), wait(404, 0)]).toEqual([-1, -1]);
});

it("shares concurrent game-file fetches with isolated buffers and retries after abort or error", async () => {
  let resolveNet!: (res: Response) => void;
  line.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        resolveNet = resolve;
      }),
  );
  const p1 = window.fetch(FILE);
  const p2 = window.fetch(FILE);
  expect(line).toHaveBeenCalledTimes(1);
  resolveNet(new Response(new Uint8Array([10, 20, 30, 40])));
  const [r1, r2] = await Promise.all([p1, p2]);
  const [b1, b2] = await Promise.all([r1.arrayBuffer(), r2.arrayBuffer()]);
  expect(new Uint8Array(b1)).toEqual(new Uint8Array([10, 20, 30, 40]));
  expect(new Uint8Array(b2)).toEqual(new Uint8Array([10, 20, 30, 40]));
  // Concurrent waiters get independent ArrayBuffers so mutating/detaching one cannot corrupt the other.
  new Uint8Array(b1)[0] = 99;
  expect(new Uint8Array(b2)[0]).toBe(10);

  // Abort followed by retry starts a fresh network request.
  line.mockReset();
  line
    .mockImplementationOnce(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    )
    .mockResolvedValueOnce(new Response("retried-after-abort"));
  const abort = new AbortController();
  const aborted = window.fetch(FILE, { signal: abort.signal });
  abort.abort();
  await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
  expect(await (await window.fetch(FILE)).text()).toBe("retried-after-abort");
  expect(line).toHaveBeenCalledTimes(2);

  // Final error followed by a fresh retry succeeds cleanly.
  line.mockReset();
  line
    .mockResolvedValueOnce(new Response("missing", { status: 404 }))
    .mockResolvedValueOnce(new Response("found-on-retry"));
  expect((await window.fetch(FILE)).status).toBe(404);
  expect(await (await window.fetch(FILE)).text()).toBe("found-on-retry");
  expect(line).toHaveBeenCalledTimes(2);
});
