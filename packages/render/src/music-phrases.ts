import { Player, compileSong, type SongSource } from "soundplan";

type Performance = { song: SongSource; start: number };
type Options = NonNullable<Parameters<Player["play"]>[0]>;

/** Keep the recording and the individual takes on one audio clock. Only one
 * recording phrase is needed to start. The second player streams its own
 * instruments after that, through the same tap, fades and music bus. */
export class PhrasePlayer extends Player {
  private closeParts?: () => void;
  private period = 0;
  constructor(
    private ctx: BaseAudioContext,
    output: AudioNode,
    private url: (file: string) => string,
    private limit: number,
    private read: (signal: AbortSignal) => Promise<ArrayBuffer>,
    private trim: number,
    private theme: boolean,
  ) {
    super(ctx, output, url, limit);
  }

  override async load(score: SongSource) {
    this.period = compileSong(score).lengthSeconds;
    await super.load(score, { ahead: 4 });
  }

  override play(options: Options = {}) {
    const at = options.at ?? this.ctx.currentTime + 0.05;
    super.play({ ...options, at });
    const ctx = this.ctx,
      recorded = this.layerInput(0).gain;
    const mix = ctx.createGain();
    mix.gain.value = 0;
    mix.connect(this.tap(0));
    const abort = new AbortController();
    const parts = new Player(ctx, mix, this.url, this.limit);
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const blend = (time: number, on: boolean, wrap = false) => {
      for (const [param, target] of [
        [recorded, on ? 0 : 1],
        [mix.gain, on ? this.trim : 0],
      ] as const) {
        if (wrap) {
          // Anchor the end fade so it cannot interpolate from the opening.
          param.setValueAtTime(param === recorded ? 0 : this.trim, time);
        } else if (typeof param.cancelAndHoldAtTime === "function") {
          param.cancelAndHoldAtTime(time);
        } else {
          // Firefox has no cancelAndHoldAtTime. Entries start from a stable
          // level. A decode failure leaves immediately from the current gain.
          const held = param.value;
          param.cancelScheduledValues(time);
          param.setValueAtTime(held, time);
        }
        param.linearRampToValueAtTime(target, time + 0.09);
      }
    };
    const close = () => {
      if (stopped) return;
      stopped = true;
      abort.abort();
      clearInterval(timer);
      parts.dispose();
      mix.disconnect();
    };
    this.closeParts = close;
    if (typeof AbortSignal.any !== "function") {
      close();
      return;
    }
    const origin = at - (options.from ?? 0);
    let pass = 0;
    const start = async (performance: Performance) => {
      const epoch = origin + pass * this.period;
      const from = performance.start + Math.max(0, ctx.currentTime - epoch);
      // Soundplan chooses the alternate takes only when the next pass
      // enters its lookahead. Never load all takes at fight start.
      await parts.load(performance.song, { ahead: 8, from });
      if (stopped) return;
      const when = Math.max(epoch, ctx.currentTime + 0.08);
      const offset = performance.start + when - epoch;
      if (offset - from > 6 || when >= epoch + this.period - 0.25) {
        close();
        return;
      }
      parts.play({
        at: when,
        from: offset,
        intensity: 1,
        repeat: !this.theme && options.repeat,
      });
      blend(when, true);
      if (this.theme && options.repeat) {
        // The authored count-in sits outside the 130.8 s recording loop.
        // Cross the wrap on the recording while the next opening decodes.
        blend(epoch + this.period - 0.12, false, true);
      }
      timer = setInterval(() => {
        if (parts.missed) {
          clearInterval(timer);
          blend(ctx.currentTime, false);
          setTimeout(close, 150);
        } else if (
          this.theme &&
          options.repeat &&
          ctx.currentTime >= epoch + this.period
        ) {
          clearInterval(timer);
          pass = Math.floor((ctx.currentTime - origin) / this.period);
          void start(performance).catch(close);
        }
      }, 100);
    };
    void this.read(abort.signal)
      .then((data) => {
        if (stopped) return;
        const performance: Performance = JSON.parse(
          new TextDecoder().decode(data),
        );
        const length = compileSong(performance.song).lengthSeconds;
        if (
          !Number.isFinite(performance.start) ||
          performance.start < 0 ||
          length - performance.start < this.period - 0.001 ||
          !performance.song.recording?.length
        )
          throw Error("Incompatible phrase score");
        return start(performance);
      })
      .catch(close);
  }

  override stop() {
    this.closeParts?.();
    this.closeParts = undefined;
    super.stop();
  }
}
