/** One timing sample per player from a command to the first position
 * change observed after an acknowledgement. This is a response probe,
 * not proof that physics applied the acknowledged command. */
export function movementProbe() {
  type Request = { at: number };
  // The client transmitter bounds the pending requests. Stop tracking a
  // group after the first eligible movement, even if replies arrive later.
  const pending = new Set<Request>();
  let firstAccepted: Request | undefined;
  return {
    sent(at: number) {
      const request = { at };
      pending.add(request);
      return (accepted: boolean) => {
        if (!pending.delete(request) || !accepted) return;
        if (!firstAccepted || at < firstAccepted.at) firstAccepted = request;
      };
    },
    movement(at: number) {
      if (!firstAccepted) return;
      const elapsed = at - firstAccepted.at;
      pending.clear();
      firstAccepted = undefined;
      return elapsed;
    },
    age(at: number) {
      const oldest = pending.values().next().value;
      return at - Math.min(oldest?.at ?? at, firstAccepted?.at ?? at);
    },
  };
}
