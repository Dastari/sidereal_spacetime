import { audioDecodeWork } from "./interface-work";
// One budget per listener, including both ship and personal sounds.
export const SAMPLE_CACHE_BYTES = 64_000_000;
const SMALL_CACHE_BYTES = 32_000_000;
const ENCODED_BYTES = 4_000_000;
/** Beds play behind a low-pass, so half rate loses nothing and halves their memory. */
const BED_RATE = 24_000;
type Decoder = Pick<BaseAudioContext, "decodeAudioData">;
type Request = {
  key: string;
  bed: boolean;
  play: boolean;
  done: Promise<void>;
  resolve: () => void;
};
const banks = new WeakMap<Decoder, ReturnType<typeof makeBank>>();
export function sampleBank(ctx: Decoder) {
  let bank = banks.get(ctx);
  if (!bank) {
    const device = globalThis.navigator as
      (Navigator & { deviceMemory?: number }) | undefined;
    const small =
      (device?.maxTouchPoints ?? 0) > 0 || (device?.deviceMemory ?? 8) <= 4;
    bank = makeBank(ctx, small ? SMALL_CACHE_BYTES : SAMPLE_CACHE_BYTES);
    banks.set(ctx, bank);
  }
  return bank;
}

const size = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;
const settled = Promise.resolve();
function makeBank(ctx: Decoder, limit: number) {
  const ready = new Map<string, AudioBuffer>();
  const pending = new Map<string, Request>();
  const retry = new Map<string, number>();
  const sizes = new Map<string, number>();
  const encoded = new Map<string, ArrayBuffer>();
  let encodedBytes = 0;
  let bytes = 0;
  let pinned = 0;
  // Count each buffer once, even if several voices share it.
  const held = new WeakMap<AudioBuffer, number>();
  function hold(buffer: AudioBuffer) {
    const count = held.get(buffer) ?? 0;
    if (!count) pinned += size(buffer);
    held.set(buffer, count + 1);
    let live = true;
    return () => {
      if (!live) return;
      live = false;
      const remaining = held.get(buffer)! - 1;
      held.set(buffer, remaining);
      if (!remaining) pinned -= size(buffer);
    };
  }
  const queue: Request[] = [];
  let active = 0;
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
  const played = new WeakSet<AudioBuffer>();
  function get(key: string, touch = true) {
    const hit = ready.get(key);
    if (hit && touch) {
      played.add(hit);
      ready.delete(key);
      ready.set(key, hit);
    }
    return hit;
  }
  function fits(key: string, play: boolean) {
    return (sizes.get(key) ?? 0) <= limit - (play ? pinned : bytes);
  }
  function admit(request: Request, buffer: AudioBuffer) {
    const { key, play } = request;
    const cost = size(buffer);
    // Remember refused and evicted sizes. An unchanged scene can ask every
    // frame without ever fetching or decoding an inadmissible clip again.
    sizes.set(key, cost);
    if (!fits(key, play)) return;
    if (play) {
      played.add(buffer);
      // Only playback can evict. Take unused preloads before played sounds,
      // then the least recently used unpinned buffer.
      for (const recent of [false, true]) {
        if (bytes + cost <= limit) break;
        for (const [old, b] of ready) {
          if (held.get(b) || played.has(b) !== recent) continue;
          ready.delete(old);
          bytes -= size(b);
          if (bytes + cost <= limit) break;
        }
      }
    }
    ready.set(key, buffer);
    bytes += cost;
  }
  async function load(request: Request) {
    const { key, bed } = request;
    if (!fits(key, request.play)) return;
    const alternate = key.replace(/\.opus$/, ".mp3");
    const choices = preferMp3 ? [alternate, key] : [key, alternate];
    for (const url of new Set(choices)) {
      try {
        let data = encoded.get(url);
        if (!data) {
          const response = await fetch(url);
          if (!response.ok) continue;
          data = await response.arrayBuffer();
        }
        const started = audioDecodeWork.size ? performance.now() : undefined;
        // decodeAudioData detaches its argument. Keep a bounded compressed
        // copy for a return to a previous room or a deferred first use.
        const buffer = await (bed ? bedDecoder() : ctx).decodeAudioData(
          data.slice(0),
        );
        if (started !== undefined)
          for (const add of audioDecodeWork) add(performance.now() - started);
        if (encoded.delete(url)) encodedBytes -= data.byteLength;
        if (data.byteLength <= ENCODED_BYTES) {
          encoded.set(url, data);
          encodedBytes += data.byteLength;
          for (const [old, clip] of encoded) {
            if (encodedBytes <= ENCODED_BYTES) break;
            encoded.delete(old);
            encodedBytes -= clip.byteLength;
          }
        }
        if (url !== key) preferMp3 = true;
        retry.delete(key);
        admit(request, buffer);
        return;
      } catch {
        // Unsupported codec, offline or interrupted fetch. Never stop the game.
      }
    }
    retry.set(key, Date.now() + 15000);
  }
  function next() {
    if (active >= 3 || !queue.length) return;
    const urgent = queue.findIndex((r) => r.play);
    const [request] = queue.splice(Math.max(0, urgent), 1);
    active++;
    void load(request).finally(() => {
      pending.delete(request.key);
      active--;
      request.resolve();
      next();
    });
  }
  function preload(
    key: string,
    bed = false,
    priority: "play" | "ahead" = "ahead",
  ): Promise<void> {
    const play = priority === "play";
    const existing = pending.get(key);
    if (existing) {
      if (play) existing.play = true;
      return existing.done;
    }
    if (
      ready.has(key) ||
      !fits(key, play) ||
      (retry.get(key) ?? 0) > Date.now()
    )
      return settled;
    let resolve!: () => void;
    const done = new Promise<void>((finish) => {
      resolve = finish;
    });
    const request = { key, bed, play, done, resolve };
    pending.set(key, request);
    queue.push(request);
    next();
    return done;
  }
  return {
    small: limit === SMALL_CACHE_BYTES,
    get,
    stored: (key: string) =>
      encoded.has(key) || encoded.has(key.replace(/\.opus$/, ".mp3")),
    hold,
    preload,
    stats: () => ({ sounds: ready.size, waiting: pending.size, bytes }),
  };
}
