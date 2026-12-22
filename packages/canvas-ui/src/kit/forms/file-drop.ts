import { uiTheme } from "@sidereal/ui/theme";
import { contains, type Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import {
  chamfer,
  drawBoxAction,
  drawField,
  drawPending,
  fieldTone,
  type FieldProps,
} from "./field";
import { drawFormIcon } from "./icons";
import { formatNumber } from "./parse";

type Row = Pick<Rect, "x" | "y" | "w">;
export interface DroppedFile {
  readonly id: string;
  readonly name: string;
  /** Bytes. Left out for a blueprint that is not a file. */
  readonly size?: number;
  readonly state?: "ready" | "loading" | "failed";
  /** 0 to 1 while loading, when it is known. */
  readonly progress?: number;
  /** What was found inside, or why it failed. */
  readonly note?: string;
}
export interface FileDropProps extends FieldProps {
  readonly files: readonly DroppedFile[];
  readonly add: (files: File[]) => void;
  readonly remove: (id: string) => void;
  /** File endings such as ".json". Everything is accepted without them. */
  readonly accept?: readonly string[];
  /** Largest file in bytes. */
  readonly maxSize?: number;
  readonly maxFiles?: number;
  /** What to call the thing that is wanted. */
  readonly noun?: string;
  /** Opens a chooser. The browser's own is used when it has one. */
  readonly choose?: () => void;
  /** Something acceptable is being dragged over the zone inside the game. */
  readonly over?: boolean;
}

export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (bytes >= 1000 && i < units.length - 1) {
    bytes /= 1000;
    i++;
  }
  return `${formatNumber(bytes, bytes < 10 && i ? 1 : 0)} ${units[i]}`;
}
/** Split a drop into what can be taken and the reasons for the rest. */
export function sortFiles<
  T extends { readonly name: string; readonly size: number },
>(
  files: readonly T[],
  rules: Pick<FileDropProps, "accept" | "maxSize" | "maxFiles"> & {
    readonly held: number;
  },
) {
  const { accept, maxSize = Infinity, maxFiles = Infinity } = rules;
  const taken: T[] = [],
    refused: string[] = [];
  for (const file of files) {
    const name = file.name.toLowerCase();
    if (accept && !accept.some((end) => name.endsWith(end.toLowerCase())))
      refused.push(`${file.name} is not ${accept.join(" or ")}`);
    else if (file.size > maxSize)
      refused.push(
        `${file.name} is ${formatBytes(file.size)}, over the ${formatBytes(maxSize)} limit`,
      );
    else if (!file.size) refused.push(`${file.name} is empty`);
    else if (rules.held + taken.length >= maxFiles)
      refused.push(
        maxFiles === 1
          ? "Only one file fits here"
          : `No more than ${maxFiles} files`,
      );
    else taken.push(file);
  }
  return { taken, refused: [...new Set(refused)] };
}

type OpenPicker = (options: object) => Promise<{ getFile(): Promise<File> }[]>;
/** Take files dropped on the canvas from the desktop, or chosen in a browser
 * that offers a file chooser to scripts. Reading them is the caller's job. */
export function createFileDrop(ui: CanvasUI, id: string) {
  let zone: Rect | undefined,
    props: FileDropProps | undefined,
    frame = -1,
    over = false,
    notice = "";
  const point = (e: DragEvent) => {
    const r = ui.canvas.getBoundingClientRect();
    return [
      (e.clientX - r.left) / ui.scale,
      (e.clientY - r.top) / ui.scale,
    ] as const;
  };
  /** Only a zone that is on screen and not covered may take a drop. */
  const open = (x: number, y: number) => {
    if (!zone || !props || ui.paintMetrics().repaints - frame > 1) return false;
    const top = [...ui.hits].reverse().find((h) => contains(h.rect, x, y));
    return (
      contains(zone, x, y) &&
      !!top?.id.startsWith(id) &&
      !props.disabled &&
      !props.readOnly &&
      !props.pending
    );
  };
  const take = (files: File[]) => {
    if (!props || !files.length) return;
    const { taken, refused } = sortFiles(files, {
      ...props,
      held: props.files.length,
    });
    notice =
      refused.length > 1
        ? `${refused[0]}, and ${refused.length - 1} more refused`
        : (refused[0] ?? "");
    if (taken.length) props.add(taken);
    ui.invalidate();
  };
  const carries = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  const hover = (e: DragEvent) => {
    if (!carries(e) || !props) return;
    // Without this the browser would leave the game and open the file.
    e.preventDefault();
    const now = open(...point(e));
    if (e.dataTransfer) e.dataTransfer.dropEffect = now ? "copy" : "none";
    if (now !== over) {
      over = now;
      ui.invalidate();
    }
  };
  const leave = () => {
    if (!over) return;
    over = false;
    ui.invalidate();
  };
  const drop = (e: DragEvent) => {
    if (!carries(e) || !props) return;
    e.preventDefault();
    const here = open(...point(e));
    leave();
    if (here) take(Array.from(e.dataTransfer?.files ?? []));
  };
  const listeners = [
    ["dragenter", hover],
    ["dragover", hover],
    ["dragleave", leave],
    ["drop", drop],
  ] as const;
  for (const [name, fn] of listeners) ui.canvas.addEventListener(name, fn);

  const picker = (globalThis.window as { showOpenFilePicker?: OpenPicker })
    ?.showOpenFilePicker;
  const browse = () => {
    if (props?.choose) return props.choose();
    const { accept, maxFiles, noun = "Files" } = props ?? {};
    void picker?.({
      multiple: maxFiles !== 1,
      ...(accept
        ? {
            types: [
              {
                description: noun,
                accept: { "application/octet-stream": accept },
              },
            ],
          }
        : {}),
    })
      .then((handles) => Promise.all(handles.map((h) => h.getFile())))
      .then(take)
      // Closing the chooser is not a fault.
      .catch(() => {});
  };
  return {
    /** For a blueprint dragged inside the game: is this point a valid target? */
    accepts: (x: number, y: number) => open(x, y),
    dispose() {
      for (const [name, fn] of listeners)
        ui.canvas.removeEventListener(name, fn);
    },
    draw(r: Row, next: FileDropProps) {
      props = next;
      frame = ui.paintMetrics().repaints;
      const { files, disabled, pending, noun = "file" } = next;
      const full = files.length >= (next.maxFiles ?? Infinity);
      const field: FieldProps = {
        ...next,
        warning: next.warning ?? (notice || undefined),
      };
      const touch = ui.pointerType === "touch";
      const lit = over || !!next.over;
      const canChoose = !!(next.choose ?? picker);
      return drawField(ui, id, r, field, 0, (box) => {
        const c = ui.ctx;
        const row = touch ? 48 : 40;
        let y = box.y;
        for (const file of files) {
          drawFile(file, { ...box, y, h: row });
          y += row + 5;
        }
        if (full) {
          zone = undefined;
          return y - box.y - 5;
        }
        const h = files.length ? 48 : 92;
        zone = { ...box, y, h };
        c.save();
        chamfer(c, zone, uiTheme.frame.cornerCut);
        c.globalAlpha = disabled ? 0.5 : 1;
        c.fillStyle = lit ? uiTheme.colors.raised : uiTheme.colors.input;
        c.fill();
        const tone = fieldTone(field);
        const focused = ui.focus === id;
        c.strokeStyle =
          lit || focused
            ? palette.blue
            : tone
              ? uiTheme.colors[tone]
              : palette.line;
        c.lineWidth = lit || focused ? 2 : 1;
        c.setLineDash([6, 5]);
        c.stroke();
        c.setLineDash([]);
        c.restore();
        const title = lit
          ? `Release to add the ${noun}`
          : files.length
            ? `Drop another ${noun}`
            : `Drop a ${noun} here`;
        const rules = [
          next.accept?.join(", "),
          next.maxSize && `up to ${formatBytes(next.maxSize)}`,
        ]
          .filter(Boolean)
          .join(", ");
        const color = disabled
          ? uiTheme.colors.textMuted
          : lit
            ? palette.blue
            : palette.text;
        const small = files.length > 0;
        const w = Math.min(box.w - 60, ui.measureWidth(canvasFont(15), title));
        const left = box.x + (box.w - w - 28) / 2;
        const line = small ? y + (h - 15) / 2 : y + 20;
        drawFormIcon(
          ui,
          { x: left, y: line - 2, w: 20, h: 20 },
          "upload",
          disabled ? uiTheme.colors.textMuted : palette.blue,
          18,
        );
        ui.text(title, left + 28, line, 15, color, w + 1);
        if (!small) {
          c.save();
          c.textAlign = "center";
          if (rules)
            ui.text(
              rules,
              box.x + box.w / 2,
              y + 43,
              13,
              uiTheme.colors.textMuted,
              box.w - 24,
            );
          if (canChoose)
            ui.text(
              touch ? "Tap to choose" : "or click to choose",
              box.x + box.w / 2,
              y + 62,
              13,
              disabled ? uiTheme.colors.textMuted : palette.blue,
              box.w - 24,
            );
          c.restore();
        }
        ui.hits.push({
          id,
          label: canChoose
            ? `${next.label}. Choose a ${noun}`
            : `${next.label}. ${title}`,
          a11y: {
            role: "button",
            label: next.label,
            description: [title, rules, field.error ?? field.warning]
              .filter(Boolean)
              .join(". "),
            disabled,
          },
          rect: zone,
          disabled: disabled || pending || next.readOnly,
          action: canChoose ? browse : () => {},
        });
        return y + h - box.y;
      });
    },
  };

  function drawFile(file: DroppedFile, r: Rect) {
    const c = ui.ctx;
    const failed = file.state === "failed";
    chamfer(c, r, 6);
    c.fillStyle = uiTheme.colors.input;
    c.fill();
    c.strokeStyle = failed ? palette.red : palette.line;
    c.lineWidth = 1;
    c.stroke();
    drawFormIcon(
      ui,
      { x: r.x + 8, y: r.y, w: 20, h: r.h },
      failed ? "alert" : "file",
      failed ? palette.red : palette.blue,
      17,
    );
    const slot = props?.readOnly || props?.disabled ? 0 : r.h;
    const size = file.size === undefined ? "" : formatBytes(file.size);
    const sizeWidth = size ? ui.measureWidth(canvasFont(13), size) + 12 : 0;
    const loading = file.state === "loading";
    const room = r.w - 40 - slot - (loading ? 28 : 0);
    const two = !!file.note;
    ui.text(
      file.name,
      r.x + 36,
      r.y + (two ? 5 : (r.h - 15) / 2),
      15,
      palette.text,
      room - sizeWidth,
    );
    if (size)
      ui.text(
        size,
        r.x + 36 + room - sizeWidth + 10,
        r.y + (two ? 6 : (r.h - 13) / 2),
        13,
        uiTheme.colors.textMuted,
      );
    if (file.note)
      ui.text(
        file.note,
        r.x + 36,
        r.y + r.h - 18,
        13,
        failed ? palette.red : palette.muted,
        room,
      );
    if (loading) {
      drawPending(ui, { x: r.x + r.w - slot - 22, y: r.y, w: 16, h: r.h });
      if (file.progress !== undefined) {
        c.fillStyle = uiTheme.colors.raised;
        c.fillRect(r.x + 8, r.y + r.h - 3, r.w - 16, 2);
        c.fillStyle = palette.blue;
        c.fillRect(
          r.x + 8,
          r.y + r.h - 3,
          (r.w - 16) * Math.min(1, file.progress),
          2,
        );
      }
    }
    if (slot)
      drawBoxAction(
        ui,
        { x: r.x + r.w - slot, y: r.y, w: slot, h: r.h },
        {
          id: `${id}-remove-${file.id}`,
          icon: "close",
          label: `Remove ${file.name}`,
          run: () => {
            notice = "";
            props?.remove(file.id);
            ui.invalidate();
          },
        },
      );
  }
}
