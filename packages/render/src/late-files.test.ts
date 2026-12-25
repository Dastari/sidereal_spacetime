import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene } from "@babylonjs/core/scene";
import { askForPicture, createLateFiles, lateFiles } from "./late-files";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const MIN = 60_000;

it("asks once the player is in, and makes what misses the files again only once", async () => {
  const arrives = vi.fn(async (url: string) =>
      url === "b" && arrives.mock.calls.length < 4 ? "lost" : "here",
    ),
    ship = vi.fn(),
    coat = vi.fn();
  const files = createLateFiles(arrives);
  files.ask("a", ship);
  files.ask("a2", ship);
  files.ask("b", coat);
  await vi.advanceTimersByTimeAsync(MIN);
  expect(arrives).not.toHaveBeenCalled();
  files.play();
  await vi.advanceTimersByTimeAsync(5100);
  expect([ship.mock.calls.length, arrives.mock.calls.length]).toEqual([1, 3]);
  await vi.advanceTimersByTimeAsync(20_100);
  expect(coat).toHaveBeenCalledOnce();
  // A ship that misses two files waits for the second one.
  const both = vi.fn();
  arrives.mockResolvedValueOnce("here").mockResolvedValueOnce("lost");
  files.ask("c", both);
  files.ask("d", both);
  await vi.advanceTimersByTimeAsync(5100);
  expect(both).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(20_100);
  expect(both).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60 * MIN);
  expect(arrives).toHaveBeenCalledTimes(7);
});

it("gives up on a file that is gone, never comes or is of no use", async () => {
  const redo = vi.fn();
  const ends = async (answer: "gone" | "lost" | "here") => {
    const arrives = vi.fn(async () => answer),
      files = createLateFiles(arrives);
    // Of a file that is here but broken, the one that uses it says so again.
    const again = () => (answer === "here" ? files.ask("x", again) : redo());
    files.ask("x", again);
    files.play();
    await vi.advanceTimersByTimeAsync(120 * MIN);
    return arrives.mock.calls.length;
  };
  expect([await ends("gone"), await ends("lost"), await ends("here")]).toEqual([
    1, 5, 5,
  ]);
  expect(redo).not.toHaveBeenCalled();
});

it("loads the picture into the textures that miss it, and no others", async () => {
  vi.stubGlobal("fetch", async () => new Response("picture"));
  const scene = new Scene(new NullEngine());
  const [sky, wall] = ["/assets/sky.webp", "/assets/wall.webp"].map(
    (url) => new Texture(url, scene),
  );
  const again = [sky!, wall!].map((t) => vi.spyOn(t, "delayLoad"));
  vi.spyOn(sky!, "loadingError", "get").mockReturnValue(true);
  askForPicture("/assets/sky.webp?v=0123");
  lateFiles.play();
  await vi.advanceTimersByTimeAsync(5100);
  expect(again.map((f) => f.mock.calls.length)).toEqual([1, 0]);
  scene.dispose();
  vi.unstubAllGlobals();
});
