/** Everything the game says at the helm and on foot without being asked, as messages for the one column
 * (`message-line.ts`). Whoever adds a message adds it here, and nowhere else on the screen. */
import { ago } from "./chart-memory";
import type { ContextNotice } from "./context-notice";
import { nameText } from "./kit/display/text";
import type { BannerProps } from "./kit/overlays/toast";
import type { Message } from "./message-line";
import { rescueText, type RescueState } from "./rescue-panel";
import type { TargetHint } from "./target-window";

interface Passing {
  readonly title: string;
  readonly detail: string;
  readonly until: number;
  /** It ended badly: no tick, and not in green. */
  readonly failed?: boolean;
}
export interface MessageSources {
  readonly connection?: string;
  readonly error?: string;
  /** What concerns the page and not the game. */
  readonly page?: BannerProps;
  readonly dismissError?: () => void;
  readonly suit?: {
    readonly reason: string;
    readonly text: string;
    readonly danger: boolean;
    readonly action: Message["action"];
  };
  readonly rescue?: RescueState;
  readonly callTow?: () => void;
  readonly wallMicros?: number;
  readonly notice?: ContextNotice;
  /** What station security wants of the player in this place. */
  readonly security?: string;
  readonly attack?: {
    readonly id: string;
    readonly name: string;
    readonly startedMs: number;
    readonly read?: () => void;
    readonly map?: Message["action"];
  };
  /** What a skill that runs does now, or what somebody else's does for the player. */
  readonly skill?: string;
  readonly quest?: Passing;
  readonly docking?: string;
  readonly gain?: Passing;
  /** A place that is near and not selected. */
  readonly near?: TargetHint;
  readonly select?: (id: string) => void;
  /** A lower quality that would run better here. */
  readonly quality?: string;
  readonly useQuality?: () => void;
}
const NEWS_S = 5;
/** All that holds now, whatever is shown of it. */
export function gameMessages(s: MessageSources): Message[] {
  const out: Message[] = [];
  if (s.connection)
    out.push({
      ...{ id: "connection:" + s.connection, icon: "sync-off", rank: 3 },
      ...{ tone: "warning", title: s.connection, folds: true },
    });
  if (s.suit)
    out.push({
      // Another reason, or the same one that has become dangerous, speaks again.
      id: `suit:${s.suit.reason}:${s.suit.danger}`,
      ...{ icon: "helmet", rank: s.suit.danger ? 3 : 2, folds: true },
      ...{ tone: s.suit.danger ? "danger" : "warning" },
      ...{ title: s.suit.reason, text: s.suit.text, action: s.suit.action },
    });
  if (s.rescue) {
    const text = rescueText(s.rescue, false, s.wallMicros ?? 0);
    const stranded = s.rescue.tow === "offer" ? s.rescue.stranded : undefined;
    out.push({
      ...(stranded
        ? ({
            ...{ id: "stranded:" + stranded, icon: "warning", rank: 2 },
            ...{ folds: true, tone: "warning" },
          } as const)
        : s.rescue.air
          ? ({ id: "tow", icon: "home", folds: true, tone: "news" } as const)
          : ({
              id: "rescue",
              icon: "oxygen",
              rank: 2,
              folds: true,
              tone: "warning",
            } as const)),
      title: stranded ?? (s.rescue.air ? text.title : "No air aboard"),
      text:
        text.tow ??
        (stranded
          ? "The ship cannot fly"
          : s.rescue.suit
            ? "Your suit holds"
            : undefined),
      action:
        s.rescue.tow === "offer" && s.callTow
          ? {
              ...{ id: "rescue-tow", label: "Call a free tow" },
              note: "Takes 3 minutes. The ship and everybody aboard come to a free berth of the nearest station. A hit sends the tow away",
              run: s.callTow,
            }
          : undefined,
    });
  }
  if (s.page) {
    const { title, text, actions, dismiss } = s.page,
      [act] = actions ?? [];
    out.push({
      ...{ id: "page:" + title, icon: "rotate-cw", title, text, hide: dismiss },
      action: act && {
        ...{ id: act.id ?? "page-act", label: act.label, run: act.action },
      },
    });
  }
  if (s.error)
    out.push({
      ...{ id: "error:" + s.error, icon: "error", rank: 2, tone: "danger" },
      ...{ text: s.error, answer: true, hide: s.dismissError },
    });
  if (s.notice) {
    const { title, lines, short, id, ...more } = s.notice,
      advice = lines.join(" ");
    out.push({
      ...{ id: id ?? "notice:" + (more.action?.id ?? title), icon: "info" },
      ...{ title, text: short ?? advice, advice, ...more },
    });
  }
  if (s.security) {
    const wants = s.security.split(" · "),
      last = /\bnow$/i.test(s.security);
    out.push({
      // Who noticed is no other message, a sharper word is one.
      ...{ id: "security:" + wants.at(-1), icon: "shield", rank: 2 },
      ...{ title: "Station security", text: wants.join(". ") },
      tone: last ? "danger" : "warning",
    });
  }
  if (s.skill)
    out.push({
      // The same skill with other figures is no other message.
      id: "skill:" + s.skill.replace(/[\d.,]+/g, "#"),
      ...{ icon: "star", text: s.skill, folds: true },
    });
  if (s.attack) {
    const { id, name, startedMs, read, map } = s.attack;
    out.push({
      ...{ id: "attack:" + id, icon: "siren", tone: "danger" },
      title: "Station attacked",
      text: `${nameText(name)}, ${ago((Date.now() - startedMs) / 1000)}`,
      ...{ hide: read, action: map },
    });
  }
  const passing = (
    kind: string,
    icon: Message["icon"],
    tone: Message["tone"],
    said: Passing | undefined,
  ) =>
    said &&
    out.push({
      ...{ id: `${kind}:${said.until}`, icon, tone },
      ...(said.failed && { icon: "close", tone: "danger" }),
      ...{ title: said.title, text: said.detail || undefined },
      ...{ event: true, seconds: NEWS_S },
    });
  if (s.docking)
    out.push({
      ...{ id: "docking:" + s.docking, icon: "check", tone: "good" },
      ...{ title: "Docking complete", event: true, seconds: NEWS_S },
    });
  passing("quest", "check", "good", s.quest);
  passing("gain", "star", "warning", s.gain);
  if (s.near) {
    const { id, name, text } = s.near,
      { select } = s;
    out.push({
      ...{ id: "near:" + id, icon: "scan", rank: 0, knownS: 300 },
      ...{
        title: nameText(name),
        text,
        seconds: s.near.lasting ? undefined : NEWS_S,
      },
      action: select && {
        ...{ id: "target-hint", label: "Select", run: () => select(id) },
      },
    });
  }
  if (s.quality && s.useQuality)
    out.push({
      ...{ id: "quality:" + s.quality, icon: "gauge", rank: 0 },
      ...{ title: "Slow picture", seconds: 10, knownS: Infinity },
      action: {
        id: "use-quality",
        label: `Use ${s.quality} graphics`,
        note: "Settings, Graphics changes it back",
        run: s.useQuality,
      },
    });
  return out;
}
