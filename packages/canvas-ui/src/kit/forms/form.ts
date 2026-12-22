import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, visualStateEqual, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import { chamfer, fieldControlHeight, drawPending, focusField } from "./field";
import { drawFormIcon } from "./icons";

type Row = Pick<Rect, "x" | "y" | "w">;
type Name<V> = Extract<keyof V, string>;
export type FormErrors<V> = { readonly [K in Name<V>]?: string };
/** Why a submit was refused. Name the fields when the reason belongs to them. */
export interface FormFailure<V> {
  readonly message?: string;
  readonly errors?: FormErrors<V>;
}
export interface FormOptions<V extends object> {
  readonly initial: V;
  /** Field names as people read them, used in the error summary. */
  readonly labels: { readonly [K in Name<V>]: string };
  /** Immediate checks. Return a message for each field that is wrong. */
  readonly validate?: (values: V) => FormErrors<V>;
  /** Slow checks, such as asking the server whether a name is free. Run when
   * focus leaves a changed field and again before submitting. */
  readonly check?: {
    readonly [K in Name<V>]?: (
      value: V[K],
      signal: AbortSignal,
    ) => Promise<string | undefined>;
  };
  /** Return nothing when accepted, or say why not. */
  readonly submit: (
    values: V,
  ) => void | string | FormFailure<V> | Promise<void | string | FormFailure<V>>;
  /** Shown after an accepted submit. */
  readonly saved?: string;
  /** Scroll a field into view before it takes focus. */
  readonly reveal?: (fieldId: string) => void;
}
export type FormStatus =
  "idle" | "checking" | "submitting" | "saved" | "failed";
/** Spread into a field: `drawTextField(ui, form.id("name"), r, { label, ...form.field("name") })`. */
export interface FieldBinding<T> {
  readonly value: T;
  readonly change: (value: T) => void;
  readonly submit: () => void;
  readonly error?: string;
  readonly aside?: string;
  readonly disabled?: boolean;
}

/** Values, errors and submission for one form. Errors stay quiet until focus
 * leaves a field or the form is submitted, then follow each change. */
export function createForm<V extends object>(
  ui: CanvasUI,
  id: string,
  options: FormOptions<V>,
) {
  type N = Name<V>;
  type Check = {
    value: unknown;
    error?: string;
    running?: AbortController;
    /** The question got no answer. */
    lost?: boolean;
    done: Promise<void>;
  };
  const names = Object.keys(options.labels) as N[];
  let base = { ...options.initial },
    values = { ...base },
    status: FormStatus = "idle",
    message: string | undefined,
    submitted = false,
    /** Field order as painted, so focus goes to the topmost error. */
    order: N[] = [],
    frame = -1;
  let active: N | undefined;
  const touched = new Set<N>();
  const refused = new Map<N, { value: unknown; error: string }>();
  const checks = new Map<N, Check>();
  const same = (a: unknown, b: unknown) =>
    Object.is(a, b) || visualStateEqual(a, b);

  let checkedFor: V | undefined,
    found: FormErrors<V> = {};
  const rules = () => {
    if (checkedFor !== values) {
      checkedFor = values;
      found = options.validate?.(values) ?? {};
    }
    return found;
  };
  /** Every current problem, whether or not it is shown yet. */
  const problem = (name: N) => {
    const now = refused.get(name);
    if (now && same(now.value, values[name])) return now.error;
    const check = checks.get(name);
    return (
      rules()[name] ??
      (check && same(check.value, values[name]) ? check.error : undefined)
    );
  };
  const shown = (name: N) =>
    submitted || touched.has(name) || refused.has(name)
      ? problem(name)
      : undefined;
  const fieldId = (name: N) => `${id}-${name}`;
  const owns = (name: N) =>
    [ui.focus, ui.textTarget()].some(
      (at) => at === fieldId(name) || at.startsWith(fieldId(name) + "-"),
    );

  const runCheck = (name: N) => {
    const ask = options.check?.[name];
    const value = values[name];
    if (!ask || rules()[name]) return;
    const known = checks.get(name);
    if (known && same(known.value, value) && !known.lost)
      return known.running && known.done;
    // The starting value was accepted before, so it needs no question.
    if (same(value, base[name])) return;
    known?.running?.abort();
    const running = new AbortController();
    const entry: Check = { value, running, done: Promise.resolve() };
    entry.done = ask(value, running.signal)
      .then(
        (error) => {
          entry.error = error;
        },
        () => {
          // Unknown is not wrong. The next submit asks again.
          entry.lost = true;
        },
      )
      .finally(() => {
        entry.running = undefined;
        ui.invalidate();
      });
    checks.set(name, entry);
    ui.invalidate();
    return entry.done;
  };
  const set = <K extends N>(name: K, value: V[K]) => {
    if (status === "submitting" || same(value, values[name])) return;
    values = { ...values, [name]: value };
    const check = checks.get(name);
    if (check && !same(check.value, value)) check.running?.abort();
    if (status !== "checking") {
      status = "idle";
      message = undefined;
    }
    ui.invalidate();
  };
  const focus = (name: N) => {
    options.reveal?.(fieldId(name));
    focusField(ui, fieldId(name));
  };
  const invalid = () =>
    [...new Set([...order, ...names])].filter((name) => problem(name));
  const fail = (reason?: string) => {
    status = "failed";
    const [first] = invalid();
    message = reason;
    if (first) focus(first);
    ui.invalidate();
  };
  const reset = () => {
    for (const check of checks.values()) check.running?.abort();
    checks.clear();
    refused.clear();
    touched.clear();
    values = { ...base };
    submitted = false;
    status = "idle";
    message = undefined;
    ui.invalidate();
  };
  const dirtyNames = () => names.filter((n) => !same(values[n], base[n]));
  const submit = async () => {
    if (status === "submitting" || status === "checking") return;
    submitted = true;
    refused.clear();
    message = undefined;
    ui.invalidate();
    if (invalid().length) return fail();
    // Text may change while the answers are on their way, so ask until every
    // current value has one.
    for (;;) {
      const waiting = names.map(runCheck).filter(Boolean);
      if (!waiting.length) break;
      status = "checking";
      await Promise.all(waiting);
      status = "idle";
      if (invalid().length) return fail();
      if (
        names.some((name) => {
          const check = checks.get(name);
          return check?.lost && same(check.value, values[name]);
        })
      )
        return fail("Could not check that. Try again.");
    }
    const sending = values;
    let result: void | string | FormFailure<V>;
    status = "submitting";
    try {
      result = await options.submit(sending);
    } catch {
      result = "That did not go through. Try again.";
    }
    ui.invalidate();
    const failure = typeof result === "string" ? { message: result } : result;
    if (
      failure &&
      (failure.message || Object.keys(failure.errors ?? {}).length)
    ) {
      for (const name of names) {
        const error = failure.errors?.[name];
        if (error) refused.set(name, { value: sending[name], error });
      }
      return fail(failure.message);
    }
    base = { ...sending };
    values = { ...sending };
    touched.clear();
    submitted = false;
    status = "saved";
    message = options.saved;
  };

  return {
    id: fieldId,
    values: () => values,
    set,
    focus,
    submit: () => void submit(),
    reset,
    status: () => status,
    /** Names changed since the last accepted submit. */
    dirty: dirtyNames,
    errors: () => invalid().map((name) => ({ name, error: problem(name)! })),
    /** New values from the server. Fields being changed here keep their text. */
    sync(next: V) {
      const mine = new Set(dirtyNames());
      const merged = { ...next };
      for (const name of mine) merged[name] = values[name];
      if (same(next, base) && same(merged, values)) return;
      base = { ...next };
      values = merged;
    },
    /** Live props for one field. Call it while painting. */
    field<K extends N>(name: K): FieldBinding<V[K]> {
      const now = ui.paintMetrics().repaints;
      if (now !== frame) {
        frame = now;
        order = [];
      }
      order.push(name);
      if (owns(name)) active = name;
      else if (active === name) {
        active = undefined;
        touched.add(name);
        // The field may still hand over its last value in this paint.
        queueMicrotask(() => runCheck(name));
      }
      const check = checks.get(name);
      return {
        value: values[name],
        change: (value) => set(name, value),
        submit: () => void submit(),
        error: shown(name),
        aside:
          check?.running && same(check.value, values[name])
            ? "Checking"
            : undefined,
        disabled: status === "submitting" || undefined,
      };
    },
    /** Problems as a list that leads to each field. Takes no room until a
     * submit has failed. Returns the height used. */
    drawSummary(r: Row) {
      if (status !== "failed" && !(submitted && invalid().length)) return 0;
      const list = invalid();
      if (!list.length && !message) return 0;
      return drawErrorSummary(ui, `${id}-summary`, r, {
        title:
          message ??
          (list.length === 1
            ? "1 field needs a change"
            : `${list.length} fields need a change`),
        items: list.map((name) => ({
          label: options.labels[name],
          message: problem(name)!,
          go: () => focus(name),
        })),
      });
    },
    /** Submit, reset and a line that says what is going on. */
    drawActions(
      r: Row,
      props: {
        readonly submit: string;
        readonly reset?: string;
        readonly disabled?: boolean;
        /** Keep submit available with nothing changed, for a one-off order. */
        readonly always?: boolean;
        readonly note?: string;
      },
    ) {
      const changed = dirtyNames().length;
      const busy = status === "submitting" || status === "checking";
      return drawFormActions(ui, id, r, {
        submit: {
          label: props.submit,
          run: () => void submit(),
          disabled: props.disabled || (!changed && !props.always),
          pending: busy,
        },
        reset: props.reset
          ? { label: props.reset, run: reset, disabled: !changed || busy }
          : undefined,
        tone:
          status === "saved"
            ? "success"
            : status === "failed"
              ? "danger"
              : undefined,
        pending: busy,
        note:
          status === "checking"
            ? "Checking"
            : status === "submitting"
              ? "Sending"
              : status === "saved"
                ? message
                : status === "failed"
                  ? "Not sent"
                  : (props.note ??
                    (props.always || !changed
                      ? undefined
                      : changed === 1
                        ? "1 change"
                        : `${changed} changes`)),
      });
    },
  };
}

/** Problems with a way to each one. */
export function drawErrorSummary(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: {
    readonly title: string;
    readonly items: readonly {
      readonly label: string;
      readonly message: string;
      readonly go: () => void;
    }[];
  },
) {
  const { title, items } = props;
  const row = ui.pointerType === "touch" ? 44 : 26;
  const lines = ui.wrap(title, r.w - 52, 15);
  const head = 18 + lines.length * 19;
  const h = head + items.length * row + (items.length ? 8 : 0);
  const c = ui.ctx;
  chamfer(c, { ...r, h }, uiTheme.frame.cornerCut);
  c.fillStyle = uiTheme.colors.input;
  c.fill();
  c.strokeStyle = palette.red;
  c.lineWidth = 1;
  c.stroke();
  c.fillStyle = palette.red;
  c.fillRect(r.x + 2, r.y + 9, 3, h - 18);
  drawFormIcon(
    ui,
    { x: r.x + 13, y: r.y + 9, w: 18, h: 19 },
    "alert",
    palette.red,
  );
  lines.forEach((line, i) =>
    ui.text(
      line.trimEnd(),
      r.x + 40,
      r.y + 11 + i * 19,
      15,
      palette.text,
      r.w - 52,
    ),
  );
  items.forEach((item, i) => {
    const at = { x: r.x + 34, y: r.y + head + i * row, w: r.w - 44, h: row };
    const key = `${id}-${i}`;
    const lit = ui.hover === key || ui.focus === key;
    if (lit) {
      c.fillStyle = uiTheme.colors.raised;
      c.fillRect(at.x, at.y + 1, at.w, at.h - 2);
    }
    if (ui.focus === key) {
      c.fillStyle = palette.blue;
      c.fillRect(at.x, at.y + 5, 2.5, at.h - 10);
    }
    const y = at.y + (row - 14) / 2;
    const name = Math.min(
      at.w * 0.45,
      ui.measureWidth(canvasFont(14), item.label) + 2,
    );
    ui.text(item.label, at.x + 7, y, 14, palette.blue, name);
    ui.text(
      item.message,
      at.x + 19 + name,
      y,
      14,
      palette.muted,
      at.w - name - 26,
    );
    ui.hits.push({
      id: key,
      label: `${item.label}: ${item.message}. Go to the field`,
      rect: at,
      action: item.go,
    });
  });
  return h;
}

export interface FormAction {
  readonly label: string;
  readonly run: () => void;
  readonly disabled?: boolean;
  readonly pending?: boolean;
}
/** The button row at the end of a form. Stacks when there is no room. */
export function drawFormActions(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: {
    readonly submit: FormAction;
    readonly reset?: FormAction;
    readonly note?: string;
    readonly tone?: "success" | "danger";
    readonly pending?: boolean;
  },
) {
  const { submit, reset, note, tone } = props;
  const h = Math.max(38, fieldControlHeight(ui));
  const width = (label: string) =>
    Math.max(104, ui.measureWidth(canvasFont(16), label) + 40);
  const wide = width(submit.label),
    side = reset ? width(reset.label) + 8 : 0;
  const stacked = r.w < wide + side + (note ? 110 : 0);
  const top = note && stacked ? 24 : 0;
  const y = r.y + top;
  if (note) {
    let x = r.x;
    const line = stacked ? r.y : r.y + (h - 14) / 2;
    if (props.pending) {
      drawPending(ui, { x, y: line - 1, w: 16, h: 16 });
      x += 24;
    } else if (tone) {
      const color = tone === "success" ? palette.green : palette.red;
      drawFormIcon(
        ui,
        { x, y: line - 1, w: 16, h: 16 },
        tone === "success" ? "check" : "alert",
        color,
        14,
      );
      x += 22;
    }
    ui.text(
      note,
      x,
      line,
      14,
      tone === "success"
        ? palette.green
        : tone === "danger"
          ? palette.red
          : uiTheme.colors.textMuted,
      r.x + r.w - x - (stacked ? 0 : wide + side + 10),
    );
  }
  const full = stacked && r.w < 340;
  const w = full ? (reset ? (r.w - 8) * 0.6 : r.w) : wide;
  const left = full ? r.w - w - 8 : side - 8;
  if (reset)
    ui.button(
      `${id}-reset`,
      reset.label,
      { x: r.x + r.w - w - 8 - left, y, w: left, h },
      reset.run,
      { variant: "ghost", disabled: reset.disabled },
    );
  ui.button(
    `${id}-submit`,
    submit.label,
    { x: r.x + r.w - w, y, w, h },
    submit.run,
    {
      variant: "primary",
      disabled: submit.disabled,
      pending: submit.pending,
    },
  );
  return top + h;
}

/** A titled part of a form. `draw` returns the height of its content. */
export function drawFormSection(
  ui: CanvasUI,
  r: Row,
  props: {
    readonly title: string;
    readonly description?: string;
    /** Short state at the end of the title line. */
    readonly aside?: string;
  },
  draw: (content: Row) => number,
) {
  const { title, description, aside } = props;
  const c = ui.ctx;
  const tail = aside ? ui.measureWidth(canvasFont(13), aside) + 12 : 0;
  // Spaced capitals mark a section throughout the game's panels.
  const spacing = "letterSpacing" in c;
  c.save();
  if (spacing) c.letterSpacing = "1.2px";
  ui.text(
    title.toUpperCase(),
    r.x,
    r.y,
    15,
    palette.blue,
    r.w - tail - title.length * 1.2,
  );
  c.restore();
  if (aside)
    ui.text(
      aside,
      r.x + r.w - tail + 10,
      r.y + 1,
      13,
      uiTheme.colors.textMuted,
    );
  c.save();
  c.globalAlpha = 0.6;
  c.fillStyle = palette.line;
  c.fillRect(r.x, r.y + 23, r.w, 1);
  c.restore();
  let y = r.y + 34;
  if (description) {
    for (const line of ui.wrap(description, r.w, 14, "body")) {
      ui.text(line.trimEnd(), r.x, y, 14, palette.muted, r.w, false, "body");
      y += 19;
    }
    y += 6;
  }
  return y - r.y + draw({ ...r, y });
}

/** Fields side by side in equal columns while each keeps `minimum` pixels.
 * An item given as `[draw, span]` takes several columns. */
export function layoutFields(
  r: Row,
  items: readonly (
    ((r: Row) => number) | readonly [(r: Row) => number, number]
  )[],
  minimum = 220,
  gap = 16,
  rowGap = 6,
) {
  const columns = Math.max(1, Math.floor((r.w + gap) / (minimum + gap)));
  const width = (r.w - gap * (columns - 1)) / columns;
  let column = 0,
    y = r.y,
    tall = 0;
  for (const item of items) {
    const [draw, wanted] = typeof item === "function" ? [item, 1] : item;
    const span = Math.min(columns, wanted);
    if (column + span > columns) {
      y += tall + rowGap;
      column = tall = 0;
    }
    const w = width * span + gap * (span - 1);
    tall = Math.max(tall, draw({ x: r.x + column * (width + gap), y, w }));
    column += span;
  }
  return y + tall - r.y;
}
