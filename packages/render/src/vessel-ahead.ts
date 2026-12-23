import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

/** What lies behind the hatch the player can walk through: the station while they
 * are on their docked ship, the ship while they are on the station. It is loaded
 * out of view and changes places with the vessel the player leaves. */
export function createVesselAhead<
  I,
  R extends { root: TransformNode },
>(options: {
  /** The same text means that the loaded vessel can be used. */
  key: (input: I) => string;
  /** An empty root out of view. */
  root: () => TransformNode;
  load: (input: I, root: TransformNode) => Promise<R>;
  discard: (value: R) => void;
}) {
  interface Slot {
    key: string;
    root: TransformNode;
    ready: Promise<R>;
    value?: R;
  }
  let slot: Slot | undefined, failed: string | undefined;
  function drop() {
    const old = slot;
    slot = undefined;
    if (!old) return;
    if (old.value) options.discard(old.value);
    else old.root.dispose();
  }
  function start(input: I, key: string) {
    const root = options.root(),
      own: Slot = { key, root, ready: options.load(input, root) };
    slot = own;
    own.ready.then(
      (value) => {
        own.value = value;
        // Nobody waits for it any more.
        if (root.isDisposed()) options.discard(value);
      },
      (error: unknown) => {
        root.dispose();
        if (slot !== own) return;
        // Going there loads it again and reports what is wrong.
        slot = undefined;
        failed = key;
        console.warn("The place behind the hatch is not ready", error);
      },
    );
  }
  return {
    /** `start` false: keep it when it is there, but do not load it yet. */
    want(input?: I, begin = true) {
      const key = input && options.key(input);
      if (key !== slot?.key) drop();
      if (key !== failed) failed = undefined;
      if (input && key && !slot && begin && failed === undefined)
        start(input, key);
    },
    holds: (input: I) => slot?.key === options.key(input),
    /** Hands it over, also while it still loads. */
    take(input: I) {
      if (slot?.key !== options.key(input)) return;
      const { root, ready, value } = slot;
      slot = undefined;
      return { root, ready, loaded: !!value };
    },
    /** Keeps the vessel the player has just left. */
    park(input: I, value: R) {
      drop();
      slot = {
        key: options.key(input),
        root: value.root,
        ready: Promise.resolve(value),
        value,
      };
    },
    /** Undefined while it loads. */
    get value() {
      return slot?.value;
    },
    dispose: drop,
  };
}
