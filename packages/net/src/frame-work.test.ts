import { expect, test, vi } from "vitest";
import type { DbConnection } from "./generated";
import {
  observeRowWork,
  publications,
  rememberFrameSource,
} from "./frame-work";

test("count cache changes and nested store publications once and restore SDK dispatch", () => {
  const db = {
    table: {
      applyOperations: () => [
        {
          cb: () => {
            publications.get(db)?.()();
          },
        },
      ],
    },
  };
  const connection = { db } as unknown as DbConnection;
  rememberFrameSource(connection);
  const apply = db.table.applyOperations;
  const received = vi.fn();
  const stop = observeRowWork(connection, undefined, received);
  db.table.applyOperations()[0]!.cb();
  expect(received.mock.calls).toEqual([
    [1, expect.any(Number), 0, 0],
    [0, 0, 0, 1],
    [0, 0, expect.any(Number), 0],
  ]);
  stop();
  expect(db.table.applyOperations).toBe(apply);
  expect(publications.has(db)).toBe(false);
});
