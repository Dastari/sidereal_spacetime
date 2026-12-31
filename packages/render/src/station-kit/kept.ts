/**
 * Arrays that are worked out from those of a kit part, such as a panel stretched
 * to the length of its wall. Asked for again they are the same arrays, so
 * whoever knows a shape by its arrays knows it again.
 */
const numbers = new WeakMap<object, number>();
let count = 0;
/** A number of its own for each array. */
export function arrayNumber(array: object | undefined) {
  if (!array) return 0;
  let number = numbers.get(array);
  if (!number) numbers.set(array, (number = ++count));
  return number;
}

/** Of what is made from one array, only the latest `most` are kept. */
export function keptFor<T>(most: number) {
  const all = new WeakMap<object, Map<string | number, T>>();
  return (from: object, key: string | number, make: () => T): T => {
    let made = all.get(from);
    if (!made) all.set(from, (made = new Map()));
    let value = made.get(key);
    if (value === undefined) {
      if (made.size >= most) made.delete(made.keys().next().value!);
      value = make();
    } else made.delete(key);
    made.set(key, value);
    return value;
  };
}
