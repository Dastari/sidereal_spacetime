import { useState } from "react";

/** A same-value write can still run App while another update is pending.
 * Compare with the last value sent, including changes queued before a render. */
export function pollChanges<T>(initial: T, send: (value: T) => void) {
  let last = initial;
  return (value: T) => {
    if (Object.is(value, last)) return;
    last = value;
    send(value);
  };
}

/** For primitive readings with a single writer shared by timers and actions. */
export function usePolledState<T extends boolean | string>(initial: T) {
  const [value, setValue] = useState(initial);
  const [publish] = useState(() => pollChanges<T>(initial, setValue));
  return [value, publish] as const;
}
