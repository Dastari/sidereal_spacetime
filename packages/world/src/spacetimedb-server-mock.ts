/**
 * Shared `spacetimedb/server` test stand-in for `packages/world` unit tests (#941).
 *
 * Replaces per-file hand-made mocks that broke whenever a table column gained a new
 * modifier (such as `.default(...)` or `.index(...)`). Any chained method on `t.<type>()`
 * returns the same chain proxy, `t.row(name, fields)` preserves `{ name, fields }`,
 * and `Range` preserves `from`/`to` bounds.
 */
export class MockSenderError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "SenderError";
  }
}

export class MockRange<T = unknown> {
  from: T;
  to: T;
  constructor(from?: T | null, to?: T | null) {
    this.from = (from ?? { tag: "unbounded" }) as T;
    this.to = (to ?? { tag: "unbounded" }) as T;
  }
}

type MockBuilder = Record<string, (...args: unknown[]) => MockBuilder>;

function makeChain(flags: Record<string, boolean> = {}): MockBuilder {
  const proxy: MockBuilder = new Proxy({} as MockBuilder, {
    get(_target, prop) {
      if (prop === "then") return undefined;
      if (typeof prop === "string" && prop in flags) return flags[prop];
      if (prop === "primaryKey")
        return () => makeChain({ ...flags, primaryKey: true });
      return () => proxy;
    },
  });
  return proxy;
}

export function createSpacetimeServerMock() {
  const t: Record<string, (...args: unknown[]) => MockBuilder> = new Proxy(
    {} as Record<string, (...args: unknown[]) => MockBuilder>,
    {
      get(_target, prop) {
        if (prop === "row") {
          return (name: unknown, fields: unknown) =>
            ({ name, fields }) as unknown as MockBuilder;
        }
        if (prop === "then") return undefined;
        return () => makeChain();
      },
    },
  );
  return {
    SenderError: MockSenderError,
    Range: MockRange,
    table: () => ({}),
    schema: () => ({}),
    t,
  };
}
