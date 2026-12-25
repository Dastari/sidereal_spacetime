/**
 * Files the game can do without: a picture, a garment, a chair. When one does not
 * arrive, the player comes in without it. Then it is asked for again, quietly and with
 * growing pauses, and what misses it is made again.
 */
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { HDRCubeTexture } from "@babylonjs/core/Materials/Textures/hdrCubeTexture";
import { downloads } from "./asset-downloads";

/** Each of them is followed by the usual tries of `asset-downloads.ts`. */
export const LATE_PAUSES_MS: readonly number[] = [
  5000, 20_000, 60_000, 180_000, 600_000,
];

export function createLateFiles(
  arrives: (url: string) => Promise<"here" | "lost" | "gone">,
  refresh: () => void = () => {},
) {
  const wanted = new Map<string, Set<() => void>>(),
    /** How often a file was asked for: one that is here but cannot be used comes back. */
    tries = new Map<string, number>(),
    /** One of its files is here. */
    due = new Set<() => void>();
  let playing = false,
    timer: ReturnType<typeof setTimeout> | undefined;
  const triesOf = (url: string) => tries.get(url) ?? 0;
  const next = () => {
    if (!playing || timer !== undefined || !wanted.size) return;
    const pause = Math.min(
      ...[...wanted.keys()].map((url) => LATE_PAUSES_MS[triesOf(url)]!),
    );
    timer = setTimeout(() => void round(), pause);
  };
  /** One file after the other. What misses several is made again once, when no more come. */
  const round = async () => {
    for (const [url, redo] of [...wanted]) {
      tries.set(url, triesOf(url) + 1);
      const now = await arrives(url);
      if (now === "here") redo.forEach((f) => due.add(f));
      if (now !== "lost" || triesOf(url) >= LATE_PAUSES_MS.length)
        wanted.delete(url);
    }
    const all = [...wanted.values()],
      again = [...due].filter((redo) => !all.some((of) => of.has(redo)));
    for (const redo of again)
      try {
        due.delete(redo);
        redo();
      } catch (error) {
        console.warn("A late file could not be used", error);
      }
    if (again.length) refresh();
    timer = undefined;
    next();
  };
  return {
    /** `redo` is called once the file is in the browser. It may be too late for it by then. */
    ask(url: string, redo: () => void) {
      if (triesOf(url) >= LATE_PAUSES_MS.length) return;
      const all = wanted.get(url) ?? new Set();
      wanted.set(url, all.add(redo));
      next();
    },
    /** The player is in: from now on there is time. */
    play() {
      playing = true;
      next();
    },
  };
}

const refreshers = new Set<() => void>();
export const lateFiles = createLateFiles(
  async (url) => {
    try {
      const response = await fetch(downloads.address(url), { priority: "low" });
      if (!response.ok) return response.status < 500 ? "gone" : "lost";
      await response.arrayBuffer();
      return "here";
    } catch {
      return "lost";
    }
  },
  () => refreshers.forEach((f) => f()),
);
/** Called after late files were put in place, for what keeps drawn state. */
export function onLateFiles(refresh: () => void) {
  refreshers.add(refresh);
  return () => void refreshers.delete(refresh);
}

const PICTURE = /\.(?:webp|png|jpe?g|ktx2|hdr|env)$/;
const pathOf = (url: string) => url.split("?")[0]!;
/** A picture that the engine gave up: every texture made of it loads it again. */
export function askForPicture(url: string) {
  const path = pathOf(url);
  if (!PICTURE.test(path)) return;
  lateFiles.ask(path, () => {
    for (const engine of EngineStore.Instances)
      for (const scene of engine.scenes)
        for (const texture of [...scene.textures])
          if (missing(texture, path)) load(texture);
  });
}
type Loadable = BaseTexture & Pick<Texture | HDRCubeTexture, "url">;
const missing = (texture: BaseTexture, path: string): texture is Loadable => {
  const { url } = texture as Partial<Loadable>;
  return (
    !!url &&
    pathOf(url) === path &&
    (texture.loadingError || !texture.isReady())
  );
};
function load(texture: Loadable) {
  texture.releaseInternalTexture();
  texture.delayLoadState = 4; // Constants.DELAYLOADSTATE_NOTLOADED
  texture.delayLoad();
  const drawn = () => {
    for (const material of texture.getScene()?.materials ?? [])
      if (material.hasTexture(texture)) material.markDirty(true);
    refreshers.forEach((f) => f());
  };
  const inside = texture.getInternalTexture();
  if (inside?.isReady) drawn();
  else inside?.onLoadedObservable.addOnce(drawn);
}
