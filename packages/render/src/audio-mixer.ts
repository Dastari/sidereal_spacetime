/** The channels thunder is spread over: as many as the device has. */
export const layout = (max: number) => (max >= 8 ? 8 : max >= 6 ? 6 : 2);

/** Four volume groups into the master volume and a safety limiter. */
export function createMixer(ctx: BaseAudioContext) {
  const master = ctx.createGain(),
    limiter = ctx.createDynamicsCompressor(),
    field = ctx.createGain(),
    pressure = ctx.createGain();
  // Only the pressure wave bypasses this dip. The effects slider and master still apply.
  field.connect(master);
  pressure.connect(master);
  limiter.threshold.value = -6;
  limiter.ratio.value = 10;
  limiter.knee.value = 5;
  master.connect(limiter).connect(ctx.destination);
  const bus = () => {
    const gain = ctx.createGain();
    gain.connect(field);
    return gain;
  };
  // A DynamicsCompressorNode accepts at most two channels. Split only
  // at the master so discrete thunder shares every slider and jump dip.
  let channels = 2;
  let surround: AudioNode[] = [];
  function output() {
    const count = layout(ctx.destination.maxChannelCount);
    if (count === channels) return count;
    master.disconnect();
    limiter.disconnect();
    for (const n of surround) n.disconnect();
    surround = [];
    try {
      ctx.destination.channelCount = count;
      if (ctx.destination.channelCount !== count) throw Error("channel count");
      if (count > 2) {
        const split = ctx.createChannelSplitter(count),
          merge = ctx.createChannelMerger(count);
        surround.push(split, merge);
        master.connect(split);
        for (let i = 0; i < count; i++) {
          const mono = ctx.createDynamicsCompressor();
          mono.channelCount = 1;
          mono.channelCountMode = "explicit";
          mono.threshold.value = -9;
          mono.ratio.value = 14;
          mono.knee.value = 4;
          split.connect(mono, i);
          mono.connect(merge, 0, i);
          surround.push(mono);
        }
        merge.connect(ctx.destination);
        return (channels = count);
      }
    } catch {
      master.disconnect();
      for (const n of surround) n.disconnect();
      surround = [];
    }
    channels = 2;
    master.connect(limiter).connect(ctx.destination);
    return channels;
  }
  return {
    output,
    master,
    wave: { output: pressure, dip: field.gain },
    buses: { music: bus(), ambience: bus(), effects: bus(), ui: bus() },
  };
}

export type Buses = {
  music: AudioNode;
  ambience: AudioNode;
  effects: AudioNode;
  ui: AudioNode;
};

export type Mixer = ReturnType<typeof createMixer>;
