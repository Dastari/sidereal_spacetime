import { expect, test, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { openExploration } from "./exploration";

test("a plot change alone redraws the open chart and closing it drops every echo", () => {
  const noop = () => {};
  const table = {
    iter: () => [],
    onInsert: noop,
    onUpdate: noop,
    onDelete: noop,
    removeOnInsert: noop,
    removeOnUpdate: noop,
    removeOnDelete: noop,
  };
  let row: { systemId: string; echoes: unknown[] } | undefined;
  const plot = {
    ...table,
    sourceId: { find: () => row },
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    removeOnDelete: vi.fn(),
  };
  const sub = {
    onApplied(fn: () => void) {
      fn();
      return sub;
    },
    onError: () => sub,
    subscribe: () => sub,
    isActive: () => true,
    unsubscribe: vi.fn(),
  };
  const c = {
    isActive: true,
    subscriptionBuilder: () => sub,
    db: {
      ownExplorationChunks: table,
      ownGiantDiscoveries: table,
      ownScannerPlot: plot,
    },
  } as unknown as DbConnection;
  const refresh = vi.fn(),
    chart = openExploration(c, "me", "here", refresh, "ship");
  row = { systemId: "elsewhere", echoes: [{}] };
  expect(chart.scanner).toBeUndefined();
  row = { systemId: "here", echoes: [{ contactId: "one", x: 200, y: 800 }] };
  refresh.mockClear();
  plot.onUpdate.mock.calls[0]![0]();
  expect(refresh).toHaveBeenCalledOnce();
  expect(chart.scanner?.echoes).toEqual(row.echoes);
  const current = row;
  row = undefined;
  plot.onDelete.mock.calls[0]![0]();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(chart.scanner).toBeUndefined();
  row = current;
  chart.dispose();
  expect(plot.removeOnDelete).toHaveBeenCalledWith(refresh);
  expect(chart.scanner).toBeUndefined();
});
