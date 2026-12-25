/** The form of a definition (#876), made from the same field list that the server checks with. */
import type { PropertyField, PropertyGroup } from "@sidereal/canvas-ui/kit";
import type {
  DefinitionIssue,
  FieldSpec,
} from "@sidereal/sim/content-definitions";

export type Payload = Readonly<Record<string, unknown>>;
type Path = readonly (string | number)[];
const isRecord = (v: unknown): v is Payload =>
  !!v && typeof v === "object" && !Array.isArray(v);
const at = (value: unknown, path: Path): unknown =>
  path.reduce<unknown>(
    (v, key) =>
      Array.isArray(v) ? v[key as number] : isRecord(v) ? v[key] : undefined,
    value,
  );
/** A copy with one value changed. `undefined` takes the key away. */
export function withValue(root: Payload, path: Path, next: unknown): Payload {
  const put = (v: unknown, [key, ...rest]: Path): unknown => {
    if (key === undefined) return next;
    if (typeof key === "number") {
      const list = Array.isArray(v) ? [...v] : [];
      list[key] = put(list[key], rest);
      return list;
    }
    const { [key]: was, ...others } = isRecord(v) ? v : {},
      now = put(was, rest);
    return now === undefined ? others : { ...others, [key]: now };
  };
  return put(root, path) as Payload;
}
/** `two_handed` as "Two handed". */
const readable = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1).replace(/[-_]/g, " ");
/** As the server names a place in its messages. */
const named = (path: Path) =>
  path
    .map((key, i) =>
      typeof key === "number" ? `[${key}]` : i ? "." + key : key,
    )
    .join("");
/** What a field starts with when somebody switches it on. */
export function startingValue(spec: FieldSpec): unknown {
  switch (spec.type) {
    case "string":
      return spec.options?.[0] ?? "";
    case "number":
      return spec.exclusiveMin ? Math.min(spec.max, spec.min + 1) : spec.min;
    case "boolean":
      return false;
    case "json":
      return {};
    case "list":
      return Array.from({ length: spec.minItems }, () =>
        startingValue(spec.of),
      );
    case "object":
      return Object.fromEntries(
        spec.fields
          .filter((f) => f.required || f.nullable)
          .map((f) => [f.key, f.nullable ? null : startingValue(f)]),
      );
  }
}
const AXES = ["X", "Y", "Z", "W"];
const NONE = "";

export function definitionGroups(p: {
  readonly fields: readonly FieldSpec[];
  readonly value: Payload;
  /** What the published one says, to mark and put back what differs. */
  readonly base?: Payload;
  readonly issues: readonly DefinitionIssue[];
  /** Undefined: it can only be read. */
  readonly change?: (next: Payload, label: string) => void;
  readonly title: string;
}): PropertyGroup[] {
  const groups: { id: string; title: string; fields: PropertyField[] }[] = [];
  const same = (path: Path) =>
    JSON.stringify(at(p.value, path)) === JSON.stringify(at(p.base, path));
  const set = (path: Path, next: unknown, label: string) =>
    p.change?.(withValue(p.value, path, next), label);
  const common = (spec: FieldSpec, path: Path, label: string) => ({
    id: named(path),
    label,
    description: spec.help,
    disabled: !p.change,
    invalid: p.issues.find((i) => i.path === named(path))?.message,
    onReset:
      p.change && p.base && !same(path)
        ? () => set(path, at(p.base, path), label)
        : undefined,
  });
  const simple = (
    spec: FieldSpec,
    path: Path,
    label: string,
    needed = !!spec.required && !spec.nullable,
  ): PropertyField => {
    const v = at(p.value, path),
      none = spec.nullable ? null : undefined,
      base = common(spec, path, label),
      put = (next: unknown) => set(path, next, label);
    switch (spec.type) {
      case "boolean":
        return {
          ...base,
          kind: "toggle",
          value: v === true,
          // What was never said stays unsaid.
          onChange: (next) =>
            put(next || needed || at(p.base, path) !== undefined ? next : none),
        };
      case "number":
        return needed
          ? {
              ...base,
              kind: "number",
              unit: spec.unit,
              ...{ min: spec.min, max: spec.max },
              step: spec.integer ? 1 : undefined,
              value: typeof v === "number" ? v : NaN,
              onChange: put,
            }
          : {
              ...base,
              kind: "text",
              max: 14,
              label: spec.unit ? `${label} (${spec.unit})` : label,
              value: typeof v === "number" ? String(v) : "",
              onChange: (typed) => {
                const n = Number(typed.replace(",", "."));
                put(
                  !typed.trim() ? none : Number.isFinite(n) ? n : typed.trim(),
                );
              },
            };
      case "string":
        return spec.options
          ? {
              ...base,
              kind: "choice",
              value: typeof v === "string" ? v : NONE,
              options: [
                ...(needed ? [] : [{ value: NONE, label: "None" }]),
                ...spec.options.map((value) => ({
                  value,
                  label: spec.optionNames?.[value] ?? readable(value),
                })),
              ],
              onChange: (next) => put(next === NONE && !needed ? none : next),
            }
          : {
              ...base,
              kind: "text",
              max: spec.maxLength,
              value: typeof v === "string" ? v : "",
              onChange: (next) => put(next || needed ? next : none),
            };
      default:
        // Anything without a shape of its own is edited as it is stored.
        return {
          ...base,
          kind: "text",
          max: 4000,
          value: v === undefined || v === null ? "" : JSON.stringify(v),
          onChange: (typed) => {
            try {
              put(typed ? JSON.parse(typed) : none);
            } catch {
              put(typed);
            }
          },
        };
    }
  };
  const walk = (
    fields: readonly FieldSpec[],
    path: Path,
    title: string,
    first?: PropertyField,
  ) => {
    const group = {
      id: named(path) || "values",
      title,
      fields: first ? [first] : ([] as PropertyField[]),
    };
    groups.push(group);
    for (const spec of fields)
      one(spec, [...path, spec.key], spec.label, group);
    if (!group.fields.length) groups.splice(groups.indexOf(group), 1);
  };
  const one = (
    spec: FieldSpec,
    path: Path,
    label: string,
    group: { title: string; fields: PropertyField[] },
  ) => {
    const v = at(p.value, path),
      within = path.length > 1 ? `${group.title}: ${label}` : label;
    if (spec.type === "object") {
      const optional = !spec.required || spec.nullable,
        there = isRecord(v);
      return walk(
        there ? spec.fields : [],
        path,
        within,
        optional
          ? {
              ...common(spec, path, "Has one"),
              kind: "toggle",
              value: there,
              onChange: (next) =>
                set(
                  path,
                  next ? startingValue(spec) : spec.nullable ? null : undefined,
                  label,
                ),
            }
          : undefined,
      );
    }
    if (spec.type !== "list") {
      group.fields.push(simple(spec, path, label));
      return;
    }
    const list = Array.isArray(v) ? (v as unknown[]) : [],
      fixed = spec.minItems === spec.maxItems;
    if (spec.of.type === "number" && fixed && spec.maxItems <= 4) {
      for (let i = 0; i < spec.maxItems; i++)
        group.fields.push(
          simple(spec.of, [...path, i], `${label} ${AXES[i]}`, true),
        );
      return;
    }
    const count: PropertyField | undefined = fixed
      ? undefined
      : {
          ...common(spec, path, "How many"),
          kind: "number",
          ...{ min: spec.minItems, max: spec.maxItems },
          ...{ step: 1, value: list.length },
          onChange: (n) =>
            set(
              path,
              Array.from({ length: Math.round(n) }, (_, i) =>
                i < list.length ? list[i] : startingValue(spec.of),
              ),
              label,
            ),
        };
    const own = {
      id: named(path),
      title: within,
      fields: count ? [count] : ([] as PropertyField[]),
    };
    groups.push(own);
    list.forEach((_, i) =>
      spec.of.type === "object"
        ? walk(spec.of.fields, [...path, i], `${within} ${i + 1}`)
        : one(
            spec.of,
            [...path, i],
            `${spec.of.label || "Number"} ${i + 1}`,
            own,
          ),
    );
  };
  walk(p.fields, [], p.title);
  return groups;
}
