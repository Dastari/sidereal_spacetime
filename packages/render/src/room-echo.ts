export interface RoomShape {
  width: number;
  length: number;
  height: number;
  /** Fraction of the reflective surface softened by carpet or foliage. */
  soft: number;
  /** Fraction of the floor under counters, seats, shelves and machines. */
  filled?: number;
}
export interface Surroundings {
  room?: RoomShape;
  through?: RoomShape;
  open: number;
}

/** Equivalent cube edge captures volume. A long, narrow passage carries
 * sound farther than a square cabin with the same floor area. */
export function roomResponse(r: RoomShape) {
  const scale = Math.cbrt(r.width * r.length * r.height);
  const aspect =
    Math.max(r.width, r.length) / Math.max(1, Math.min(r.width, r.length));
  const passage = Math.min(1, Math.max(0, (aspect - 3) / 5));
  const hard = 1 - 0.76 * r.soft;
  const bare =
    Math.min(3, Math.max(0.32, 0.145 * scale + 0.1 * passage)) * hard;
  // Whatever stands about scatters and swallows sound: a tenth of the floor halves the ring of a hall.
  const filled = Math.min(0.4, r.filled ?? 0),
    left = 1 / (1 + 9 * filled),
    decay = Math.max(Math.min(bare, 0.32), bare * left);
  return {
    decay,
    damping: Math.min(0.65, 0.08 + 0.108 * decay + 0.52 * r.soft + filled),
    flutter: 0.12 * passage * left,
    level:
      left ** 0.7 *
      (bare < 0.55
        ? 0.42
        : bare < 1.2
          ? 0.29 + 0.33 * passage
          : bare < 2.6
            ? 0.58
            : 0.68),
  };
}

const modules = new WeakMap<BaseAudioContext, Promise<void>>();
/** One fixed network morphs smoothly at doors. No delay is retuned, so
 * crossing a sill cannot shift a note or throw a return across the stereo field. */
export function createRoomEcho(ctx: BaseAudioContext, out: AudioNode) {
  const send = ctx.createGain(),
    weapon = ctx.createGain(),
    level = ctx.createGain();
  weapon.gain.value = 0;
  send.gain.value = 0.36;
  send.connect(weapon);
  level.gain.value = 0;
  level.connect(out);
  let node: AudioWorkletNode | undefined,
    disposed = false;
  let room: RoomShape | undefined,
    through: RoomShape | undefined,
    open = 0;
  let near: ReturnType<typeof roomResponse> | undefined,
    far: ReturnType<typeof roomResponse> | undefined;
  function apply() {
    if (!node) return;
    const t = ctx.currentTime;
    if (!near) {
      level.gain.setTargetAtTime(0, t, 0.06);
      return;
    }
    const other = far ?? near;
    for (const name of ["decay", "damping", "flutter", "level"] as const) {
      const param = name === "level" ? level.gain : node.parameters.get(name)!;
      param.setTargetAtTime(
        near[name] + open * (other[name] - near[name]),
        t,
        0.078,
      );
    }
  }
  async function attach() {
    if (!ctx.audioWorklet) return;
    try {
      let pending = modules.get(ctx);
      if (!pending) {
        pending = ctx.audioWorklet.addModule("/audio/room-r001.js");
        modules.set(ctx, pending);
      }
      await pending;
      if (disposed) return;
      node = new AudioWorkletNode(ctx, "sidereal-room", {
        channelCount: 1,
        channelCountMode: "explicit",
        outputChannelCount: [2],
      });
      weapon.connect(node).connect(level);
      apply();
    } catch {
      // Unsupported worklet or offline asset failure: retain the dry recordings.
    }
  }
  const ready = attach();
  return {
    send,
    weapon,
    ready,
    update(reading?: Surroundings) {
      const next = reading?.room,
        neighbour = reading?.through,
        amount = reading?.open ?? 0;
      if (next === room && neighbour === through && amount === open) return;
      if (!!next !== !!room) {
        if (next) node?.port.postMessage("clear");
        weapon.gain.setTargetAtTime(next ? 1 : 0, ctx.currentTime, 0.035);
      }
      if (next !== room) near = next && roomResponse(next);
      if (neighbour !== through) far = neighbour && roomResponse(neighbour);
      room = next;
      through = neighbour;
      open = amount;
      apply();
    },
    dispose() {
      disposed = true;
      send.disconnect();
      weapon.disconnect();
      node?.port.postMessage("dispose");
      node?.disconnect();
      level.disconnect();
    },
  };
}
