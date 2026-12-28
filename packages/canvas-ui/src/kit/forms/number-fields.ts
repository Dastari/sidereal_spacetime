import type { Rect } from "../../layout";
import type { TextKeyboard } from "../../text-input";
import { palette, type CanvasKey, type CanvasUI } from "../../toolkit";
import {
  boxProps,
  fieldControlHeight,
  draftOf,
  drawField,
  drawTextBox,
  memoryOf,
  setDraft,
  type BoxAction,
  type FieldProps,
} from "./field";
import { drawFormIcon, type FormIcon } from "./icons";
import {
  distanceUnits,
  formatDurationField,
  formatNumber,
  formatQuantity,
  formatTimeField,
  isValue,
  massUnits,
  parseCredits,
  parseDuration,
  parseHeading,
  parseNumber,
  parsePort,
  parsePosition,
  parseQuantity,
  parseTimeField,
  tidy,
  volumeUnits,
  wrapHeading,
  type DurationUnit,
  type Parsed,
  type Unit,
} from "./parse";
import { copyAction } from "./text-fields";

type Row = Pick<Rect, "x" | "y" | "w">;

/** A typed value with its own notation. `change` only ever receives a value
 * that was read successfully and lies in range; anything else stays in the box
 * with a message, and is put right when focus leaves. */
export interface ValueFieldProps<T> extends FieldProps {
  readonly value: T | null;
  readonly change: (value: T | null) => void;
  readonly submit?: () => void;
  readonly placeholder?: string;
  /** Allow an empty field, reported as null. */
  readonly clearable?: boolean;
}
interface ValueRules<T> {
  readonly parse: (text: string) => Parsed<T>;
  readonly format: (value: T) => string;
  /** Message for a readable value that is out of range. */
  readonly check?: (value: T) => string | undefined;
  readonly clamp?: (value: T) => T;
  /** Next value for the arrow keys, stepper and dragging. */
  readonly step?: (value: T | null, direction: number, big: boolean) => T;
  readonly unit?: string;
  readonly prefix?: string;
  readonly icon?: FormIcon;
  readonly lead?: number;
  readonly keyboard?: TextKeyboard;
  readonly align?: "left" | "center" | "right";
  readonly stepper?: boolean;
  /** Show a grip that changes the value when dragged sideways. */
  readonly scrub?: boolean;
  readonly actions?: readonly BoxAction[];
  /** Typed text this box does not own, such as a pasted pair. */
  readonly take?: (text: string) => boolean;
  /** Paint over the finished box. */
  readonly paint?: (box: Rect) => void;
}

/** The box alone, for fields made of several. Returns its message. */
function drawValueBox<T>(
  ui: CanvasUI,
  id: string,
  box: Rect,
  props: ValueFieldProps<T>,
  rules: ValueRules<T>,
) {
  const { value, change } = props;
  const { parse, format, check, clamp = (v: T) => v, step } = rules;
  const locked = !!(props.disabled || props.readOnly || props.pending);
  const accept = (text: string, settle: boolean) => {
    if (!text.trim()) {
      if (props.clearable && value !== null) change(null);
      return;
    }
    const parsed = parse(text);
    if (!isValue(parsed)) return;
    if (!settle && check?.(parsed.value)) return;
    const next = clamp(parsed.value);
    if (next !== value) change(next);
  };
  const draft = draftOf(ui, id);
  if (draft.left !== undefined && !locked) {
    accept(draft.left, true);
    ui.invalidate();
  }
  const read = draft.text?.trim() ? parse(draft.text) : undefined;
  const problem =
    draft.text === undefined
      ? undefined
      : read
        ? isValue(read)
          ? check?.(read.value)
          : read.error
        : props.clearable
          ? undefined
          : "Enter a value";
  const bump = (direction: number, big: boolean) => {
    if (!step || locked) return;
    const from = read && isValue(read) ? read.value : value;
    const next = clamp(step(from, direction, big));
    setDraft(ui, id);
    if (next !== value) change(next);
    ui.invalidate();
  };
  const key = (e: CanvasKey) => {
    if (e.key === "Enter" && draft.text !== undefined) {
      accept(draft.text, true);
      setDraft(ui, id);
      ui.invalidate();
      return false;
    }
    if (!step || locked || e.ctrlKey || e.metaKey) return false;
    const page = e.key === "PageUp" || e.key === "PageDown";
    if (!page && e.key !== "ArrowUp" && e.key !== "ArrowDown") return false;
    bump(e.key.endsWith("Up") ? 1 : -1, page || e.shiftKey);
    return true;
  };
  const stepper: BoxAction[] =
    rules.stepper && step
      ? [-1, 1].map((direction) => ({
          id: `${id}-${direction < 0 ? "less" : "more"}`,
          icon: direction < 0 ? "minus" : "plus",
          label: `${direction < 0 ? "Decrease" : "Increase"} ${props.label}`,
          keepFocus: true,
          // The arrow keys do the same inside the field.
          skipTab: true,
          repeat: true,
          disabled: locked || clamp(step(value, direction, false)) === value,
          run: () => bump(direction, false),
        }))
      : [];
  const grip = rules.scrub && step && !locked ? 20 : 0;
  drawTextBox(ui, id, box, {
    ...boxProps(props),
    tone: problem ? "danger" : boxProps(props).tone,
    description: problem ?? boxProps(props).description,
    value: draft.text ?? (value === null ? "" : format(value)),
    change: (text) => {
      if (rules.take?.(text)) setDraft(ui, id);
      else {
        setDraft(ui, id, text);
        accept(text, false);
      }
      ui.invalidate();
    },
    max: 80,
    submit: props.submit,
    placeholder: props.placeholder,
    keyboard: rules.keyboard ?? "decimal",
    align: rules.align,
    key,
    pad: step ? "choice" : undefined,
    icon: rules.icon,
    lead: (rules.lead ?? 0) + grip,
    prefix: rules.prefix,
    unit: rules.unit,
    actions: [...(rules.actions ?? []), ...stepper],
  });
  rules.paint?.(box);
  if (grip) {
    const rect = { x: box.x + 4, y: box.y, w: grip + 6, h: box.h };
    const scrubId = id + "-scrub";
    const memory = memoryOf(ui);
    drawFormIcon(
      ui,
      rect,
      "scrub",
      ui.hover === scrubId || memory.scrub?.id === id
        ? palette.text
        : palette.blue,
      14,
    );
    ui.hits.push({
      id: scrubId,
      label: `Drag to adjust ${props.label}`,
      rect,
      skipTab: true,
      drag: (dx) => {
        const scrub =
          memory.scrub?.id === id
            ? memory.scrub
            : (memory.scrub = { id, rest: 0 });
        scrub.rest += dx;
        const steps = Math.trunc(scrub.rest / 5);
        if (!steps) return;
        scrub.rest -= steps * 5;
        bump(steps, false);
      },
      drop: () => {
        memory.scrub = undefined;
        ui.invalidate();
      },
    });
  }
  return problem;
}

function drawValueField<T>(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: ValueFieldProps<T>,
  rules: ValueRules<T>,
) {
  // The message line is painted after the box, once the draft has been read.
  const live = { ...props } as {
    -readonly [K in keyof FieldProps]: FieldProps[K];
  };
  return drawField(
    ui,
    id,
    r,
    live as FieldProps,
    fieldControlHeight(ui),
    (box) => {
      const problem = drawValueBox(ui, id, box, props, rules);
      if (problem) live.error = problem;
    },
  );
}

export interface NumberFieldProps extends ValueFieldProps<number> {
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Shift and Page Up or Down. Ten steps by default. */
  readonly bigStep?: number;
  readonly unit?: string;
  readonly prefix?: string;
  readonly decimals?: number;
  readonly stepper?: boolean;
  readonly scrub?: boolean;
}
function limits(
  { min = -Infinity, max = Infinity }: { min?: number; max?: number },
  format: (value: number) => string,
) {
  return {
    check: (v: number) =>
      v < min || v > max
        ? Number.isFinite(min) && Number.isFinite(max)
          ? `Enter ${format(min)} to ${format(max)}`
          : v < min
            ? `Enter ${format(min)} or more`
            : `Enter ${format(max)} or less`
        : undefined,
    clamp: (v: number) => Math.max(min, Math.min(max, v)),
  };
}
const stepping =
  (step: number, big = step * 10, start = 0) =>
  (value: number | null, direction: number, fast: boolean) => {
    if (value === null) return start;
    const size = fast ? big : step;
    // Land on whole steps, so 7 with a step of 5 becomes 10, then 15.
    const at = value / size;
    const whole =
      direction > 0 ? Math.floor(tidy(at, 9)) : Math.ceil(tidy(at, 9));
    return tidy((whole + direction) * size, 9);
  };

/** A number with arrow keys, an optional stepper and an optional drag grip. */
export function drawNumberField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: NumberFieldProps,
) {
  const { step = 1, decimals = 0, min } = props;
  const format = (v: number) => formatNumber(v, decimals);
  return drawValueField(ui, id, r, props, {
    parse: (text) => {
      const n = parseNumber(text);
      return isValue(n) ? { value: tidy(n.value, decimals) } : n;
    },
    format,
    ...limits(props, format),
    step: stepping(step, props.bigStep, Math.max(0, min ?? 0)),
    unit: props.unit,
    prefix: props.prefix,
    keyboard: decimals ? "decimal" : "numeric",
    stepper: props.stepper ?? true,
    scrub: props.scrub,
  });
}
/** Holds a fraction: 0.35 shows as 35 %. */
export function drawPercentField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: Omit<NumberFieldProps, "unit" | "prefix">,
) {
  const { min = 0, max = 1, step = 0.01, decimals = 0 } = props;
  const format = (v: number) => formatNumber(v * 100, decimals);
  return drawValueField(ui, id, r, props, {
    parse: (text) => {
      const n = parseNumber(text.replace("%", ""));
      return isValue(n)
        ? { value: tidy(n.value / 100, decimals + 2) }
        : { error: "Enter a percentage" };
    },
    format,
    ...limits({ min, max }, (v) => format(v) + "%"),
    step: stepping(step, props.bigStep ?? step * 10, min),
    unit: "%",
    stepper: props.stepper ?? true,
    scrub: props.scrub,
  });
}
/** Whole credits. Reads "12.5k" and "3m". */
export function drawCreditsField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: Omit<NumberFieldProps, "unit" | "decimals" | "prefix">,
) {
  const { min = 0, step = 100 } = props;
  return drawValueField(ui, id, r, props, {
    parse: parseCredits,
    format: formatNumber,
    ...limits({ min, max: props.max }, (v) => formatNumber(v) + " cr"),
    step: stepping(step, props.bigStep, min),
    unit: "cr",
    stepper: props.stepper,
    scrub: props.scrub,
  });
}
/** Seconds, typed and shown as "1h 30m". */
export function drawDurationField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: Omit<NumberFieldProps, "unit" | "decimals" | "prefix"> & {
    /** Unit of a bare number. Minutes by default. */
    readonly defaultUnit?: DurationUnit;
  },
) {
  const { min = 0, step = 300 } = props;
  return drawValueField(ui, id, r, props, {
    parse: (text) => parseDuration(text, props.defaultUnit),
    format: formatDurationField,
    ...limits({ min, max: props.max }, formatDurationField),
    step: stepping(step, props.bigStep ?? 3600, min),
    keyboard: "text",
    stepper: props.stepper ?? true,
    scrub: props.scrub,
  });
}
/** An amount with a unit, such as "1.5 t" or "400 km", held in the base unit. */
export function drawQuantityField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: Omit<NumberFieldProps, "decimals" | "prefix"> & {
    readonly units: readonly Unit[];
    readonly defaultUnit?: string;
  },
) {
  const { units, min = 0, step = 1 } = props;
  const format = (v: number) => formatQuantity(v, units);
  return drawValueField(ui, id, r, props, {
    parse: (text) => parseQuantity(text, units, props.defaultUnit),
    format,
    ...limits({ min, max: props.max }, format),
    step: stepping(step, props.bigStep, min),
    keyboard: "text",
    stepper: props.stepper,
    scrub: props.scrub,
  });
}
type QuantityProps = Omit<Parameters<typeof drawQuantityField>[3], "units">;
/** Kilograms. */
export const drawMassField = (
  ui: CanvasUI,
  id: string,
  r: Row,
  props: QuantityProps,
) => drawQuantityField(ui, id, r, { step: 10, ...props, units: massUnits });
/** Cubic metres. */
export const drawVolumeField = (
  ui: CanvasUI,
  id: string,
  r: Row,
  props: QuantityProps,
) =>
  drawQuantityField(ui, id, r, {
    step: 0.5,
    defaultUnit: "m³",
    ...props,
    units: volumeUnits,
  });
/** Metres. */
export const drawDistanceField = (
  ui: CanvasUI,
  id: string,
  r: Row,
  props: QuantityProps,
) =>
  drawQuantityField(ui, id, r, { step: 100, ...props, units: distanceUnits });

/** Minutes after midnight, shown on a 24-hour clock. */
export function drawTimeField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: ValueFieldProps<number> & { readonly step?: number },
) {
  const step = stepping(props.step ?? 5, 60);
  return drawValueField(ui, id, r, props, {
    parse: parseTimeField,
    format: formatTimeField,
    step: (v, d, big) => (((step(v, d, big) % 1440) + 1440) % 1440) as number,
    keyboard: "text",
    stepper: true,
    unit: "UTC",
  });
}
export function drawPortField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: ValueFieldProps<number>,
) {
  return drawValueField(ui, id, r, props, {
    parse: parsePort,
    // Ports are names, not amounts, so they take no grouping marks.
    format: String,
    keyboard: "numeric",
  });
}

/** A small dial. Zero points up and angles grow anticlockwise, as in flight. */
function drawDial(ui: CanvasUI, r: Rect, degrees: number, dim: boolean) {
  const c = ui.ctx,
    radius = Math.min(r.w, r.h) / 2,
    x = r.x + r.w / 2,
    y = r.y + r.h / 2,
    a = (degrees * Math.PI) / 180;
  c.save();
  c.globalAlpha = dim ? 0.45 : 1;
  c.strokeStyle = palette.line;
  c.lineWidth = 1.2;
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.stroke();
  c.strokeStyle = palette.blue;
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x - Math.sin(a) * (radius - 2), y - Math.cos(a) * (radius - 2));
  c.stroke();
  c.restore();
}
const headingRules = {
  parse: parseHeading,
  format: (v: number) => formatNumber(v, 1) + "°",
  step: (value: number | null, direction: number, big: boolean) =>
    wrapHeading(stepping(1, 15)(value, direction, big)),
  lead: 24,
} satisfies ValueRules<number>;
/** Degrees from 0 up to 360. Larger or negative angles wrap round. */
export function drawHeadingField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: ValueFieldProps<number> & {
    readonly stepper?: boolean;
    readonly scrub?: boolean;
  },
) {
  const { stepper = true, scrub } = props;
  return drawValueField(ui, id, r, props, {
    ...headingRules,
    stepper,
    scrub,
    paint: (box) =>
      drawDial(
        ui,
        {
          x: box.x + 10 + (scrub && !props.disabled ? 20 : 0),
          y: box.y + (box.h - 18) / 2,
          w: 18,
          h: 18,
        },
        props.value ?? 0,
        !!props.disabled || props.value === null,
      ),
  });
}

export interface Position {
  readonly x: number;
  readonly y: number;
  /** Degrees. Left out when the field has no heading box. */
  readonly heading?: number;
}
/** World X and Y in metres, with an optional heading. Pasting a pair such as
 * "X 1,240 Y -88" into any box fills both. */
export function drawCoordinatesField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: FieldProps & {
    readonly value: Position;
    readonly change: (value: Position) => void;
    readonly submit?: () => void;
    readonly heading?: boolean;
    readonly step?: number;
    /** Largest distance from the origin, in metres. */
    readonly extent?: number;
    readonly copy?: boolean;
  },
) {
  const { value, change, extent = 1e12 } = props;
  const height = fieldControlHeight(ui);
  const narrow = r.w < (props.heading ? 430 : 250);
  const live = { ...props } as {
    -readonly [K in keyof FieldProps]: FieldProps[K];
  };
  const text = `X ${formatNumber(value.x, 3)} Y ${formatNumber(value.y, 3)}`;
  return drawField(ui, id, r, live as FieldProps, height, (box) => {
    const gap = 6;
    const third = props.heading ? Math.max(118, box.w * 0.27) : 0;
    const copy = props.copy ? 34 : 0;
    const w = narrow
      ? (box.w - gap) / 2
      : (box.w - third - copy - gap * (1 + +!!third + +!!copy)) / 2;
    const metres = (axis: "x" | "y", x: number) => {
      const format = (v: number) => formatNumber(v, 3);
      const problem = drawValueBox(
        ui,
        axis === "x" ? id : `${id}-y`,
        { ...box, x, w, h: height },
        {
          ...props,
          label: `${props.label}, ${axis.toUpperCase()}`,
          value: value[axis],
          change: (v) => change({ ...value, [axis]: v ?? 0 }),
        },
        {
          parse: (t) => parseQuantity(t, distanceUnits),
          format,
          ...limits({ min: -extent, max: extent }, format),
          step: stepping(props.step ?? 10),
          prefix: axis.toUpperCase(),
          unit: w > 120 ? "m" : undefined,
          keyboard: "text",
          take: (t) => {
            const pair = parsePosition(t);
            // "1,240" is one number; a pair needs a second one.
            if (!isValue(pair) || isValue(parseQuantity(t, distanceUnits)))
              return false;
            change({ ...value, ...pair.value });
            return true;
          },
        },
      );
      if (problem) live.error = problem;
    };
    metres("x", box.x);
    metres("y", box.x + w + gap);
    const second = narrow && (props.heading || copy) ? height + gap : 0;
    if (props.heading) {
      const b = {
        x: narrow ? box.x : box.x + (w + gap) * 2,
        y: box.y + second,
        w: narrow ? box.w - (copy ? copy + gap : 0) : third,
        h: height,
      };
      const problem = drawValueBox(
        ui,
        `${id}-heading`,
        b,
        {
          ...props,
          label: `${props.label}, heading`,
          value: value.heading ?? 0,
          change: (v) => change({ ...value, heading: v ?? 0 }),
        },
        headingRules,
      );
      if (problem) live.error = problem;
      drawDial(
        ui,
        { x: b.x + 9, y: b.y + (height - 18) / 2, w: 18, h: 18 },
        value.heading ?? 0,
        !!props.disabled,
      );
    }
    if (copy) {
      const action = copyAction(ui, id, text, "Copy position");
      const b = {
        x: box.x + box.w - copy,
        y: box.y + second,
        w: copy,
        h: height,
      };
      ui.button(action.id, "", b, action.run, {
        variant: "ghost",
        selected: action.selected,
        description: action.label,
      });
      ui.onButton(() =>
        drawFormIcon(
          ui,
          b,
          action.icon,
          action.icon === "check" ? palette.green : palette.blue,
        ),
      );
    }
    return height + second;
  });
}
