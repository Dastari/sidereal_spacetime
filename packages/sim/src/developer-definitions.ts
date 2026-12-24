/** What developer mode shows of the definitions (#876): the answers of the server and what differs. */
import {
  DEFINITION_KIND_SPECS,
  type DefinitionCapability,
  type DefinitionKind,
  type FieldSpec,
} from "./content-definitions";

export interface DefinitionKindRow {
  readonly kind: DefinitionKind;
  /** What the account may do with this kind. */
  readonly may: readonly DefinitionCapability[];
  readonly count: number;
  readonly drafts: number;
}
export interface DefinitionRow {
  readonly id: string;
  /** Bumped by every save and publication; a change names the one it was based on. */
  readonly revision: string;
  readonly latest: number;
  /** The published one that new things follow; 0: there is none. */
  readonly current: number;
  /** The current one, or the last one if all are retired. Undefined: only a draft exists. */
  readonly published?: string;
  readonly draft?: string;
  readonly draftSha256?: string;
  /** The published revision that the draft was made from. */
  readonly draftFrom?: number;
}
export interface DefinitionPast {
  readonly revision: number;
  readonly retired: boolean;
  readonly by: string;
  readonly micros: string;
  readonly payload: string;
}
export interface DefinitionDetail {
  readonly past: readonly DefinitionPast[];
  /** How many exist in the world, by the revision they follow. Only items and weapons are counted. */
  readonly uses?: Readonly<Record<string, number>>;
}

type Payload = Readonly<Record<string, unknown>>;
const isRecord = (v: unknown): v is Payload =>
  !!v && typeof v === "object" && !Array.isArray(v);
export interface DefinitionDifference {
  readonly path: string;
  /** Group and field, as the form names them. */
  readonly label: string;
  readonly before?: string;
  readonly after?: string;
  /** Set when both are numbers. */
  readonly change?: number;
  readonly unit?: string;
}
/** A value as a person reads it. */
export function definitionWords(spec: FieldSpec | undefined, v: unknown) {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") {
    const unit = spec?.type === "number" && spec.unit ? ` ${spec.unit}` : "";
    return `${Number(v.toPrecision(8))}${unit}`;
  }
  if (typeof v === "string") return v || "Empty";
  if (Array.isArray(v) && v.every((x) => typeof x !== "object"))
    return v.join(", ") || "None";
  return JSON.stringify(v);
}
/** Every field that differs, with the names of the form. */
export function definitionDifferences(
  kind: DefinitionKind,
  before: Payload | undefined,
  after: Payload,
): DefinitionDifference[] {
  const out: DefinitionDifference[] = [];
  const walk = (
    specs: readonly FieldSpec[],
    a: Payload,
    b: Payload,
    path: string,
    group: string,
  ) => {
    const known = new Map(specs.map((s) => [s.key, s])),
      keys = new Set([...known.keys(), ...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) {
      const spec = known.get(key),
        [was, is] = [a[key], b[key]],
        at = path ? `${path}.${key}` : key,
        label = [group, spec?.label ?? key].filter(Boolean).join(": ");
      if (JSON.stringify(was) === JSON.stringify(is)) continue;
      if (spec?.type === "object" && (isRecord(was) || isRecord(is)))
        walk(
          spec.fields,
          isRecord(was) ? was : {},
          isRecord(is) ? is : {},
          at,
          label,
        );
      else
        out.push({
          ...{ path: at, label },
          before: definitionWords(spec, was),
          after: definitionWords(spec, is),
          ...(typeof was === "number" && typeof is === "number"
            ? {
                change: Number((is - was).toPrecision(8)),
                unit: spec?.type === "number" ? spec.unit : undefined,
              }
            : {}),
        });
    }
  };
  walk(DEFINITION_KIND_SPECS[kind].fields, before ?? {}, after, "", "");
  return out;
}
