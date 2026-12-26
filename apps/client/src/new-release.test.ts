import { expect, test, vi } from "vitest";
import { createReleaseWatch, programOf } from "./new-release";

test("a release that changes one part loaded later is another program", () => {
  const page = (part: string) =>
    `<script src="/assets/asset-list-11111111.js"></script><script type="importmap">{"imports":{"/assets/shop.js":"/assets/shop-${part}.js"}}</script><script type="module" crossorigin src="/assets/index-22222222.js"></script>`;
  expect(programOf(page("aaaaaaaa"))).toBe(programOf(page("aaaaaaaa")));
  expect(programOf(page("aaaaaaaa"))).not.toBe(programOf(page("bbbbbbbb")));
  expect(programOf("<h1>Bad gateway</h1>")).toBe("");
});

test("a stopped load can update once, only with a different game page and a durable guard", async () => {
  const old = '<script src="/assets/before.js"></script>',
    next = '<script src="/assets/after.js"></script>',
    reload = vi.fn(),
    store = new Map<string, string>(),
    write = vi.fn((key: string, value: string) => store.set(key, value));
  vi.stubGlobal("location", { reload });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key),
    setItem: write,
  });
  const watch = (page: string, live?: string) =>
    createReleaseWatch({
      page,
      read: async () => live,
      hidden: () => false,
      busy: () => true,
      show: vi.fn(),
    });
  try {
    for (const page of [undefined, "<h1>Offline</h1>", old])
      await watch(old, page).recoverLoad(() => true);
    await watch(old, next).recoverLoad(() => false);
    expect(write).not.toHaveBeenCalled();
    write.mockImplementationOnce(() => {
      throw Error("Storage blocked");
    });
    await watch(old, next).recoverLoad(() => true);
    expect(reload).not.toHaveBeenCalled();
    await watch(old, next).recoverLoad(() => true);
    expect([...store.values()]).toEqual([programOf(old)]);
    expect(reload).toHaveBeenCalledOnce();
    // Even if two servers disagree, never bounce between them.
    await watch(next, old).recoverLoad(() => true);
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
