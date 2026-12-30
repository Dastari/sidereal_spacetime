import {
  Player,
  SampleBank,
  packedSamples,
  type InstrumentMap,
  type SongSource,
} from "soundplan";

// The first four bytes give the JSON directory length. Zone offsets are
// relative to the instrument data that follows it, never to the header.
export function foundryBank(data: ArrayBuffer) {
  const length = new DataView(data).getUint32(0, true);
  const {
    instruments,
    index,
  }: { instruments: InstrumentMap; index: Record<string, [number, number]> } =
    JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)));
  return new SampleBank(
    instruments,
    undefined,
    packedSamples(data.slice(4 + length), index),
  );
}

class FoundryPlayer extends Player {
  private retiring = false;

  override dispose() {
    if (this.retiring) return;
    this.retiring = true;
    // Soundplan 0.20.0 removes the song's master chain 60 ms after stop,
    // but dispose disconnects every output after 40 ms. Stop playback now
    // and let the master release its own connection first.
    this.stop();
    setTimeout(() => super.dispose(), 60);
  }
}

export function foundryPlayer(
  ctx: BaseAudioContext,
  output: AudioNode,
  data: ArrayBuffer,
) {
  // The complete bank decodes to 103 MiB in Chromium at 48 kHz. Only
  // the title needs it. Phrase players retain the default 96 MiB cap.
  const budget = 112 * 1024 * 1024 * Math.max(1, ctx.sampleRate / 48000);
  const bank = foundryBank(data);
  return new FoundryPlayer(
    ctx,
    output,
    () => {
      throw new Error("Unexpected recorded clip");
    },
    budget,
    bank,
  );
}

export function foundryScore(score: SongSource): SongSource {
  if (score.recording || score.channels.length !== 14 || score.loopBars !== 54)
    throw Error("Expected the Foundry tracker score");
  return {
    ...score,
    // Soundplan's transition transport requires a timing layer. It has
    // no audio clips. All sound comes from the live note channels.
    recording: [
      { name: "Clock", floor: 1, quantize: "beat", fadeBeats: 1, clips: [] },
    ],
    channels: score.channels.map((channel) => ({
      ...channel,
      alongside: true,
    })),
    sections: [{ name: "Title", entry: 0, exit: score.loopBars, repeat: true }],
  };
}
