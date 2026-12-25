import type { Identity } from "spacetimedb";

const done = new WeakSet<object>();
/**
 * `Identity.isEqual` of the SDK writes both sides as text and compares the texts, 64 letters each. The
 * module asks it for every player many times in a step, which was a fifteenth of the step (#616). Two
 * identities are the same exactly when their numbers are. The bundle holds more than one copy of the
 * class, so this takes the one the host really gives.
 */
export function quickIdentities(sample: Identity) {
  const kind = Object.getPrototypeOf(sample) as Identity;
  if (done.has(kind) || typeof sample.__identity__ !== "bigint") return;
  done.add(kind);
  kind.isEqual = function (this: Identity, other: Identity) {
    return this.__identity__ === other.__identity__;
  };
}
