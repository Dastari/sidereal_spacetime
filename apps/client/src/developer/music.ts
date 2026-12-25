/**
 * The Music room of developer mode (#876): lists every music piece grouped by tag,
 * lets an admin search, play/stop a preview with elapsed time, and returns to the
 * game's own music choice as soon as the preview stops or the room is left.
 *
 * Built against the interface exposed by PR #1110 on `gameAudio`:
 *   gameAudio.listMusic() -> { id, title, tag, seconds }[]
 *   gameAudio.playMusic(id)
 *   gameAudio.stopMusic()
 */
import {
  createDeveloperMusic,
  formatMusicTime,
  type DeveloperBarProps,
} from "@sidereal/canvas-ui/developer";
import {
  iconPainter,
  nameText,
  type PaletteCommand,
  type StatusItem,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import { gameAudio } from "../game-audio";

type Ui = Parameters<typeof createDeveloperMusic>[0];
type Rect = { x: number; y: number; w: number; h: number };

export interface MusicTrack {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly seconds: number;
}
export interface DeveloperMusicPlayer {
  listMusic(): readonly MusicTrack[];
  playMusic(id: string): void;
  stopMusic(): void;
  /** The music of conversations, off until the owner has decided. */
  talkMusicAllowed?(): boolean;
  allowTalkMusic?(on: boolean): void;
}
export interface MusicHost {
  readonly may: () => boolean;
  readonly player?: DeveloperMusicPlayer;
  readonly now?: () => number;
}

/**
 * Runtime adapter to `gameAudio`: uses PR #1110's `listMusic`/`playMusic`/`stopMusic`
 * when present, and safely stubs them until #1110 is joined.
 */
export function gameAudioMusicPlayer(): DeveloperMusicPlayer {
  const api = gameAudio as unknown as Partial<DeveloperMusicPlayer>;
  return {
    listMusic: () =>
      typeof api.listMusic === "function" ? api.listMusic() : [],
    playMusic: (id) => {
      if (typeof api.playMusic === "function") api.playMusic(id);
    },
    stopMusic: () => {
      if (typeof api.stopMusic === "function") api.stopMusic();
    },
    talkMusicAllowed: gameAudio.talkMusicAllowed,
    allowTalkMusic: gameAudio.allowTalkMusic,
  };
}

const TALK_TAG = "Conversations";
const trackNode = (id: string) => `track:${id}`;
const readTrackNode = (node: string | undefined) =>
  node?.startsWith("track:") ? node.slice(6) : undefined;
const tagLabel = (tag: string) =>
  tag ? tag[0]!.toUpperCase() + tag.slice(1).replace(/[_-]+/g, " ") : "Other";

export function createMusicRoom(ui: Ui, host: MusicHost) {
  const view = createDeveloperMusic(ui, "developer-music"),
    player = host.player ?? gameAudioMusicPlayer(),
    now = host.now ?? (() => performance.now());

  let tracks: readonly MusicTrack[] = [],
    selected: string | undefined,
    playingId: string | undefined,
    startedAtMs = 0,
    ticker: ReturnType<typeof setInterval> | undefined;

  const stopTicker = () => {
    if (ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  };
  const stop = () => {
    if (!playingId) return;
    playingId = undefined;
    startedAtMs = 0;
    stopTicker();
    player.stopMusic();
    ui.invalidate();
  };
  const play = (id: string) => {
    const found = tracks.find((t) => t.id === id);
    if (!found) return;
    selected = trackNode(found.id);
    playingId = found.id;
    startedAtMs = now();
    player.playMusic(found.id);
    stopTicker();
    ticker = setInterval(() => ui.invalidate(), 250);
    ui.invalidate();
  };
  const reload = () => {
    tracks = [...player.listMusic()];
    if (playingId && !tracks.some((t) => t.id === playingId)) stop();
    if (selected && !tracks.some((t) => trackNode(t.id) === selected))
      selected = undefined;
    if (!selected && tracks[0]) selected = trackNode(tracks[0].id);
    ui.invalidate();
  };
  const select = (node: string | undefined) => {
    if (node && !readTrackNode(node)) return;
    selected = node;
    ui.invalidate();
  };
  const elapsedSeconds = () => {
    if (!playingId) return 0;
    const track = tracks.find((t) => t.id === playingId);
    const raw = Math.max(0, (now() - startedAtMs) / 1000);
    return track && track.seconds > 0 ? Math.min(raw, track.seconds) : raw;
  };

  return {
    any: () => host.may(),
    open() {
      if (!host.may()) return;
      reload();
    },
    /** Leaving the Music room stops the preview and returns to the game's own choice. */
    rest() {
      stop();
    },
    refresh() {
      reload();
    },
    close() {
      stop();
    },
    steps: () => ({
      undo: undefined as { label: string; run: () => void } | undefined,
      redo: undefined as { label: string; run: () => void } | undefined,
    }),
    stop() {
      if (playingId) {
        stop();
        return true;
      }
      if (selected) {
        select(undefined);
        return true;
      }
      return false;
    },
    key(e: KeyboardEvent) {
      if (e.code === "Space") {
        if (playingId) stop();
        else {
          const sid = readTrackNode(selected);
          if (sid) play(sid);
        }
        return true;
      }
      if (e.code === "Enter") {
        const sid = readTrackNode(selected);
        if (sid) {
          play(sid);
          return true;
        }
      }
      return false;
    },
    commands: (): PaletteCommand[] =>
      tracks.map((t) => ({
        id: trackNode(t.id),
        label: nameText(t.title),
        detail: `${tagLabel(t.tag)} · ${formatMusicTime(t.seconds)}`,
        group: "Music",
        icon: iconPainter("music"),
        run: () => play(t.id),
      })),
    badge: (): Pick<DeveloperBarProps, "world" | "access"> =>
      playingId
        ? {
            world: { label: "PREVIEW", tone: "warning" },
            access: "Leaving stops preview",
          }
        : {
            world: { label: "MUSIC", tone: "accent" },
            access: "Preview any piece",
          },
    status: (): StatusItem[] => {
      const active = playingId
        ? tracks.find((t) => t.id === playingId)
        : undefined;
      return [
        active
          ? {
              id: "music-now",
              icon: "volume",
              label: "Now playing",
              value: `${nameText(active.title)} · ${formatMusicTime(elapsedSeconds())} / ${formatMusicTime(active.seconds)}`,
              tone: "warning",
            }
          : {
              id: "music-count",
              icon: "music",
              label: "Music",
              value: `${tracks.length} piece${tracks.length === 1 ? "" : "s"}`,
            },
      ];
    },
    draw(r: Rect) {
      const byTag = new Map<string, MusicTrack[]>();
      for (const t of tracks) {
        const key = t.tag || "other";
        const bucket = byTag.get(key);
        if (bucket) bucket.push(t);
        else byTag.set(key, [t]);
      }
      const nodes: TreeItem[] = [...byTag.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([tag, items]) => ({
          id: `tag:${tag}`,
          label: tagLabel(tag),
          icon: iconPainter("music"),
          badge: { label: String(items.length) },
          children: items.map((t) => ({
            id: trackNode(t.id),
            label: nameText(t.title),
            detail: formatMusicTime(t.seconds),
            icon: iconPainter(playingId === t.id ? "volume" : "music"),
            ...(playingId === t.id
              ? { badge: { label: "Playing", tone: "warning" as const } }
              : {}),
          })),
        }));

      const active = playingId
        ? tracks.find((t) => t.id === playingId)
        : undefined;
      const selId = readTrackNode(selected);
      const sel = selId ? tracks.find((t) => t.id === selId) : undefined;

      view.draw(r, {
        outliner: {
          title: "Music",
          icon: "music",
          nodes,
          total: tracks.length,
          selected,
          select,
          goTo: (node) => {
            const tid = readTrackNode(node);
            if (tid) play(tid);
          },
        },
        playing: active
          ? {
              id: active.id,
              title: nameText(active.title),
              tag: tagLabel(active.tag),
              elapsedSeconds: elapsedSeconds(),
              totalSeconds: active.seconds,
            }
          : undefined,
        selected: sel
          ? {
              id: sel.id,
              title: nameText(sel.title),
              tag: tagLabel(sel.tag),
              seconds: sel.seconds,
              playing: playingId === sel.id,
              groups: [
                {
                  id: "piece",
                  title: "Piece",
                  fields: [
                    {
                      id: "title",
                      label: "Title",
                      kind: "fact",
                      value: sel.title,
                    },
                    {
                      id: "tag",
                      label: "Tag",
                      kind: "fact",
                      value: tagLabel(sel.tag),
                    },
                    {
                      id: "length",
                      label: "Length",
                      kind: "fact",
                      value: formatMusicTime(sel.seconds),
                    },
                    {
                      id: "id",
                      label: "ID",
                      kind: "fact",
                      value: sel.id,
                    },
                    ...(sel.tag === TALK_TAG && player.allowTalkMusic
                      ? [
                          {
                            id: "in-talks",
                            label: "In conversations",
                            kind: "toggle" as const,
                            value: player.talkMusicAllowed?.() ?? false,
                            onChange: (on: boolean) => {
                              player.allowTalkMusic?.(on);
                              ui.invalidate();
                            },
                          },
                        ]
                      : []),
                    {
                      id: "state",
                      label: "State",
                      kind: "fact",
                      value:
                        playingId === sel.id
                          ? `Playing (${formatMusicTime(elapsedSeconds())})`
                          : "Stopped",
                    },
                  ],
                },
              ],
            }
          : undefined,
        empty: !tracks.length
          ? {
              title: "No music pieces listed",
              detail:
                "Pieces appear here once the music player has scores loaded",
            }
          : undefined,
        onPlay: play,
        onStop: stop,
      });
    },
  };
}
export type MusicRoom = ReturnType<typeof createMusicRoom>;
