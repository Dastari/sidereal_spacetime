/**
 * The Music preview room of developer mode (#876): lets an admin browse every
 * music piece grouped by tag, search, play/stop a preview, and watch elapsed time.
 * Uses only existing canvas kit primitives.
 */
import { createPropertyGrid } from "../kit/data/property-grid";
import type { PropertyGroup } from "../kit/data/property-grid";
import { drawStatusMessage } from "../kit/data/paint";
import { drawBadge } from "../kit/display/badge";
import { drawButton } from "../kit/display/button";
import { drawIcon } from "../kit/display/icon";
import { drawPlate } from "../kit/display/hud";
import { alpha, clampLines, drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import {
  createDeveloperOutliner,
  type DeveloperOutlinerProps,
} from "./outliner";
import { drawDeveloperPanel } from "./panel";

export interface DeveloperMusicNowPlaying {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly elapsedSeconds: number;
  readonly totalSeconds: number;
}
export interface DeveloperMusicSelected {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly seconds: number;
  readonly playing: boolean;
  readonly groups: readonly PropertyGroup[];
}
export interface DeveloperMusicProps {
  readonly outliner: DeveloperOutlinerProps;
  readonly playing?: DeveloperMusicNowPlaying;
  readonly selected?: DeveloperMusicSelected;
  readonly empty?: { readonly title: string; readonly detail?: string };
  readonly onPlay: (id: string) => void;
  readonly onStop: () => void;
}

export function formatMusicTime(seconds: number): string {
  const safe =
    Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

const GAP = 12;

export function musicLayout(r: Rect) {
  const phone = r.w < 700;
  if (phone) {
    const top = Math.min(260, Math.round(r.h * 0.42));
    return {
      list: {
        x: r.x,
        y: r.y + top + GAP,
        w: r.w,
        h: Math.max(120, r.h - top - GAP),
      },
      stage: { x: r.x, y: r.y, w: r.w, h: top },
    };
  }
  const listW = Math.min(340, Math.max(260, Math.round(r.w * 0.3)));
  return {
    list: { x: r.x, y: r.y, w: listW, h: r.h },
    stage: { x: r.x + listW + GAP, y: r.y, w: r.w - listW - GAP, h: r.h },
  };
}

export function createDeveloperMusic(ui: CanvasUI, id: string) {
  const outliner = createDeveloperOutliner(ui, id + "-list", {
      expanded: [],
    }),
    grid = createPropertyGrid(ui, id + "-fields", { label: "Track details" });

  return {
    outliner,
    draw(r: Rect, p: DeveloperMusicProps) {
      const at = musicLayout(r);
      ui.panels.push(at.list, at.stage);
      outliner.draw(at.list, p.outliner);

      const body = drawDeveloperPanel(ui, id + "-stage", at.stage, {
        title: p.selected
          ? p.selected.title
          : p.playing
            ? p.playing.title
            : "MUSIC",
        detail: p.playing
          ? `Playing · ${formatMusicTime(p.playing.elapsedSeconds)} / ${formatMusicTime(p.playing.totalSeconds)}`
          : "Game chooses its own music",
        icon: "music",
      });

      const c = ui.ctx;
      // Now-playing transport plate at top of stage.
      const cardH = 92;
      const card: Rect = { x: body.x, y: body.y, w: body.w, h: cardH };
      drawPlate(ui, card, { opacity: 0.95 });

      const btnW = 104;
      const btnRect: Rect = {
        x: card.x + card.w - btnW - 12,
        y: card.y + 14,
        w: btnW,
        h: 32,
      };
      if (p.playing) {
        drawButton(ui, id + "-stop", "Stop", btnRect, p.onStop, {
          variant: "danger",
          icon: "stop",
        });
      } else {
        drawButton(
          ui,
          id + "-play-top",
          "Play",
          btnRect,
          () => {
            if (p.selected) p.onPlay(p.selected.id);
          },
          { variant: "primary", icon: "play", disabled: !p.selected },
        );
      }

      const infoW = Math.max(60, btnRect.x - card.x - 48);
      drawIcon(
        ui,
        { x: card.x + 14, y: card.y + 18, w: 20, h: 20 },
        p.playing ? "volume" : "music",
        { color: p.playing ? palette.gold : palette.muted },
      );
      const heading = p.playing
        ? p.playing.title
        : p.selected
          ? p.selected.title
          : "Nothing playing";
      const line = clampLines(ui, heading, infoW, 1, 15).lines[0] ?? "";
      drawText(ui, line, card.x + 42, card.y + 14, {
        size: 15,
        color: palette.text,
      });
      if (p.playing) {
        drawBadge(ui, card.x + 42, card.y + 36, p.playing.tag, {
          tone: "accent",
        });
      } else {
        drawText(
          ui,
          p.selected
            ? `Ready · ${p.selected.tag} · ${formatMusicTime(p.selected.seconds)}`
            : "Pick a piece on the left to listen",
          card.x + 42,
          card.y + 36,
          { size: 12, color: palette.muted, width: infoW },
        );
      }

      // Elapsed / duration progress bar
      const barY = card.y + 66;
      const elapsedLabel = formatMusicTime(p.playing?.elapsedSeconds ?? 0);
      const totalLabel = formatMusicTime(
        p.playing?.totalSeconds ?? p.selected?.seconds ?? 0,
      );
      drawText(ui, elapsedLabel, card.x + 14, barY - 4, {
        size: 12,
        color: p.playing ? palette.gold : palette.muted,
      });
      const totalW = textWidth(ui, totalLabel, 12);
      drawText(ui, totalLabel, card.x + card.w - 14 - totalW, barY - 4, {
        size: 12,
        color: palette.muted,
      });
      const trackX = card.x + 56;
      const trackW = Math.max(20, card.w - 112);
      const ratio =
        p.playing && p.playing.totalSeconds > 0
          ? Math.min(
              1,
              Math.max(0, p.playing.elapsedSeconds / p.playing.totalSeconds),
            )
          : 0;
      c.save();
      c.fillStyle = alpha(palette.blue, 0.25);
      c.fillRect(trackX, barY, trackW, 6);
      if (ratio > 0) {
        c.fillStyle = palette.gold;
        c.fillRect(trackX, barY, trackW * ratio, 6);
      }
      c.restore();

      const belowY = card.y + card.h + 12;
      const belowH = body.y + body.h - belowY;
      if (belowH < 40) return;

      if (p.empty) {
        drawStatusMessage(
          ui,
          id + "-empty",
          { x: body.x, y: belowY, w: body.w, h: belowH },
          { kind: "empty", title: p.empty.title, detail: p.empty.detail },
        );
        return;
      }

      if (p.selected) {
        let y = belowY;
        const actionW = 140;
        drawButton(
          ui,
          id + "-selected-action",
          p.selected.playing ? "Stop preview" : "Play this piece",
          { x: body.x, y, w: actionW, h: 32 },
          () => {
            if (p.selected!.playing) p.onStop();
            else p.onPlay(p.selected!.id);
          },
          {
            variant: p.selected.playing ? "danger" : "primary",
            icon: p.selected.playing ? "stop" : "play",
          },
        );
        y += 42;
        if (body.y + body.h - y > 40) {
          grid.draw(
            { x: body.x - 4, y, w: body.w + 8, h: body.y + body.h - y },
            { groups: p.selected.groups },
          );
        }
      } else {
        drawStatusMessage(
          ui,
          id + "-none",
          { x: body.x, y: belowY, w: body.w, h: belowH },
          {
            kind: "empty",
            title: "Choose a piece",
            detail:
              "Double-click any piece in the list to listen, or click Play above",
          },
        );
      }
    },
  };
}
export type DeveloperMusicView = ReturnType<typeof createDeveloperMusic>;
