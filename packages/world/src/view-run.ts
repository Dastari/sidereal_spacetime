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
/** `find`, asked once for each key in a run. */
export function oncePerRun<K, R>(
  find: (key: K) => R,
  nameOf: (key: K) => unknown = (key) => key,
): (key: K) => R {
  const known = new Map<unknown, R>();
  let of = -1;
  return (key) => {
    if (of !== run) {
      known.clear();
      of = run;
    }
    const name = nameOf(key);
    if (known.has(name)) return known.get(name)!;
    const row = find(key);
    known.set(name, row);
    return row;
  };
}
type Finds = { find(key: never): unknown };
/** A table whose unique index `index` is asked once for each key in a run; the rest as it is. */
export function tableOncePerRun<T extends object>(
  table: T,
  index: keyof T,
  nameOf?: (key: never) => unknown,
): T {
  const found = table[index] as Finds;
  return Object.create(table, {
    [index]: {
      enumerable: true,
      value: Object.create(found, {
        find: { value: oncePerRun((key: never) => found.find(key), nameOf) },
      }),
    },
  });
}
