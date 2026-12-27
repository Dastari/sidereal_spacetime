export type ChatIntent = {
  channel: string;
  target: string;
  body: string;
  replyTo: string;
};
type Peer = { id: string; name: string };
type Command = {
  usage: string;
  run: (args: string, last?: Peer) => ChatIntent | string;
};
const line = (
  channel: string,
  body: string,
  target = "",
  replyTo = "",
): ChatIntent => ({ channel, body, target, replyTo });
const named = (name: string) => name.replace(/^"(.+)"$/u, "$1");
const whisper = (args: string) => {
  const m = /^(?:"([^"]+)"|([^"\s]+))\s+(.+)$/u.exec(args);
  return m
    ? line("whisper", m[3], m[1] ?? m[2])
    : "Use /w NAME message. Quote names with spaces.";
};
/** One table for slash commands and their help. */
export const chatCommands: Readonly<Record<string, Command>> = {
  s: { usage: "/s nearby", run: (body) => line("say", body) },
  ship: { usage: "/ship aboard", run: (body) => line("ship", body) },
  radio: { usage: "/radio in range", run: (body) => line("radio", body) },
  w: { usage: '/w "Name" message', run: whisper },
  r: {
    usage: "/r reply",
    run: (body, last) =>
      last
        ? line("whisper", body, last.name, last.id)
        : "No whisper to reply to.",
  },
  trade: {
    usage: "/trade NAME",
    run: (name) => (name ? line("trade", "", named(name)) : "Use /trade NAME."),
  },
  ignore: {
    usage: "/ignore NAME",
    run: (name) => line("ignore", "", named(name)),
  },
  unignore: {
    usage: "/unignore NAME",
    run: (name) => line("unignore", "", named(name)),
  },
  help: {
    usage: "/help",
    run: () =>
      Object.values(chatCommands)
        .map((c) => c.usage)
        .join("   ·   "),
  },
};
export function parseChat(
  text: string,
  channel: string,
  last?: Peer,
  peer?: Peer,
): ChatIntent | string {
  const value = text.trim();
  if (!value.startsWith("/")) {
    if (channel === "whisper")
      return peer ? line("whisper", value, peer.name, peer.id) : whisper(value);
    return line(channel, value);
  }
  const [cmd, ...rest] = value.slice(1).split(/\s+/u);
  const key = cmd.toLowerCase();
  return Object.hasOwn(chatCommands, key)
    ? chatCommands[key].run(rest.join(" "), last)
    : "Unknown command. Try /help.";
}
