type Checked = void | Promise<unknown>;
/** The tuple makes TypeScript read a list of lists as tuples, and names as themselves. */
type Item =
  | readonly unknown[]
  | [unknown]
  | string
  | number
  | bigint
  | boolean
  | object
  | null
  | undefined;
type Args<T> = T extends readonly unknown[] ? [...T] : [T];
const nameOf = (item: unknown): string => {
  if (Array.isArray(item)) {
    const words = item.filter((v) => /string|number|boolean/.test(typeof v));
    return words.length ? words.slice(0, 4).join(", ") : nameOf(item[0]);
  }
  if (item && typeof item === "object") {
    const { id, name, key } = item as Record<string, unknown>;
    return String(id ?? name ?? key ?? JSON.stringify(item)).slice(0, 80);
  }
  return String(item);
};

/**
 * For tests: checks one rule over a whole list, as one test. It goes on after a fault and names
 * every item that failed. An array is spread over the arguments of the check, as `it.each` does.
 */
export function every<T extends Item>(
  items: readonly T[],
  check: (...item: Args<T>) => Checked,
): Checked;
export function every(
  items: readonly unknown[],
  check: (...item: never[]) => Checked,
): Checked {
  if (!items.length) throw Error("There is nothing in the list to check");
  const faults: [string, unknown][] = [];
  const report = () => {
    if (!faults.length) return;
    const texts = faults.map(([name, error]) => `${name}: ${String(error)}`);
    throw new Error(
      `${faults.length} of ${items.length} failed\n${texts.join("\n")}`,
      { cause: faults[0]![1] },
    );
  };
  const go = (from: number): Checked => {
    for (let i = from; i < items.length; i++) {
      const item = items[i];
      const failed = (error: unknown) => {
        faults.push([nameOf(item), error]);
      };
      try {
        const args = (Array.isArray(item) ? item : [item]) as never[];
        const done = check(...args);
        if (done instanceof Promise)
          return done.catch(failed).then(() => go(i + 1));
      } catch (error) {
        failed(error);
      }
    }
    report();
  };
  return go(0);
}
