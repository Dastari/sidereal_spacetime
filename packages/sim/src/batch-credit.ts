/**
 * Who earns the experience of a machine's batch (#471): the character who loaded its parts. The
 * machine may finish long after they left, and several people may load the same machine, so the
 * loads are remembered in order beside the stock. Parts nobody is known to have loaded, such as an
 * operator's test supplies or stock from before this record, earn nobody anything.
 */
import type { Bill } from "@sidereal/content/industry-core";

/** For each part, who loaded how many, oldest first. */
export type PartLoads = Record<string, { by: string; n: number }[]>;

const total = (list: PartLoads[string] = []) =>
  list.reduce((sum, load) => sum + load.n, 0);

export function addLoad(loads: PartLoads, part: string, by: string, n: number) {
  const list = (loads[part] ??= []);
  const last = list.at(-1);
  if (last?.by === by) last.n += n;
  else list.push({ by, n });
}

/** Parts left the stock other than into a batch: forget the newest loads beyond what is left. */
export function trimLoads(loads: PartLoads, part: string, left: number) {
  const list = loads[part];
  if (!list) return;
  for (let extra = total(list) - left; extra > 0;) {
    const last = list.at(-1)!;
    const n = Math.min(extra, last.n);
    last.n -= n;
    extra -= n;
    if (!last.n) list.pop();
  }
  if (!list.length) delete loads[part];
}

/**
 * Use up the loads of one batch, oldest parts first, and name who loaded most of them; of equals,
 * the one met first. Call it before the parts leave `stock`.
 */
export function takeLoads(
  loads: PartLoads,
  stock: Readonly<Bill>,
  inputs: Readonly<Bill>,
): string | undefined {
  const counts = new Map<string, number>();
  for (const [part, need] of Object.entries(inputs)) {
    trimLoads(loads, part, stock[part] ?? 0);
    const list = loads[part];
    if (!list) continue;
    // Parts without a known loader lay there first.
    let left = need - ((stock[part] ?? 0) - total(list));
    while (left > 0 && list.length) {
      const first = list[0]!;
      const n = Math.min(left, first.n);
      counts.set(first.by, (counts.get(first.by) ?? 0) + n);
      first.n -= n;
      left -= n;
      if (!first.n) list.shift();
    }
    if (!list.length) delete loads[part];
  }
  let maker: string | undefined;
  for (const [by, n] of counts)
    if (maker === undefined || n > counts.get(maker)!) maker = by;
  return maker;
}
