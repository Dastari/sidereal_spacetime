import { describe, expect, test } from "vitest";
import { HOLD_REFUSAL } from "@sidereal/sim/salvage";
import {
  appendSalvageReceiptToMessage,
  encodeSalvageReceiptEnvelope,
  formatSalvageReceiptSummary,
  type SalvageReceiptEntry,
} from "@sidereal/sim/salvage-receipt";
import { activeMiningNotice } from "./mining";

function mockDb(
  rows: readonly { shipId: string; message: string; expiresMicros?: bigint }[],
) {
  return {
    ownShipMiningNotice: {
      iter: () => rows.values(),
    },
  } as unknown as Parameters<typeof activeMiningNotice>[0];
}

function entry(
  overrides: Partial<SalvageReceiptEntry> = {},
): SalvageReceiptEntry {
  const base: Omit<SalvageReceiptEntry, "title" | "detail"> = {
    id: "5000:1",
    shipId: "ship-1",
    salvageId: "pile-1",
    method: "drone",
    outcome: "success",
    atMicros: "5000000",
    sourceName: "Iron Ore",
    items: [
      {
        definitionId: "iron-ore",
        name: "Iron Ore",
        units: 12,
        grade: 2,
        containerId: "crate-1",
        containerName: "Small crate",
        room: "Cargo Bay",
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

describe("activeMiningNotice", () => {
  test("renders structured salvage transfer receipt as a distinct good event notice", () => {
    const first = entry();
    const message = encodeSalvageReceiptEnvelope({
      v: 1,
      shipId: "ship-1",
      entries: [first],
    });
    const notice = activeMiningNotice(
      mockDb([{ shipId: "ship-1", message }]),
      "ship-1",
    );
    expect(notice).toMatchObject({
      id: "salvage-receipt:5000:1",
      event: true,
      icon: "cargo",
      tone: "good",
      title: "Salvage stored",
      lines: ["12 Iron Ore (G2) -> Small crate (Cargo Bay)"],
      knownS: 0,
    });
  });

  test("renders partial and failed salvage receipts with warning tone and exact reason", () => {
    const partial = entry({
      id: "6000:1",
      outcome: "partial",
      reason: HOLD_REFUSAL.space,
      remainingItems: 2,
    });
    const partialNotice = activeMiningNotice(
      mockDb([
        {
          shipId: "ship-1",
          message: encodeSalvageReceiptEnvelope({
            v: 1,
            shipId: "ship-1",
            entries: [partial],
          }),
        },
      ]),
      "ship-1",
    );
    expect(partialNotice).toMatchObject({
      id: "salvage-receipt:6000:1",
      event: true,
      tone: "warning",
      title: "Partial salvage stored",
    });
    expect(partialNotice?.lines[0]).toContain("Small crate (Cargo Bay)");
    expect(partialNotice?.lines[0]).toContain(HOLD_REFUSAL.space);

    const failed = entry({
      id: "7000:1",
      outcome: "failed",
      items: undefined,
      reason: "Moved out of drone bay range",
    });
    const failedNotice = activeMiningNotice(
      mockDb([
        {
          shipId: "ship-1",
          message: encodeSalvageReceiptEnvelope({
            v: 1,
            shipId: "ship-1",
            entries: [failed],
          }),
        },
      ]),
      "ship-1",
    );
    expect(failedNotice).toMatchObject({
      id: "salvage-receipt:7000:1",
      event: true,
      tone: "warning",
      title: "Salvage drone stopped",
      lines: ["Iron Ore left in space: Moved out of drone bay range"],
    });
  });

  test("combines simultaneous same-tick receipts so none are visually skipped", () => {
    let msg = "";
    msg = appendSalvageReceiptToMessage(
      msg,
      entry({ id: "9000:1", salvageId: "pile-a", atMicros: "9000000" }),
      9_000_000n,
    );
    msg = appendSalvageReceiptToMessage(
      msg,
      entry({
        id: "9000:2",
        salvageId: "pile-b",
        atMicros: "9000000",
        items: [
          {
            definitionId: "copper-ore",
            name: "Copper Ore",
            units: 6,
            grade: 1,
            containerId: "crate-2",
            containerName: "Small crate 2",
          },
        ],
      }),
      9_000_000n,
    );
    const notice = activeMiningNotice(
      mockDb([{ shipId: "ship-1", message: msg }]),
      "ship-1",
    );
    expect(notice?.title).toBe("2 salvage loads stored");
    expect(notice?.lines).toEqual([
      "12 Iron Ore (G2) -> Small crate (Cargo Bay)",
      "6 Copper Ore -> Small crate 2",
    ]);
  });

  test("keeps plain mining hold warnings and omits bogus fallback advice on other plain text", () => {
    const holdWarning = activeMiningNotice(
      mockDb([{ shipId: "ship-1", message: HOLD_REFUSAL.space }]),
      "ship-1",
    );
    expect(holdWarning).toMatchObject({
      title: HOLD_REFUSAL.space,
      lines: ["Clear space on the cargo grid for floating ore."],
      tone: "warning",
    });

    const other = activeMiningNotice(
      mockDb([
        { shipId: "ship-1", message: "Drone lost the path to the hold" },
      ]),
      "ship-1",
    );
    expect(other).toMatchObject({
      title: "Drone lost the path to the hold",
      lines: [],
      tone: "warning",
    });
  });

  test("releases notice slot after 6s (good) or 8s (warning) so subsequent notices surface", () => {
    const goodMsg = encodeSalvageReceiptEnvelope({
      v: 1,
      shipId: "ship-1",
      entries: [entry({ id: "10000:1", atMicros: "10000000" })],
    });
    const dbGood = mockDb([{ shipId: "ship-1", message: goodMsg }]);
    expect(activeMiningNotice(dbGood, "ship-1", 100_000)).toBeDefined();
    expect(activeMiningNotice(dbGood, "ship-1", 105_999)).toBeDefined();
    expect(activeMiningNotice(dbGood, "ship-1", 106_000)).toBeUndefined();

    const warnMsg = encodeSalvageReceiptEnvelope({
      v: 1,
      shipId: "ship-1",
      entries: [
        entry({
          id: "11000:1",
          atMicros: "11000000",
          outcome: "failed",
          reason: "Moved out of drone bay range",
          items: undefined,
        }),
      ],
    });
    const dbWarn = mockDb([{ shipId: "ship-1", message: warnMsg }]);
    expect(activeMiningNotice(dbWarn, "ship-1", 200_000)).toBeDefined();
    expect(activeMiningNotice(dbWarn, "ship-1", 207_999)).toBeDefined();
    expect(activeMiningNotice(dbWarn, "ship-1", 208_000)).toBeUndefined();
  });
});
