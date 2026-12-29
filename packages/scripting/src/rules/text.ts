/**
 * Text for players, with links (#879). `{kind:id}` or `{kind:id|label}` is a link, `{player}` and
 * `{speaker}` are names, `{shelves}` is what the counter of the speaker is out of. There is no other markup, so text can carry no code and no address.
 */
export const LINK_KINDS = [
  "skill",
  "item",
  "quest",
  "place",
  "person",
  "faction",
  "money",
] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export const TEXT_NAMES = ["player", "speaker"] as const;
export type TextName = (typeof TEXT_NAMES)[number];
/** The server puts whole sentences in its place (#1438). */
export const SHELVES = "shelves";

export type TextPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "name"; readonly name: TextName | typeof SHELVES }
  | {
      readonly type: "link";
      readonly kind: LinkKind;
      readonly id: string;
      readonly label?: string;
      /** Only for money. */
      readonly amount?: number;
    };
const ID = /^[a-z0-9][a-z0-9._:/-]{0,95}$/;

/** Splits a text into its parts. Throws, in words for the author, if a brace holds anything else. */
export function parseText(source: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  const plain = (text: string) => {
    if (text.includes("}"))
      throw new Error("A } without its {. Braces are only for links");
    if (text) parts.push({ type: "text", text });
  };
  for (let open; (open = source.indexOf("{", at)) >= 0;) {
    plain(source.slice(at, open));
    const close = source.indexOf("}", open);
    if (close < 0) throw new Error("A link is not closed with }");
    parts.push(parseLink(source.slice(open + 1, close)));
    at = close + 1;
  }
  plain(source.slice(at));
  return parts;
}
/** The text with its names filled in. A name brings no links of its own. */
export const fillNames = (
  source: string,
  names: Readonly<Record<TextName, string>>,
) =>
  source.replace(/\{(player|speaker)\}/g, (_, name: TextName) =>
    names[name].replace(/[{}]/g, ""),
  );
function parseLink(inside: string): TextPart {
  const name = [...TEXT_NAMES, SHELVES].find((n) => n === inside) as
    TextName | typeof SHELVES | undefined;
  if (name) return { type: "name", name };
  const bar = inside.indexOf("|"),
    label = bar < 0 ? undefined : inside.slice(bar + 1).trim(),
    target = bar < 0 ? inside : inside.slice(0, bar),
    colon = target.indexOf(":"),
    kind = LINK_KINDS.find((k) => k === target.slice(0, colon));
  let id = target.slice(colon + 1);
  if (colon < 0 || !kind) throw new Error(`Unknown link {${inside}}`);
  if (label === "" || label?.includes("{"))
    throw new Error(`The label of {${inside}} is not a plain text`);
  let amount: number | undefined;
  if (kind === "money") {
    const cut = id.lastIndexOf(":"),
      digits = id.slice(cut + 1);
    if (cut < 0 || !/^[1-9]\d{0,8}$/.test(digits))
      throw new Error(`{${inside}} needs an amount: {money:credits:600}`);
    amount = Number(digits);
    id = id.slice(0, cut);
  }
  if (!ID.test(id)) throw new Error(`{${inside}} has no valid id`);
  return {
    type: "link",
    kind,
    id,
    ...(label !== undefined && { label }),
    ...(amount !== undefined && { amount }),
  };
}
