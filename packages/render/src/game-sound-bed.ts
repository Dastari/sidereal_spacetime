import type { Player, SongSource } from "soundplan";
import type { SoundState } from "./game-sound";

type MusicCue = {
  score: SongSource;
  /** Build-time mapping of phrase filenames to their delivered content hashes. */
  hashes: Readonly<Record<string, string>>;
};
type Scene = SoundState["scene"];
type Catalogue = Partial<Record<Scene, MusicCue>>;
type Transport = Pick<Player, "load" | "play" | "duck" | "dispose">;
type Factory = (
  ctx: BaseAudioContext,
  output: AudioNode,
  resolve: (file: string) => string,
) => Promise<Transport>;

const createPlayer: Factory = async (ctx, output, resolve) => {
  const { Player } = await import("soundplan");
  return new Player(ctx, output, resolve);
};

// Shipping an empty catalogue keeps the music bus silent. No context, audio
// node, timer, dynamic import or asset request is needed for an unscored scene.
const catalogue: Catalogue = {};

export function createBeds(
  ctx: BaseAudioContext,
  music: AudioNode,
  cues: Catalogue = catalogue,
  factory: Factory = createPlayer,
) {
  let closed = false;
  let active: MusicCue | undefined;
  let player: Transport | undefined;
  let generation = 0;

  function clear() {
    generation++;
    player?.dispose();
    player = undefined;
    active = undefined;
  }

  async function prepare(cue: MusicCue, token: number) {
    try {
      const next = await factory(ctx, music, (file) => {
        const hash = cue.hashes[file];
        if (!/^[a-f0-9]{64}$/.test(hash ?? "") || !/^[\w.-]+\.flac$/.test(file))
          throw new Error("Unlisted music asset");
        return "/audio/music/" + hash + "/" + file;
      });
      if (generation !== token) {
        next.dispose();
        return;
      }
      player = next;
      await next.load(cue.score);
      if (generation === token) next.play({ repeat: true, intensity: 0 });
    } catch {
      // Keep effects and speech running. Retry only on a later scene change.
      if (generation === token) {
        player?.dispose();
        player = undefined;
      }
    }
  }
  return {
    update({ scene }: Pick<SoundState, "scene">) {
      if (closed || active === cues[scene]) return;
      clear();
      active = cues[scene];
      if (active) void prepare(active, generation);
    },
    duck(seconds: number) {
      player?.duck(seconds, 0.72);
    },
    dispose() {
      closed = true;
      clear();
    },
  };
}
