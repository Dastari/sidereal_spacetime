import { gameAudio } from "./game-audio";
import type { DbConnection } from "@sidereal/net";
import type { PlayerLine } from "@sidereal/canvas-ui";
import { MAX_CHAT_LINKS, type ChatLink } from "@sidereal/content/chat-links";
import { isItemEffect } from "@sidereal/content/item-effects";
import type { ItemRollView } from "@sidereal/content/item-presentation";
import { ITEM_LEVELS, ITEM_STATS } from "@sidereal/content/item-rolls";
import { TALENTS } from "@sidereal/content/progression";
import { isItemQuality, rolledWeapon } from "@sidereal/sim/item-rolls";
import {
  implicitPin,
  resolveItemDefinition,
  resolveWeaponDefinition,
  type DefinitionRegistryReader,
} from "@sidereal/sim/pinned-definitions";

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
function validRoll(v: unknown): v is ItemRollView {
  return (
    record(v) &&
    typeof v.quality === "string" &&
    isItemQuality(v.quality) &&
    integer(v.itemLevel) &&
    v.itemLevel > 0 &&
    v.itemLevel <= ITEM_LEVELS.max &&
    typeof v.makerName === "string" &&
    (v.mark === undefined || integer(v.mark)) &&
    (v.skin === undefined || typeof v.skin === "string") &&
    (v.silenced === undefined || typeof v.silenced === "boolean") &&
    record(v.points) &&
    Object.entries(v.points).every(
      ([key, n]) =>
        Object.hasOwn(ITEM_STATS, key) &&
        typeof n === "number" &&
        Number.isFinite(n) &&
        n > 0,
    ) &&
    (v.effects === undefined ||
      (Array.isArray(v.effects) &&
        v.effects.every((e) => typeof e === "string" && isItemEffect(e))))
  );
}

/** Treat the whole sidecar as optional. Never pass raw receipt fields to the card renderer. */
function readLinks(
  json: string,
  body: string,
  reader: DefinitionRegistryReader,
) {
  try {
    const raw: unknown = JSON.parse(json);
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX_CHAT_LINKS)
      return;
    const links: ChatLink[] = [];
    let previous = 0;
    for (const entry of raw) {
      if (!record(entry)) return;
      const { start, end, kind } = entry;
      if (
        !integer(start) ||
        !integer(end) ||
        start < previous ||
        end <= start ||
        end > body.length
      )
        return;
      previous = end;
      const name = body.slice(start, end);
      if (kind === "skill") {
        const node = TALENTS.find((n) => !n.masters && n.id === entry.id);
        if (!node || name !== node.name) return;
        links.push({ kind, start, end, id: node.id });
        continue;
      }
      const { definitionId, pin, quantity, grade, roll } = entry;
      if (
        kind !== "item" ||
        typeof definitionId !== "string" ||
        !integer(quantity) ||
        !quantity ||
        (grade !== undefined && (!integer(grade) || grade < 1 || grade > 3)) ||
        (roll !== undefined && !validRoll(roll))
      )
        return;
      let { itemRevision, weaponRevision } = implicitPin(definitionId);
      if (pin !== undefined) {
        if (
          !Array.isArray(pin) ||
          pin.length !== 2 ||
          !pin.every((n) => typeof n === "string" && /^\d{1,20}$/.test(n))
        )
          return;
        itemRevision = BigInt(pin[0]);
        weaponRevision = BigInt(pin[1]);
      }
      const definition = resolveItemDefinition(
        reader,
        definitionId,
        itemRevision,
      );
      if (!definition || definition.name !== name) return;
      const base = resolveWeaponDefinition(
        reader,
        definitionId,
        weaponRevision,
      );
      if (weaponRevision && !base) return;
      links.push({
        kind,
        start,
        end,
        definition,
        quantity,
        grade,
        roll,
        weapon: base && rolledWeapon(base, roll),
      });
    }
    return links;
  } catch {
    // A broken receipt or unavailable revision must not stop the rest of the inbox.
    return;
  }
}

/** Re-read the inbox once after a batch of inserts/deletes. Camera frames
 * and other world changes keep the same array. */
export function chatInbox() {
  let rows: readonly PlayerLine[] = [];
  // Receipts are immutable. Remember even invalid ones until the receipt leaves the mailbox.
  const decoded = new Map<string, ChatLink[] | undefined>();
  let dirty = false;
  let latest: bigint | undefined;
  return {
    attach(c: DbConnection, changed: () => void) {
      const table = c.db.ownChat;
      const mark = () => {
        dirty = true;
        changed();
      };
      const links = c.db.ownChatLinks;
      links?.onInsert(mark);
      links?.onDelete(mark);
      table.onInsert(mark);
      table.onDelete(mark);
      mark();
      return () => {
        links?.removeOnInsert(mark);
        links?.removeOnDelete(mark);
        table.removeOnInsert(mark);
        table.removeOnDelete(mark);
        decoded.clear();
        latest = undefined;
        rows = [];
        dirty = false;
      };
    },
    read(c: DbConnection | null) {
      if (dirty && c) {
        const details = new Map(
          [...(c.db.ownChatLinks?.iter() ?? [])].map((row) => [
            row.id,
            row.linksJson,
          ]),
        );
        for (const id of decoded.keys())
          if (!details.has(id)) decoded.delete(id);
        const reader: DefinitionRegistryReader = {
          revision: (ref) =>
            c.db.publishedItemDefinitions?.definitionRef.find(ref) ?? undefined,
        };
        rows = [...c.db.ownChat.iter()].map((row) => {
          const data = details.get(row.id);
          if (!data) return row;
          if (!decoded.has(row.id))
            decoded.set(row.id, readLinks(data, row.body, reader));
          const links = decoded.get(row.id);
          return links ? { ...row, links } : row;
        });
        const before = latest;
        latest = rows.reduce(
          (at, line) => (line.sentMicros > at ? line.sentMicros : at),
          latest ?? 0n,
        );
        if (
          before !== undefined &&
          rows.some(
            (line) =>
              !line.own &&
              line.sentMicros > before &&
              Math.abs(Date.now() - Number(line.sentMicros) / 1000) < 2000,
          )
        )
          gameAudio.play("chat-arrival", 0.54);
        dirty = false;
      }
      return rows;
    },
  };
}
