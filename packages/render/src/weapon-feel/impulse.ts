/**
 * A push that snaps out and eases back. It is the difference of two decays, so it is exact at any
 * frame time, never overshoots its rest position and always returns to zero.
 */
export function createImpulse() {
  let slow = 0,
    fast = 0,
    attack = 0.012,
    settle = 0.1;
  return {
    /** Push so that one shot from rest peaks at `amount`; repeats build up to `limit` shots. */
    push(amount: number, attackS: number, settleS: number, limit = 1) {
      attack = Math.max(0.001, attackS);
      settle = Math.max(attack * 1.05, settleS);
      const t =
        (Math.log(settle / attack) * settle * attack) / (settle - attack);
      const peak = Math.exp(-t / settle) - Math.exp(-t / attack);
      const full = amount / peak;
      // Room left in this direction. A push the other way always has room.
      const used = full ? Math.max(0, slow / full) : 1;
      const add = full * Math.max(0, 1 - used / Math.max(1, limit));
      slow += add;
      fast += add;
    },
    step(dt: number) {
      if (!slow && !fast) return 0;
      slow *= Math.exp(-dt / settle);
      fast *= Math.exp(-dt / attack);
      if (Math.abs(slow) < 1e-6 && Math.abs(fast) < 1e-6) slow = fast = 0;
      return slow - fast;
    },
    get value() {
      return slow - fast;
    },
    reset() {
      slow = fast = 0;
    },
  };
}
export type Impulse = ReturnType<typeof createImpulse>;

/** Small repeatable random numbers, so a clip or a test plays the same way twice. */
export function createRandom(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
