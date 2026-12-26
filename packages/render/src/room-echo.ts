export interface RoomShape {
  width: number;
  length: number;
  height: number;
  /** Fraction of the reflective surface softened by carpet or foliage. */
  soft: number;
}
export interface Surroundings {
  room?: RoomShape;
  through?: RoomShape;
  open: number;
}

/** Round trips to the near walls, the far end and the roof. Dense later
 * returns share these lines. Feedback stays well below unity. */
export function roomResponse(r: RoomShape) {
  const short = Math.min(r.width, r.length),
    long = Math.max(r.width, r.length);
  const scale = Math.cbrt(short * long * r.height);
  const size = Math.min(1, Math.log2(1 + scale / 3) / 3.5);
  const hard = 1 - r.soft * 0.62;
  return {
    delays: [
      Math.min(0.095, (short + r.height * 0.6) / 343),
      Math.min(0.19, (long + r.height) / 343),
      Math.min(0.24, (long * 1.17 + short + 0.76 * r.height) / 343),
    ],
    brightness: (5100 - 2050 * size) * hard,
    level: (0.105 + 0.13 * size) * hard,
    reflection: (0.14 + 0.47 * size) * hard,
  };
}

export function createRoomEcho(ctx: BaseAudioContext, out: AudioNode) {
  const send = ctx.createGain();
  const nodes: AudioNode[] = [send];
  function chamber() {
    const damp = ctx.createBiquadFilter(),
      level = ctx.createGain();
    damp.Q.value = -4;
    level.gain.value = 0;
    send.connect(damp);
    level.connect(out);
    nodes.push(damp, level);
    const taps = [-0.69, 0.62, -0.21].map((side) => {
      const delay = ctx.createDelay(0.25),
        pan = ctx.createStereoPanner(),
        back = ctx.createGain();
      pan.pan.value = side;
      back.gain.value = 0;
      damp.connect(delay).connect(pan).connect(level);
      delay.connect(back);
      // Recirculate only this tap. Each return darkens.
      const low = ctx.createBiquadFilter();
      low.Q.value = -5;
      back.connect(low).connect(delay);
      nodes.push(delay, pan, back, low);
      return { delay, back, low };
    });
    let shape: RoomShape | undefined,
      trim = 0,
      last = 0;
    return {
      matches: (place?: RoomShape) => shape === place,
      update(place: RoomShape | undefined, weight: number) {
        const t = ctx.currentTime;
        if (place && shape !== place) {
          shape = place;
          const response = roomResponse(place);
          trim = response.level;
          damp.frequency.setTargetAtTime(response.brightness, t, 0.06);
          for (let i = 0; i < taps.length; i++) {
            const { delay, back, low } = taps[i];
            delay.delayTime.value = response.delays[i];
            back.gain.value = response.reflection;
            low.frequency.value = response.brightness * 0.85;
          }
        }
        const target = place ? trim * weight : 0;
        if (last !== target) {
          level.gain.setTargetAtTime(target, t, 0.085);
          last = target;
        }
      },
    };
  }
  let near = chamber(),
    far = chamber();
  return {
    send,
    update(reading?: Surroundings, air = 1) {
      const room = reading?.room,
        through = reading?.through;
      const open = through ? reading!.open : 0;
      // Swap references at the sill. Never retune an audible line there.
      if (
        room &&
        !near.matches(room) &&
        (!through || far.matches(room) || near.matches(through))
      ) {
        const swap = near;
        near = far;
        far = swap;
      }
      near.update(room, (1 - open) * air);
      far.update(through, open * air);
    },
    dispose() {
      for (const node of nodes) node.disconnect();
    },
  };
}
