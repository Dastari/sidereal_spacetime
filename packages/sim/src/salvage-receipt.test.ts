import { describe, expect, test } from "vitest";
import {
  SALVAGE_RECEIPT_MAX_ENTRIES,
  SALVAGE_RECEIPT_PREFIX,
  appendSalvageReceiptToMessage,
  encodeSalvageReceiptEnvelope,
  formatSalvageReceiptSummary,
  latestSalvageReceipt,
  parseSalvageReceiptEnvelope,
  salvageReceiptsFor,
  type SalvageReceiptEntry,
} from "./salvage-receipt";

function makeEntry(
  overrides: Partial<SalvageReceiptEntry> = {},
): SalvageReceiptEntry {
  const base: Omit<SalvageReceiptEntry, "title" | "detail"> = {
    id: "1000:1",
    shipId: "ship-1",
    salvageId: "pile-1",
    method: "drone",
    outcome: "success",
    atMicros: "1000000",
    sourceName: "Iron Ore",
    items: [
      {
        definitionId: "iron-ore",
        name: "Iron Ore",
        units: 12,
        grade: 1,
        containerId: "crate-1",
        containerName: "Small crate",
        room: "Cargo Bay",
        stacked: false,
      },
    ],
    ...overrides,
  };
  const { title, detail } = formatSalvageReceiptSummary(base);
  return {
    ...base,
    title: overrides.title ?? title,
    detail: overrides.detail ?? detail,
  };
}

describe("salvage-receipt", () => {
  test("encodes and parses structured receipt envelopes cleanly", () => {
    const entry = makeEntry({
      items: [
        {
          definitionId: "iron-ore",
          name: "Iron Ore",
          units: 8,
          grade: 2,
          containerId: "crate-1",
          containerName: "Small crate 2",
          room: "Cargo Bay",
          stacked: true,
        },
      ],
    });
    expect(entry.title).toBe("Salvage stored");
    expect(entry.detail).toBe("8 Iron Ore (G2) -> Small crate 2 (Cargo Bay)");

    const encoded = encodeSalvageReceiptEnvelope({
      v: 1,
      shipId: "ship-1",
      entries: [entry],
    });
    expect(encoded.startsWith(SALVAGE_RECEIPT_PREFIX)).toBe(true);
    expect(parseSalvageReceiptEnvelope(encoded)).toEqual({
      v: 1,
      shipId: "ship-1",
      entries: [entry],
    });
    expect(latestSalvageReceipt(encoded)).toEqual(entry);
    expect(salvageReceiptsFor(encoded, "ship-1")).toEqual([entry]);
    expect(salvageReceiptsFor(encoded, "ship-other")).toEqual([]);
  });

  test("ignores plain mining notices and malformed JSON safely", () => {
    expect(
      parseSalvageReceiptEnvelope("No space left. Empty a crate."),
    ).toBeUndefined();
    expect(
      parseSalvageReceiptEnvelope(SALVAGE_RECEIPT_PREFIX + "{not-json"),
    ).toBeUndefined();
    expect(
      parseSalvageReceiptEnvelope(
        SALVAGE_RECEIPT_PREFIX + JSON.stringify({ v: 2, entries: [] }),
      ),
    ).toBeUndefined();
  });

  test("appends simultaneous entries without dropping and bounds buffer + TTL", () => {
    let message = "";
    const baseNow = 100_000_000n;
    for (let i = 0; i < SALVAGE_RECEIPT_MAX_ENTRIES + 3; i++) {
      const entry = makeEntry({
        id: `${baseNow}:${i}`,
        salvageId: `pile-${i}`,
        atMicros: baseNow.toString(),
      });
      message = appendSalvageReceiptToMessage(message, entry, baseNow);
    }
    const parsed = parseSalvageReceiptEnvelope(message)!;
    expect(parsed.entries).toHaveLength(SALVAGE_RECEIPT_MAX_ENTRIES);
    expect(parsed.entries[0]!.salvageId).toBe("pile-3");
    expect(parsed.entries[parsed.entries.length - 1]!.salvageId).toBe("pile-8");

    // Pruning stale entries after TTL leaves only the fresh entry.
    const later = baseNow + 30_000_000n;
    const fresh = makeEntry({
      id: `${later}:1`,
      salvageId: "pile-fresh",
      atMicros: later.toString(),
    });
    const pruned = parseSalvageReceiptEnvelope(
      appendSalvageReceiptToMessage(message, fresh, later),
    )!;
    expect(pruned.entries).toHaveLength(1);
    expect(pruned.entries[0]!.salvageId).toBe("pile-fresh");
  });

  test("formats partial, multi-trip, landed crate/item, and failed receipts truthfully", () => {
    expect(
      formatSalvageReceiptSummary({
        method: "drone",
        outcome: "partial",
        continuing: true,
        sourceName: "Raider Scrap",
        items: [
          {
            definitionId: "iron-ingot",
            name: "Iron Ingot",
            units: 5,
            grade: 1,
            containerId: "c1",
            containerName: "Small crate",
            room: "Hold",
          },
        ],
      }),
    ).toEqual({
      title: "Salvage stored · returning",
      detail: "5 Iron Ingot -> Small crate (Hold) · Returning for more",
    });

    expect(
      formatSalvageReceiptSummary({
        method: "drone",
        outcome: "partial",
        continuing: false,
        sourceName: "Raider Scrap",
        reason: "No space left. Empty a crate.",
        items: [
          {
            definitionId: "iron-ingot",
            name: "Iron Ingot",
            units: 5,
            grade: 1,
            containerId: "c1",
            containerName: "Small crate",
          },
        ],
      }),
    ).toEqual({
      title: "Partial salvage stored",
      detail:
        "5 Iron Ingot -> Small crate · Remainder in space: No space left. Empty a crate.",
    });

    expect(
      formatSalvageReceiptSummary({
        method: "drone",
        outcome: "success",
        sourceName: "Small crate",
        landed: {
          kind: "crate",
          containerId: "crate-9",
          label: "Small crate",
          room: "Cargo Bay",
          itemCount: 3,
        },
      }),
    ).toEqual({
      title: "Crate aboard",
      detail: "Small crate (3 items) -> Cargo grid (Cargo Bay)",
    });

    expect(
      formatSalvageReceiptSummary({
        method: "beam",
        outcome: "success",
        sourceName: "Iron Ingot",
        landed: {
          kind: "item",
          containerId: "item-box",
          label: "Iron Ingot",
          room: "Cargo Bay",
          besideContainerName: "Small crate",
        },
      }),
    ).toEqual({
      title: "Load aboard",
      detail: "Iron Ingot -> Deck beside Small crate (Cargo Bay)",
    });

    expect(
      formatSalvageReceiptSummary({
        method: "drone",
        outcome: "failed",
        sourceName: "Iron Ore",
        reason: "Moved out of drone bay range",
      }),
    ).toEqual({
      title: "Salvage drone stopped",
      detail: "Iron Ore left in space: Moved out of drone bay range",
    });
  });
});
