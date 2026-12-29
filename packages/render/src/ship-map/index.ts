/**
 * The own ship from above for the ship window: its roof, its inside and each part by itself. Made once
 * from the meshes that stand in the scene, when somebody looks at it. The buffers are copied in small
 * steps and drawn in a worker, so neither the frame nor the graphics card has work with it.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { buffersOf, intoShip, mapMesh } from "./gather";
import type { MapFrame, MapMesh } from "./raster";
import type { MapAnswer, MapAsk, MapPart, MapSide } from "./worker";

export type { MapPart, MapSide } from "./worker";
/** A point `fore` metres ahead of the middle of the ship and `side` metres to starboard lies at
 * `(fore - aft) * k`, `(side + port) * k`. */
export interface ShipMapPicture extends MapFrame {
  roof?: ImageBitmap;
  inside?: ImageBitmap;
  parts: ReadonlyMap<string, MapPart>;
}
export interface ShipMapWish {
  /** Another key means another ship: refitted, or with a part shot away. */
  key: string;
  parts: MapAsk["parts"];
  long: number;
}
interface Source {
  root: TransformNode;
  meshesOf(view: "deck" | "flight"): AbstractMesh[];
}
/** Milliseconds of one frame. */
const SLICE_MS = 1.5;
/** So long the pictures stay after somebody last looked: they fill tens of megabytes. */
const KEEP_MS = 60_000;

export function createShipMap(
  source: () => Source | undefined,
  createWorker = () =>
    new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
) {
  let key = "",
    of: TransformNode | undefined,
    picture: ShipMapPicture | undefined,
    stop: (() => void) | undefined,
    unused: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function release(old: ShipMapPicture | undefined) {
    old?.roof?.close();
    old?.inside?.close();
    for (const { cut, rim } of old?.parts.values() ?? []) {
      cut.close();
      rim.close();
    }
  }
  function drop() {
    clearTimeout(unused);
    stop?.();
    release(picture);
    picture = of = undefined;
    key = "";
  }
  function start(from: Source, wish: ShipMapWish) {
    if (of !== from.root) drop();
    else stop?.();
    key = wish.key;
    of = from.root;
    // The picture of the ship before the change stays until the new one is whole.
    const old = picture,
      numbers = new Map(wish.parts.map((p, i) => [p.id, i + 1])),
      into = intoShip(from.root),
      worker = createWorker();
    let next: ShipMapPicture | undefined,
      timer = 0;
    const end = () => {
      cancelAnimationFrame(timer);
      worker.terminate();
      stop = undefined;
      // Half a picture that nobody was shown.
      if (next !== picture) release(next);
      next = undefined;
    };
    stop = end;
    worker.onmessage = ({ data }: MessageEvent<MapAnswer>) => {
      next = {
        ...data.frame,
        roof: next?.roof,
        inside: next?.inside,
        [data.side]: data.picture,
        parts: new Map([...(next?.parts ?? []), ...data.parts]),
      };
      const whole = data.side === "inside";
      if (old && !whole) return;
      picture = next;
      if (whole) end();
      release(old);
      for (const tell of listeners) tell();
    };
    const failed = (event: Event) => {
      console.warn("Ship map not drawn", event);
      end();
    };
    worker.onerror = failed;
    worker.onmessageerror = failed;
    const sides: [MapSide, AbstractMesh[]][] = [
      ["roof", from.meshesOf("flight")],
      ["inside", from.meshesOf("deck")],
    ];
    let meshes: MapMesh[] = [],
      at = 0;
    const copy = () => {
      if (source()?.root !== of) return drop();
      const until = performance.now() + SLICE_MS;
      while (sides.length) {
        const [side, list] = sides[0]!;
        while (at < list.length) {
          const mesh = list[at++]!,
            one = mesh.isDisposed() ? undefined : mapMesh(mesh, into, numbers);
          if (one) meshes.push(one);
          if (performance.now() >= until) {
            timer = requestAnimationFrame(copy);
            return;
          }
        }
        const ask: MapAsk = {
          side,
          meshes,
          parts: wish.parts,
          long: wish.long,
        };
        worker.postMessage(ask, meshes.flatMap(buffersOf));
        meshes = [];
        at = 0;
        sides.shift();
      }
    };
    timer = requestAnimationFrame(copy);
  }
  return {
    /** What there is of it now. The first call starts the drawing. */
    read(wish: ShipMapWish): ShipMapPicture | undefined {
      const now = source();
      if (!now) return;
      if (key !== wish.key || of !== now.root) start(now, wish);
      return picture;
    },
    /** `tell` runs when there is more to see. */
    watch(tell: () => void) {
      clearTimeout(unused);
      listeners.add(tell);
      return () => {
        if (!listeners.delete(tell) || listeners.size) return;
        clearTimeout(unused);
        unused = setTimeout(drop, KEEP_MS);
      };
    },
    drop,
  };
}
