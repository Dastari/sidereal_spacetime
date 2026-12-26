import type { Bill } from "./industry-core";
export function addBill(to: Bill, add: Readonly<Bill>, times = 1): Bill {
  for (const [id, n] of Object.entries(add)) {
    const sum = (to[id] ?? 0) + n * times;
    if (sum) to[id] = sum;
    else delete to[id];
  }
  return to;
}
