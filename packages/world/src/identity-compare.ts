import type { Identity } from "spacetimedb";

const done = new WeakSet<object>();
/** Identities as text. They are few and never change; the map starts anew before it grows large. */
const texts = new Map<bigint, string>();
const TEXTS_MOST = 4096;
/**
 * `Identity.isEqual` of the SDK writes both sides as text and compares the texts, 64 letters each. The
 * module asks it for every player many times in a step, which was a fifteenth of the step (#616). Two
 * identities are the same exactly when their numbers are. The bundle holds more than one copy of the
 * class, so this takes the one the host really gives.
 *
 * `toHexString` writes 64 letters through a byte array each time. It is asked for the same few players
 * again and again, so the text is kept.
 */
export function quickIdentities(sample: Identity) {
  const kind = Object.getPrototypeOf(sample) as Identity;
  if (done.has(kind) || typeof sample.__identity__ !== "bigint") return;
  done.add(kind);
  kind.isEqual = function (this: Identity, other: Identity) {
    return this.__identity__ === other.__identity__;
  };
  const write = kind.toHexString;
  kind.toHexString = function (this: Identity) {
    let text = texts.get(this.__identity__);
    if (text === undefined) {
      if (texts.size >= TEXTS_MOST) texts.clear();
      texts.set(this.__identity__, (text = write.call(this)));
    }
    return text;
  };
}
