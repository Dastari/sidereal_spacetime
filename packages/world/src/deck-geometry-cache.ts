/** A busy interior view must not evict every other pilot's compiled deck
 * when the next ship arrives. Keep room for 200 ordinary plans, but bound
 * large custom plans by the combined length of their source strings too.
 * Callers check the exact revision and source, and still read live state. */
export function deckGeometryCache<T extends object>(
  lengthOf: (row: T) => number,
  maxPlans = 256,
  maxChars = 32 * 1024 * 1024,
) {
  const plans = new Map<string, T>();
  let chars = 0;
  function remove(key: string) {
    const old = plans.get(key);
    if (old) {
      plans.delete(key);
      chars -= lengthOf(old);
    }
  }
  return {
    clear() {
      plans.clear();
      chars = 0;
    },
    get(key: string) {
      const row = plans.get(key);
      if (row) {
        plans.delete(key);
        plans.set(key, row);
      }
      return row;
    },
    set(key: string, row: T) {
      remove(key);
      const size = lengthOf(row);
      if (size > maxChars) return;
      while (plans.size && (plans.size >= maxPlans || chars + size > maxChars))
        remove(plans.keys().next().value!);
      plans.set(key, row);
      chars += size;
    },
  };
}
