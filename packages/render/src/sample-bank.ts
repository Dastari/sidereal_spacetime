import { audioDecodeWork } from "./interface-work";
// One budget per listener, including both ship and personal sounds.
export const SAMPLE_CACHE_BYTES = 32_000_000;
/** Beds play behind a low-pass, so half rate loses nothing and halves their memory. */
const BED_RATE = 24_000;
type Decoder = Pick<BaseAudioContext, "decodeAudioData">;
const banks = new WeakMap<Decoder, ReturnType<typeof makeBank>>();
export function sampleBank(ctx: Decoder) {
  let bank = banks.get(ctx);
  if (!bank) {
    bank = makeBank(ctx);
    banks.set(ctx, bank);
  }
  return bank;
}

function makeBank(ctx: Decoder) {
  const ready = new Map<string, AudioBuffer>();
  const pending = new Map<string, Promise<void>>();
  const retry = new Map<string, number>();
  // A playing source retains its PCM even when evicted from an LRU.
  // Keep active buffers in the budget until the last source releases them.
  const held = new WeakMap<AudioBuffer, number>();
  function hold(buffer: AudioBuffer) {
    held.set(buffer, (held.get(buffer) ?? 0) + 1);
    let live = true;
    return () => {
      if (!live) return;
      live = false;
      held.set(buffer, (held.get(buffer) ?? 1) - 1);
    };
  }
  const queue: (() => void)[] = [];
  let active = 0;
  let bytes = 0;
  let preferMp3 = false;
  let slow: Decoder | undefined;
  function bedDecoder(): Decoder {
    if (slow) return slow;
    try {
      slow = new OfflineAudioContext(1, 1, BED_RATE);
    } catch {
      slow = ctx;
    }
    return slow;
  }
  const size = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;
  function get(key: string) {
    const hit = ready.get(key);
    if (hit) {
      ready.delete(key);
      ready.set(key, hit);
    }
    return hit;
  }
  async function load(key: string, bed: boolean) {
    const alternate = key.replace(/\.opus$/, ".mp3");
    const choices = preferMp3 ? [alternate, key] : [key, alternate];
    for (const url of new Set(choices)) {
      try {
        const response = await fetch(url);
        if (!response.ok) continue;
        const data = await response.arrayBuffer(),
          started = audioDecodeWork.size ? performance.now() : undefined;
        const buffer = await (bed ? bedDecoder() : ctx).decodeAudioData(data);
        if (started !== undefined)
          for (const add of audioDecodeWork) add(performance.now() - started);
        if (size(buffer) > SAMPLE_CACHE_BYTES) break;
        if (url !== key) preferMp3 = true;
        retry.delete(key);
        bytes += size(buffer);
        for (const [old, b] of ready) {
          if (bytes <= SAMPLE_CACHE_BYTES) break;
          if (held.get(b)) continue;
          ready.delete(old);
          bytes -= size(b);
        }
        if (bytes > SAMPLE_CACHE_BYTES) {
          bytes -= size(buffer);
          retry.set(key, Date.now() + 600);
          return;
        }
        ready.set(key, buffer);
        return;
      } catch {
        // Unsupported codec, offline or interrupted fetch. Never stop the game.
      }
    }
    retry.set(key, Date.now() + 15000);
  }
  function preload(key: string, bed = false): Promise<void> {
    if (get(key) || (retry.get(key) ?? 0) > Date.now())
      return Promise.resolve();
    const existing = pending.get(key);
    if (existing) return existing;
    const request = new Promise<void>((resolve) => {
      const run = () => {
        active++;
        void load(key, bed).finally(() => {
          pending.delete(key);
          active--;
          resolve();
          queue.shift()?.();
        });
      };
      if (active < 3) run();
      else queue.push(run);
    });
    pending.set(key, request);
    return request;
  }
  return {
    get,
    hold,
    preload,
    stats: () => ({ sounds: ready.size, waiting: pending.size, bytes }),
  };
}
