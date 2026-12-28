import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { keyed, type KeyHandler, targetHeight } from "./input";
import {
  type ChoiceOption,
  createOptionList,
  type OptionListProps,
} from "./options";
import {
  cell,
  type ChoiceIcon,
  chamfer,
  colors,
  countText,
  glyph,
  iconBox,
  inset,
  line,
  textWidth,
} from "./paint";
import { createPopover } from "./popover";

export interface FieldState {
  readonly label: string;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  /** Why the field is disabled. Announced and shown in the field. */
  readonly reason?: string;
  readonly invalid?: boolean;
}
/** The closed field shared by every drop-down control. */
export function drawPickerField(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: FieldState & {
    readonly text?: string;
    readonly icon?: ChoiceIcon;
    readonly detail?: string;
    readonly open: boolean;
    readonly show: () => void;
    readonly key?: KeyHandler;
    /** Paint chosen items instead of text. */
    readonly content?: (r: Rect) => void;
    readonly clear?: () => void;
    readonly valueText?: string;
    readonly trailing?: ChoiceIcon;
  },
) {
  ui.button(id, "", r, p.show, {
    disabled: p.disabled,
    variant: "secondary",
    a11y: {
      role: "select",
      label: p.label,
      valueText: p.valueText ?? p.text ?? p.placeholder ?? "Nothing chosen",
      expanded: p.open,
      description: p.disabled ? p.reason : undefined,
    },
  });
  const hit = ui.hits.at(-1)!;
  if (!p.disabled)
    hit.key = keyed(ui, (e) => {
      if (p.key?.(e)) return true;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
      // With a controller the arrows go through the form and A opens.
      if (ui.inputModality === "gamepad") return false;
      p.show();
      return true;
    });
  const c = ui.ctx;
  if (p.open || p.invalid) {
    chamfer(c, inset(r, 0.5));
    c.lineWidth = p.invalid ? 2 : 1;
    c.strokeStyle = p.invalid ? colors.danger : colors.primary;
    c.stroke();
  }
  ui.onButton(() => {
    const ink = p.disabled ? colors.textMuted : colors.text;
    let left = r.x + 11,
      right = r.x + r.w - 27;
    if (p.trailing) {
      right -= 3;
      p.trailing(
        ui,
        iconBox({ x: r.x + r.w - 27, y: r.y, w: 18, h: r.h }, 16),
        p.disabled ? colors.textMuted : colors.primary,
      );
    } else
      glyph(
        ui,
        p.disabled && p.reason ? "lock" : p.open ? "up" : "down",
        iconBox({ x: r.x + r.w - 26, y: r.y, w: 16, h: r.h }, 13),
        p.disabled ? colors.textMuted : colors.primary,
      );
    if (p.clear && !p.disabled) {
      const box = { x: right - 20, y: r.y, w: 24, h: r.h };
      glyph(
        ui,
        "cross",
        iconBox(box, 11),
        ui.hover === id + "-clear" ? colors.danger : colors.textMuted,
        1.8,
      );
      const clear = p.clear;
      ui.hits.push({
        id: id + "-clear",
        label: "Clear " + p.label,
        rect: box,
        skipTab: true,
        action: () => {
          clear();
          ui.focus = id;
        },
      });
      right -= 24;
    }
    if (p.invalid) {
      glyph(
        ui,
        "warning",
        iconBox({ x: right - 17, y: r.y, w: 17, h: r.h }, 15),
        colors.danger,
      );
      right -= 22;
    }
    if (p.content)
      return p.content({ x: left, y: r.y, w: right - left, h: r.h });
    if (p.icon) {
      p.icon(
        ui,
        iconBox({ x: left - 1, y: r.y, w: 20, h: r.h }, 20),
        p.disabled ? colors.textMuted : colors.primary,
      );
      left += 27;
    }
    const text =
      p.disabled && p.reason && !p.text ? p.reason : (p.text ?? p.placeholder);
    if (p.detail) {
      const w = Math.min(
        (right - left) * 0.45,
        textWidth(ui, p.detail, 13) + 1,
      );
      line(
        ui,
        p.detail,
        { x: right - w, y: r.y, w, h: r.h },
        { size: 13, color: colors.textSecondary, align: "right" },
      );
      right -= w + 8;
    }
    line(
      ui,
      text ?? "",
      { x: left, y: r.y, w: Math.max(0, right - left), h: r.h },
      { color: p.text ? ink : colors.textMuted },
    );
  });
}
/** `ui.input` with a hint while it is empty and keys for the list under it. */
export function drawPickerInput(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly label: string;
    readonly value: string;
    readonly change: (value: string) => void;
    readonly placeholder?: string;
    readonly max?: number;
    readonly key?: KeyHandler;
    readonly submit?: () => void;
    readonly valueText?: string;
    readonly disabled?: boolean;
    readonly invalid?: boolean;
    /** Enter takes the marked line of the list below. */
    readonly picks?: boolean;
  },
) {
  ui.input(id, p.label, p.value, r, p.change, p.max ?? 60, {
    submit: p.submit ?? (() => {}),
    disabled: p.disabled,
    placeholder: p.placeholder,
    invalid: p.invalid,
  });
  const hit = ui.hits.at(-1)!;
  hit.picks = p.picks;
  if (p.key) {
    const own = hit.key,
      mine = keyed(ui, p.key);
    hit.key = (e) => mine(e) || !!own?.(e);
  }
  if (p.valueText)
    hit.a11y = { role: "input", label: p.label, valueText: p.valueText };
}

interface ListState<T extends string> {
  /** Keep this array between paints. */
  readonly options: readonly ChoiceOption<T>[];
  readonly loading?: boolean;
  readonly error?: string;
  readonly retry?: () => void;
  readonly empty?: string;
}
const LIST_HEIGHT = 330;
const panelWidth = (r: Rect) => Math.max(r.w, 220);
const find = <T extends string>(
  options: readonly ChoiceOption<T>[],
  value: T | null | undefined,
) =>
  value === null || value === undefined
    ? undefined
    : options.find((o) => o.value === value);

export interface SelectProps<T extends string = string>
  extends FieldState, ListState<T> {
  readonly value: T | null;
  readonly change: (value: T) => void;
  /** Offer an empty choice. */
  readonly clear?: () => void;
}
/** One option from a known list. Rows can show an icon, description, count, group
 * and the reason an option is unavailable. Typing jumps to a label. */
export function createSelect<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const list = createOptionList<T>(ui, id + "-list");
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: SelectProps<T>) {
      const open = pop.isOpen() && !p.disabled;
      const chosen = find(p.options, p.value);
      const show = () => {
        list.reset(p.value ?? undefined);
        pop.show();
      };
      const props: OptionListProps<T> = {
        ...p,
        selected: (v) => v === p.value,
        pick: (o) => {
          pop.hide();
          if (o.value !== p.value) p.change(o.value);
        },
      };
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show,
        text: chosen?.label,
        icon: chosen?.icon,
        detail:
          chosen?.detail ??
          (chosen?.count === undefined ? undefined : countText(chosen.count)),
        clear: chosen && p.clear,
        key: (e) => {
          if (e.key.length !== 1 || e.key === " ") return false;
          show();
          list.key(e, props);
          return true;
        },
      });
      if (!open) return;
      const h = Math.min(LIST_HEIGHT, list.height(props) + 12);
      pop.draw(
        r,
        { w: panelWidth(r), h },
        {
          initialFocus: id + "-list",
          draw: (box) => list.draw(inset(box, 6), props),
        },
      );
    },
  };
}

export interface ComboboxProps<
  T extends string = string,
> extends SelectProps<T> {
  /** Offer the typed text as a new option. */
  readonly create?: (text: string) => void;
  /** Search elsewhere as the text changes; `options` then hold the results. */
  readonly search?: (query: string) => void;
}
/** One option from a long list, found by typing in the field. */
export function createCombobox<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const list = createOptionList<T>(ui, id + "-list");
  const inputId = id + "-text";
  let query = "";
  // Search results replace the options, so remember what was picked.
  let picked: ChoiceOption<T> | undefined;
  return {
    isOpen: pop.isOpen,
    query: () => query,
    draw(r: Rect, p: ComboboxProps<T>) {
      const open = pop.isOpen() && !p.disabled;
      const chosen =
        find(p.options, p.value) ??
        (picked?.value === p.value ? picked : undefined);
      const type = (text: string) => {
        query = text;
        p.search?.(text);
        ui.invalidate();
      };
      const show = (text = "") => {
        // A second key can arrive before the panel is painted and takes focus.
        if (pop.pending()) return type(query + text);
        type(text);
        list.reset(p.value ?? undefined);
        pop.show();
      };
      const props: OptionListProps<T> = {
        ...p,
        query,
        unfiltered: !!p.search,
        focusId: inputId,
        empty: query ? `No matches for “${query}”` : p.empty,
        selected: (v) => v === p.value,
        pick: (o) => {
          picked = o;
          pop.hide();
          if (o.value !== p.value) p.change(o.value);
        },
        create:
          p.create &&
          ((text) => {
            pop.hide();
            p.create!(text);
          }),
      };
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: () => show(),
        text: chosen?.label,
        icon: chosen?.icon,
        detail: chosen?.detail,
        clear: chosen && p.clear,
        key: (e) => {
          if (e.key.length !== 1 || e.key === " ") return false;
          show(e.key);
          return true;
        },
      });
      if (!open) return;
      const h = Math.min(LIST_HEIGHT, list.height(props) + 12);
      pop.draw(
        r,
        { w: panelWidth(r), h },
        {
          field: true,
          initialFocus: inputId,
          draw: (box) => {
            drawPickerInput(ui, inputId, r, {
              label: p.label,
              value: query,
              change: type,
              placeholder: chosen?.label ?? p.placeholder ?? "Search",
              key: (e) => list.key(e, props),
              picks: true,
              valueText: list.activeLabel(props),
            });
            list.draw(inset(box, 6), props);
          },
        },
      );
    },
  };
}

export interface AutocompleteProps<T extends string = string>
  extends FieldState, ListState<T> {
  readonly value: string;
  readonly change: (value: string) => void;
  readonly pick?: (option: ChoiceOption<T>) => void;
  readonly search?: (query: string) => void;
  readonly max?: number;
}
/** Free text with suggestions. The text is not limited to them. */
export function createAutocomplete<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const list = createOptionList<T>(ui, id + "-list");
  const inputId = id + "-text";
  let moved = false;
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: AutocompleteProps<T>) {
      const type = (text: string) => {
        moved = false;
        p.change(text);
        p.search?.(text);
        if (text) pop.show();
        else pop.hide();
      };
      const props: OptionListProps<T> = {
        ...p,
        query: p.value,
        unmarked: !moved,
        unfiltered: !!p.search,
        focusId: inputId,
        pick: (o) => {
          pop.hide();
          p.change(o.label);
          p.pick?.(o);
        },
      };
      const wanted = pop.isOpen() && !p.disabled;
      // Free text with no suggestions needs no empty panel.
      const open = wanted && !!(p.loading || p.error || list.count(props) > 0);
      const field = (key?: KeyHandler) =>
        drawPickerInput(ui, inputId, r, {
          ...p,
          change: type,
          key,
          submit: () => pop.hide(),
          picks: open && moved,
          valueText: open && moved ? list.activeLabel(props) : undefined,
        });
      if (!open)
        return field((e) => {
          if (e.key !== "ArrowDown" || !p.options.length) return false;
          list.reset();
          pop.show();
          return true;
        });
      const h = Math.min(240, list.height(props) + 12);
      pop.draw(
        r,
        { w: panelWidth(r), h },
        {
          field: true,
          initialFocus: inputId,
          draw: (box) => {
            field((e) => {
              // Enter keeps the typed text until a suggestion is highlighted.
              if (e.key === "Enter" && !moved) return false;
              if (e.key.startsWith("Arrow") && !moved) {
                moved = true;
                ui.invalidate();
                // The first Down marks the best match instead of passing it.
                if (e.key === "ArrowDown") return true;
              }
              return list.key(e, props);
            });
            list.draw(inset(box, 6), props);
          },
        },
      );
    },
  };
}

/** How many labels fit on one line, keeping room for the "+N" that replaces the rest. */
export function fitChips(
  widths: readonly number[],
  available: number,
  gap = 5,
  more = 36,
) {
  let used = 0;
  for (let i = 0; i < widths.length; i++) {
    const next = used + (i ? gap : 0) + widths[i];
    const last = i === widths.length - 1;
    if (next + (last ? 0 : gap + more) > available) return i;
    used = next;
  }
  return widths.length;
}
export interface MultiSelectProps<T extends string = string>
  extends FieldState, ListState<T> {
  readonly value: readonly T[];
  readonly change: (value: T[]) => void;
  /** Refuse more than this many choices. */
  readonly limit?: number;
  readonly create?: (text: string) => void;
  readonly search?: (query: string) => void;
}
/** Several options from a searchable list, shown as chips in the field. */
export function createMultiSelect<T extends string = string>(
  ui: CanvasUI,
  id: string,
) {
  const pop = createPopover(ui, id);
  const list = createOptionList<T>(ui, id + "-list");
  const inputId = id + "-text";
  let query = "";
  const known = new Map<string, ChoiceOption<T>>();
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: MultiSelectProps<T>) {
      const open = pop.isOpen() && !p.disabled;
      const chosen = p.value.map((v) => {
        const o = find(p.options, v) ?? known.get(v);
        if (o) known.set(v, o);
        return o ?? { value: v, label: v };
      });
      const full = p.limit !== undefined && p.value.length >= p.limit;
      const type = (text: string) => {
        query = text;
        p.search?.(text);
        ui.invalidate();
      };
      const show = (text = "") => {
        // A second key can arrive before the panel is painted and takes focus.
        if (pop.pending()) return type(query + text);
        type(text);
        list.reset();
        pop.show();
      };
      const props: OptionListProps<T> = {
        ...p,
        query,
        unfiltered: !!p.search,
        checks: true,
        focusId: inputId,
        empty: query ? `No matches for “${query}”` : p.empty,
        selected: (v) => p.value.includes(v),
        pick: (o) => {
          if (p.value.includes(o.value))
            p.change(p.value.filter((v) => v !== o.value));
          else if (!full) p.change([...p.value, o.value]);
          ui.invalidate();
        },
        create: p.create,
      };
      const undo = () => {
        if (!p.value.length) return false;
        p.change(p.value.slice(0, -1));
        return true;
      };
      const names = chosen.map((o) => o.label).join(", ");
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: () => show(),
        text: names || undefined,
        valueText: names || undefined,
        clear: chosen.length ? () => p.change([]) : undefined,
        content: chosen.length
          ? (box) => drawFoldedChips(ui, box, chosen, p.disabled)
          : undefined,
        key: (e) => {
          if (e.key === "Backspace" || e.key === "Delete") return undo();
          if (e.key.length !== 1 || e.key === " ") return false;
          show(e.key);
          return true;
        },
      });
      if (!open) return;
      const footer = targetHeight(ui, 30) + 10;
      const h = Math.min(
        LIST_HEIGHT + footer,
        list.height(props) + 12 + footer,
      );
      pop.draw(
        r,
        { w: panelWidth(r), h },
        {
          field: true,
          initialFocus: inputId,
          draw: (box) => {
            drawPickerInput(ui, inputId, r, {
              label: p.label,
              value: query,
              change: type,
              placeholder: "Search",
              key: (e) =>
                e.key === "Backspace" && !query ? undo() : list.key(e, props),
              picks: true,
              valueText: list.activeLabel(props),
            });
            const body = inset(box, 6);
            list.draw({ ...body, h: body.h - footer }, props);
            const bar = {
              x: body.x + 6,
              y: box.y + box.h - footer,
              w: body.w - 12,
              h: footer - 10,
            };
            line(
              ui,
              p.limit === undefined
                ? `${p.value.length} selected`
                : `${p.value.length} of ${p.limit} selected`,
              { ...bar, w: bar.w - 140 },
              {
                size: 13,
                color: full ? colors.warning : colors.textSecondary,
              },
            );
            ui.button(
              id + "-none",
              "Clear",
              { x: bar.x + bar.w - 134, y: bar.y, w: 64, h: bar.h },
              () => {
                p.change([]);
                ui.focus = inputId;
              },
              { variant: "ghost", disabled: !p.value.length },
            );
            ui.button(
              id + "-done",
              "Done",
              { x: bar.x + bar.w - 64, y: bar.y, w: 64, h: bar.h },
              () => pop.hide(),
              { variant: "secondary" },
            );
          },
        },
      );
    },
  };
}
export function drawFoldedChips(
  ui: CanvasUI,
  r: Rect,
  items: readonly { label: string; icon?: ChoiceIcon }[],
  disabled = false,
) {
  const widths = items.map(
    (o) => Math.min(textWidth(ui, o.label, 13) + 14, 150) + (o.icon ? 18 : 0),
  );
  const fit = Math.max(1, fitChips(widths, r.w));
  let x = r.x - 3;
  const h = Math.min(22, r.h - 10);
  const draw = (text: string, w: number, icon?: ChoiceIcon) => {
    const box = { x, y: r.y + (r.h - h) / 2, w, h };
    cell(ui, box, { outline: true, selected: !disabled, disabled, cut: 4 });
    icon?.(
      ui,
      { x: x + 5, y: box.y + (h - 14) / 2, w: 14, h: 14 },
      disabled ? colors.textMuted : colors.primary,
    );
    const left = icon ? 23 : 7;
    line(
      ui,
      text,
      { x: x + left, y: box.y, w: w - left - 5, h },
      { size: 13, color: disabled ? colors.textMuted : colors.text },
    );
    x += w + 5;
  };
  const hidden = items.length - fit;
  const room = r.w + 3 - (hidden ? 41 : 0);
  for (let i = 0; i < fit; i++)
    draw(
      items[i].label,
      Math.min(widths[i], fit === 1 ? room : widths[i]),
      items[i].icon,
    );
  if (hidden) draw(`+${hidden}`, 36);
}

export interface SearchResult<T extends string = string> {
  readonly options: readonly ChoiceOption<T>[];
}
/** Debounced remote search for a combobox or autocomplete. A newer query cancels the
 * previous one, and recent answers are kept. Call `dispose` with the owning screen. */
export function createOptionSearch<T extends string = string>(
  ui: CanvasUI,
  load: (query: string, signal: AbortSignal) => Promise<SearchResult<T>>,
  o: { readonly delay?: number; readonly minimum?: number } = {},
) {
  const answers = new Map<string, readonly ChoiceOption<T>[]>();
  const none: readonly ChoiceOption<T>[] = [];
  let query: string | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    request: AbortController | undefined;
  let state: {
    options: readonly ChoiceOption<T>[];
    loading: boolean;
    error?: string;
  } = { options: none, loading: false };
  const run = async (text: string) => {
    const mine = (request = new AbortController());
    try {
      const { options } = await load(text, mine.signal);
      if (mine.signal.aborted) return;
      answers.set(text, options);
      if (answers.size > 20) answers.delete(answers.keys().next().value!);
      state = { options, loading: false };
    } catch {
      if (mine.signal.aborted) return;
      state = {
        options: none,
        loading: false,
        error: "Search failed. Try again",
      };
    }
    ui.invalidate();
  };
  const search = (text: string, force = false) => {
    const next = text.trim();
    if (next === query && !force) return;
    query = next;
    clearTimeout(timer);
    request?.abort();
    const known = answers.get(next);
    if (known) state = { options: known, loading: false };
    else if (next.length < (o.minimum ?? 0))
      state = { options: none, loading: false };
    else {
      state = { options: none, loading: true };
      timer = setTimeout(() => void run(next), force ? 0 : (o.delay ?? 220));
    }
    ui.invalidate();
  };
  return {
    search: (text: string) => search(text),
    retry: () => search(query ?? "", true),
    get state() {
      return state;
    },
    dispose() {
      clearTimeout(timer);
      request?.abort();
    },
  };
}
