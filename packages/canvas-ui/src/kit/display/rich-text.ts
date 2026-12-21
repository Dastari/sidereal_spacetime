import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import { drawIcon } from "./icon";
import { alpha, drawSeparator } from "./text";

/** A run of text with one style. */
export interface RichSpan {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly code?: boolean;
  readonly href?: string;
}
export type RichBlock =
  | {
      readonly kind: "heading";
      readonly level: 1 | 2 | 3;
      readonly spans: readonly RichSpan[];
    }
  | { readonly kind: "paragraph"; readonly spans: readonly RichSpan[] }
  | { readonly kind: "quote"; readonly spans: readonly RichSpan[] }
  | {
      readonly kind: "item";
      readonly marker: string;
      readonly depth: number;
      readonly done?: boolean;
      readonly spans: readonly RichSpan[];
    }
  | { readonly kind: "rule" };

const INLINE =
  /`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s](?:[^*]*[^*\s])?)\*|!\[([^\]]*)\]\([^)]*\)|\[([^\]]+)\]\(([^)\s]+)\)/g;

function parseSpans(source: string, base: Partial<RichSpan> = {}): RichSpan[] {
  const out: RichSpan[] = [];
  let at = 0;
  const plain = (text: string) => {
    if (text) out.push({ ...base, text });
  };
  for (const m of source.matchAll(INLINE)) {
    plain(source.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ ...base, text: m[1], code: true });
    else if (m[2] !== undefined)
      out.push(...parseSpans(m[2], { ...base, bold: true }));
    else if (m[3] !== undefined)
      out.push(...parseSpans(m[3], { ...base, italic: true }));
    else if (m[4] !== undefined) plain(m[4]);
    else out.push({ ...base, text: m[5], href: m[6] });
  }
  plain(source.slice(at));
  return out;
}

/** A small, safe part of Markdown: headings, lists, tasks, quotes, rules,
 * bold, italic, code and links. Anything else stays as plain text. */
export function parseRichText(source: string): RichBlock[] {
  const blocks: RichBlock[] = [];
  let open: { kind: "paragraph" | "quote"; lines: string[] } | undefined;
  const close = () => {
    if (open)
      blocks.push({
        kind: open.kind,
        spans: parseSpans(open.lines.join(" ")),
      });
    open = undefined;
  };
  const join = (kind: "paragraph" | "quote", line: string) => {
    if (open?.kind !== kind) {
      close();
      open = { kind, lines: [] };
    }
    open!.lines.push(line);
  };
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const item = /^(\s*)([-*]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.+)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    if (!line.trim()) close();
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      close();
      blocks.push({ kind: "rule" });
    } else if (heading) {
      close();
      blocks.push({
        kind: "heading",
        level: heading[1].length as 1 | 2 | 3,
        spans: parseSpans(heading[2]),
      });
    } else if (item) {
      close();
      blocks.push({
        kind: "item",
        marker: /\d/.test(item[2]) ? item[2].replace(")", ".") : "•",
        depth: Math.min(3, Math.floor(item[1].length / 2)),
        done: item[3] === undefined ? undefined : item[3] !== " ",
        spans: parseSpans(item[4]),
      });
    } else if (quote) join("quote", quote[1]);
    else join("paragraph", line.trim());
  }
  close();
  return blocks;
}

interface Piece {
  readonly text: string;
  readonly x: number;
  readonly w: number;
  readonly font: string;
  readonly span: RichSpan;
}
interface Line {
  readonly y: number;
  readonly h: number;
  readonly size: number;
  readonly pieces: readonly Piece[];
  readonly block: RichBlock;
  readonly first: boolean;
}
export interface RichLayout {
  readonly lines: readonly Line[];
  readonly height: number;
}

const spanFont = (span: RichSpan, size: number, heading: boolean) => {
  if (span.code) return canvasFont(size - 1, "number");
  if (heading) return canvasFont(size, "label");
  // Fira Sans ships in one weight; the browser derives bold and italic.
  return (
    (span.italic ? "italic " : "") +
    canvasFont(size, "body").replace(/^400/, span.bold ? "700" : "400")
  );
};

export function layoutRichText(
  ui: CanvasUI,
  blocks: readonly RichBlock[],
  width: number,
): RichLayout {
  const lines: Line[] = [];
  let y = 0;
  let previous: RichBlock["kind"] | undefined;
  for (const block of blocks) {
    const tight = previous === "item" && block.kind === "item";
    if (previous) y += tight ? 4 : block.kind === "heading" ? 18 : 12;
    previous = block.kind;
    if (block.kind === "rule") {
      lines.push({ y, h: 9, size: 0, pieces: [], block, first: true });
      y += 9;
      continue;
    }
    const heading = block.kind === "heading";
    const size = heading ? [24, 19, 16][block.level - 1] : 15;
    const step = Math.round(size * (heading ? 1.25 : 1.5));
    const indent =
      block.kind === "item"
        ? 22 + block.depth * 18
        : block.kind === "quote"
          ? 16
          : 0;
    const limit = Math.max(20, width - indent);
    let pieces: Piece[] = [];
    let x = 0,
      first = true;
    const flush = () => {
      lines.push({ y, h: step, size, pieces, block, first });
      y += step;
      pieces = [];
      x = 0;
      first = false;
    };
    for (const span of block.spans) {
      const font = spanFont(span, size, heading);
      for (let word of span.text.split(/(?<=\s)/)) {
        let w = ui.measureWidth(font, word);
        if (x && x + ui.measureWidth(font, word.trimEnd()) > limit) flush();
        // A word longer than the line breaks where it must.
        while (w > limit && word.length > 1) {
          let n = Math.max(1, Math.floor((word.length * limit) / w));
          while (n > 1 && ui.measureWidth(font, word.slice(0, n)) > limit) n--;
          pieces.push({
            text: word.slice(0, n),
            x: indent,
            w: limit,
            font,
            span,
          });
          word = word.slice(n);
          w = ui.measureWidth(font, word);
          flush();
        }
        const last = pieces.at(-1);
        if (last && last.span === span && last.x + last.w === indent + x)
          pieces[pieces.length - 1] = {
            ...last,
            text: last.text + word,
            w: last.w + w,
          };
        else pieces.push({ text: word, x: indent + x, w, font, span });
        x += w;
      }
    }
    flush();
  }
  return { lines, height: y };
}

/** Paint the visible lines of a laid out document. Links go to `onLink`; this
 * never opens an address itself. */
export function drawRichLayout(
  ui: CanvasUI,
  id: string,
  r: Rect,
  layout: RichLayout,
  options: {
    readonly onLink?: (href: string) => void;
    /** Skip lines outside this area. */
    readonly clip?: Rect;
  } = {},
) {
  const c = ui.ctx;
  const clip = options.clip ?? r;
  const links = new Map<RichSpan, number>();
  c.save();
  c.textBaseline = "top";
  for (const line of layout.lines) {
    // Number every link so ids stay the same while scrolling.
    for (const { span } of line.pieces)
      if (span.href && !links.has(span)) links.set(span, links.size);
    const y = r.y + line.y;
    if (y + line.h < clip.y || y > clip.y + clip.h) continue;
    const { block } = line;
    if (block.kind === "rule") {
      drawSeparator(ui, { x: r.x, y, w: r.w, h: line.h });
      continue;
    }
    if (block.kind === "quote") {
      c.fillStyle = palette.blue;
      c.fillRect(r.x, y, 2, line.h);
    }
    if (block.kind === "item" && line.first) {
      const x = r.x + block.depth * 18;
      if (block.done !== undefined) {
        c.strokeStyle = block.done ? uiTheme.colors.success : palette.line;
        c.lineWidth = 1.25;
        c.strokeRect(x + 1.5, y + 5.5, 12, 12);
        if (block.done)
          drawIcon(ui, { x: x + 1, y: y + 5, w: 13, h: 13 }, "check", {
            color: uiTheme.colors.success,
          });
      } else {
        c.fillStyle = palette.blue;
        if (block.marker === "•") c.fillRect(x + 4, y + 9, 5, 5);
        else {
          c.font = canvasFont(15, "label");
          c.fillText(block.marker, x + 2, y + 4);
        }
      }
    }
    for (const { span, text, x, w, font } of line.pieces) {
      const left = r.x + x,
        top = y + (line.h - line.size) / 2;
      if (span.code) {
        c.fillStyle = uiTheme.surface.inset;
        c.fillRect(left - 1, y + 1, w + 2, line.h - 3);
        c.strokeStyle = alpha(palette.line, 0.4);
        c.lineWidth = 1;
        c.strokeRect(left - 0.5, y + 1.5, w + 1, line.h - 4);
      }
      const link = span.href && `${id}-link-${links.get(span)}`;
      const active = link && (ui.hover === link || ui.focus === link);
      c.font = font;
      c.fillStyle = link
        ? active
          ? palette.text
          : palette.blue
        : block.kind === "heading"
          ? block.level === 1
            ? palette.text
            : palette.blue
          : span.bold || span.code
            ? palette.text
            : block.kind === "quote"
              ? uiTheme.colors.textSecondary
              : palette.muted;
      c.fillText(text, left, top);
      if (!link) continue;
      c.fillRect(left, top + line.size + 1, w, active ? 2 : 1);
      ui.hits.push({
        id: link,
        rect: { x: left, y, w, h: line.h },
        label: `${span.text}, link`,
        skipTab: ui.hits.some((hit) => hit.id === link),
        disabled: !options.onLink,
        action: () => options.onLink?.(span.href!),
      });
    }
  }
  c.restore();
}

/** Scrolling reader for lore, mail and patch notes. Parses and lays out only
 * when the text or width changes. */
export function createRichTextReader(ui: CanvasUI) {
  let source: string | undefined,
    blocks: RichBlock[] = [],
    layout: RichLayout = { lines: [], height: 0 },
    width = -1,
    face = "",
    scroll = 0;
  return {
    /** Height the whole document needs at this width. */
    measure(value: string, w: number) {
      // Metrics change once the bundled fonts finish loading.
      const sample =
        canvasFont(15, "body") + ui.measureWidth(canvasFont(15, "body"), "Mg");
      if (value !== source) {
        blocks = parseRichText(value);
        scroll = 0;
      }
      if (value !== source || w !== width || sample !== face)
        layout = layoutRichText(ui, blocks, w);
      source = value;
      width = w;
      face = sample;
      return layout.height;
    },
    scrollTo(value: number) {
      scroll = Math.max(0, value);
      ui.invalidate();
    },
    draw(
      id: string,
      r: Rect,
      value: string,
      options: {
        readonly label?: string;
        readonly onLink?: (href: string) => void;
      } = {},
    ) {
      const inner = Math.max(20, r.w - 14);
      const limit = Math.max(0, this.measure(value, inner) - r.h);
      scroll = Math.min(scroll, limit);
      const move = (delta: number) => {
        const next = Math.max(0, Math.min(limit, scroll + delta));
        const used = next !== scroll;
        scroll = next;
        if (used) ui.invalidate();
        return used;
      };
      const focused = ui.focus === id && ui.inputModality !== "pointer";
      if (limit > 0)
        ui.hits.push({
          id,
          rect: r,
          label: options.label ?? "Document",
          a11y: {
            role: "region",
            label: options.label ?? "Document",
            valueText: `${Math.round((scroll / limit) * 100)}% read`,
          },
          action: () => {},
          drag: (_dx, dy) => void move(-dy),
          wheel: (dy) => move(dy),
          key: ({ key }) => {
            const step: Record<string, number> = {
              ArrowDown: 42,
              ArrowUp: -42,
              PageDown: r.h * 0.85,
              PageUp: -r.h * 0.85,
              Home: -Infinity,
              End: Infinity,
            };
            if (!(key in step)) return false;
            move(step[key]);
            return true;
          },
        });
      const view = { ...r, w: inner };
      ui.scrollRegion(view, () =>
        drawRichLayout(ui, id, { ...view, y: r.y - scroll }, layout, {
          onLink: options.onLink,
          clip: view,
        }),
      );
      if (!limit) return;
      const c = ui.ctx;
      const h = Math.max(24, (r.h * r.h) / (limit + r.h));
      c.fillStyle = alpha(palette.line, 0.25);
      c.fillRect(r.x + r.w - 4, r.y, 3, r.h);
      c.fillStyle = focused ? palette.blue : palette.line;
      c.fillRect(r.x + r.w - 4, r.y + (scroll / limit) * (r.h - h), 3, h);
    },
  };
}
