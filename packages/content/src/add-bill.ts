import { tunedRow } from "./economy-factors";
import type { Bill } from "./industry-core";
export function addBill(to: Bill, add: Readonly<Bill>, times = 1): Bill {
  for (const [id, n] of Object.entries(add)) {
    const sum = (to[id] ?? 0) + n * times;
    if (sum) to[id] = sum;
    else delete to[id];
  }
  return to;
}

/** One control per ingredient. Ratios never remove a material from the bill. */
export function tunedBill<T extends Record<string, number>>(
  id: string,
  group: string,
  name: string,
  bill: T,
  unit = "kg",
) {
  const precision = unit === "kg/m" ? 2 : 0;
  return tunedRow<Record<string, number>>(
    id,
    group,
    bill,
    Object.fromEntries(
      Object.entries(bill).map(([key, base]) => [
        key,
        [
          name + " · " + key.replaceAll("-", " "),
          unit,
          precision ? 0.01 : 1,
          Math.max(100, base * 5),
          precision,
        ],
      ]),
    ),
    true,
  ) as T;
}
