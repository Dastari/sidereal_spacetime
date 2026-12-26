import type { StarHeard } from "./environment/stellar-sound";
import type { ShipLoop } from "./ship-sound-catalogue";

export type StarReading = {
  star?: StarHeard;
  dialogue?: boolean;
  radiation?: {
    shipId: string;
    starId: string;
    harmMicros: bigint;
    inside: boolean;
    dose: number;
  };
};

const unit = (x: number) =>
  Number.isFinite(x) ? Math.max(0, Math.min(x, 1)) : 0;

/** The relative gains, pan and start offsets of Approach. The picture owns beam timing.
 * Leave headroom for the drive and the bridge even at the closest approach. */
export function starLayers(
  { star, radiation }: StarReading,
  emit: (key: ShipLoop, level: number, pan: number, offset: number) => void,
) {
  const near = unit(star?.near ?? 0);
  if (near && star) {
    switch (star.sort) {
      case "sun":
        emit("star-body", 0.96 * near ** 0.65, 0, 25);
        emit("star-fire", 1.06 * near ** 1.57, 0.075, 19);
        emit("star-flares", 0.87 * near ** 2.24, -0.125, 35);
        break;
      case "pulsar":
        emit("star-body", 0.295 * near ** 0.64, 0, 4);
        emit("star-fire", 0.28 * near ** 1.25, 0.09, 0);
        emit("pulsar-beam", 2.28 * near ** 0.62 * unit(star.sweep), -0.085, 28);
        break;
      case "neutron":
        emit("neutron-hum", 0.92 * near ** 0.79, 0.055, 26);
        break;
      case "black-hole":
        emit("black-hole", 1.07 * near ** 0.77, 0, 27);
        break;
    }
  }
  if (radiation?.inside) {
    const dose = unit(radiation.dose);
    emit("radiation-ticks", 0.79 * Math.min(1, dose * 3), 0.14, 8);
    emit(
      "radiation-shower",
      0.76 * (Math.max(0, dose - 0.245) / 0.755) ** 1.37,
      -0.09,
      16,
    );
  }
}

/** The hole takes high frequencies first. Unity dry outside its reach.
 * The same short effect precedes each bus, preserving their independent sliders. */
export function starShade(ctx: BaseAudioContext, output: AudioNode) {
  const input = ctx.createGain(),
    dry = ctx.createGain(),
    low = ctx.createBiquadFilter(),
    wet = ctx.createGain();
  low.type = "lowpass";
  low.frequency.value = 420;
  low.Q.value = -3;
  dry.gain.value = 1;
  wet.gain.value = 0;
  input.connect(dry).connect(output);
  input.connect(low).connect(wet).connect(output);
  let last = 0;
  return {
    input,
    update(star?: StarHeard) {
      const amount = star?.sort === "black-hole" ? unit(star.near) ** 1.55 : 0;
      if (amount === last) return;
      last = amount;
      dry.gain.setTargetAtTime(1 - 0.57 * amount, ctx.currentTime, 0.12);
      wet.gain.setTargetAtTime(0.245 * amount, ctx.currentTime, 0.12);
    },
    dispose() {
      input.disconnect();
      dry.disconnect();
      low.disconnect();
      wet.disconnect();
    },
  };
}
