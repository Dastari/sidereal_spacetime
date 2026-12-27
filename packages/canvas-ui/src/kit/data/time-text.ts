/** A date as the game writes it, "28 December": the same in every browser. */
export const dateText = (
  at: number,
  parts: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" },
) => new Date(at).toLocaleDateString("en-GB", parts);

/** Short age such as "4 min", for lists that repaint as time passes. */
export function ageText(at: number, now: number) {
  const s = Math.max(0, now - at) / 1000;
  if (s < 45) return "Now";
  if (s < 3570) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86_400) return `${Math.round(s / 3600)} h`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d`;
  return dateText(at, { day: "numeric", month: "short" });
}

export const clockText = (at: number) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Start of the player's day, used to group rows. */
export const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

export function dayText(at: number, now: number) {
  const days = Math.round((dayOf(now) - dayOf(at)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return dateText(at, days > 1 && days < 7 ? { weekday: "long" } : undefined);
}
