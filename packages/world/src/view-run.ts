/**
 * What one run of a view has already read (#616).
 *
 * To learn whether somebody may see anything, a view asks for the same few rows several times: who the
 * caller is, which ship they are admitted with, where they are aboard. Each question is a call to the
 * host. Within one run the world does not change, so the second question gets the first answer. The
 * first one was a real read, so SpacetimeDB still runs the view again when that row changes.
 */
let run = 0;
/** Called at the start of every view: nothing read before counts any more. */
export const beginViewRun = () => {
  run++;
};
/** A fact that holds until the run ends. */
export function forThisRun() {
  let of = -1;
  return { mark: () => void (of = run), holds: () => of === run };
}
/** `find`, asked once for each key in a run. */
export function oncePerRun<K, R>(
  find: (key: K) => R,
  nameOf: (key: K) => unknown = (key) => key,
): (key: K) => R {
  // Nearly every run asks for one key only, and to empty a map costs as much as the question.
  let first: unknown,
    row: R,
    of = -1,
    more: Map<unknown, R> | undefined;
  return (key) => {
    const name = nameOf(key);
    if (of !== run) {
      row = find(key);
      first = name;
      more = undefined;
      of = run;
      return row;
    }
    if (name === first) return row;
    more ??= new Map();
    if (more.has(name)) return more.get(name)!;
    const next = find(key);
    more.set(name, next);
    return next;
  };
}
type Finds = { find(key: never): unknown };
/** A table whose unique index `index` is asked once for each key in a run; the rest as it is. */
export function tableOncePerRun<T extends object>(
  table: T,
  index: keyof T,
  nameOf?: (key: never) => unknown,
  find: (key: never) => unknown = (key) => (table[index] as Finds).find(key),
): T {
  const found = table[index] as Finds;
  return Object.create(table, {
    [index]: {
      enumerable: true,
      value: Object.create(found, {
        find: { value: oncePerRun(find, nameOf) },
      }),
    },
  });
}
