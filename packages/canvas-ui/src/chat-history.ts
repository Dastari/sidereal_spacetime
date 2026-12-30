import type { Message } from "./message-line";
import type { ShipTroubleState } from "./ship-trouble";
import { plainText, type TalkPart, type TalkView } from "./talk/view";
import type { WarningView } from "./talk/warning";

/** Local to the reader. Never a chat intent or a player receipt. */
export interface ChatNote {
  name: string;
  body: string;
  parts?: readonly TalkPart[];
  sentMicros?: bigint;
  /** A delivered event can be presented several times, even after closing a window. */
  key?: string;
}

export const HISTORY_LIMIT = 200;

/** Events have identities. Ongoing warnings have edges instead: the same warning
 * after recovery is news, a different countdown on the next paint isn't. */
export function createChatHistory(append: (note: ChatNote) => void) {
  const seen = new Set<string>();
  let active = new Set<string>();
  function record(note: ChatNote) {
    if (!note.body.trim() || /^too far away[.!]?$/i.test(note.body.trim()))
      return;
    if (note.key) {
      if (seen.has(note.key)) return;
      seen.add(note.key);
      if (seen.size > HISTORY_LIMIT) seen.delete(seen.values().next().value!);
    }
    append(note);
  }
  return {
    record,
    reset() {
      seen.clear();
      active.clear();
    },
    talk(view: TalkView) {
      const key = "talk:" + (view.historyKey ?? view.key);
      if (seen.has(key)) return;
      record({
        key,
        name: view.name,
        body: plainText(view.parts),
        parts: view.parts,
      });
    },
    status(
      messages: readonly Message[],
      warning?: WarningView,
      trouble?: ShipTroubleState,
      alarm?: string,
    ) {
      const next = new Set<string>();
      const edge = (id: string, name: string, body: string) => {
        next.add(id);
        if (!active.has(id)) record({ name, body });
      };
      if (warning)
        edge(
          "warning:" + warning.who + warning.text,
          warning.who,
          warning.text,
        );
      if (alarm) edge("missile", "Ship", alarm);
      for (const item of trouble?.items ?? []) {
        edge(
          "damage:" + item.id + item.danger,
          "Ship",
          [item.title, item.detail].filter(Boolean).join(" · "),
        );
      }
      const repair = trouble?.ended;
      if (repair)
        record({ key: "repair:" + repair.at, name: "Ship", body: repair.text });
      for (const m of messages) {
        const kind = m.id.split(":", 1)[0];
        // Only discrete reports. No generic errors, interaction hints, nearby targets,
        // selection controls, button labels or distances that change as we move.
        if (
          kind === "error" &&
          /^(Fire in |Supercruise ended · )/.test(m.text ?? "")
        ) {
          edge(m.id, "Ship", words(m));
        } else if (m.event || kind === "attack" || kind === "docking") {
          record({
            key: m.id,
            name: kind === "docking" ? "Docking control" : "System",
            body: words(m),
          });
        } else if (
          ["suit", "stranded", "rescue", "tow", "security"].includes(kind)
        ) {
          edge(m.id, kind === "security" ? "Station" : "Ship", words(m));
        } else if (
          kind === "way" &&
          (m.icon === "radiation" || m.icon === "bolt" || m.tone === "danger")
        ) {
          edge(
            m.id + m.title + m.tone,
            m.icon === "radiation" ? "Ship" : "Station",
            words(m),
          );
        } else if (kind === "notice" && m.title) {
          if (
            m.icon === "ship" &&
            m.title.includes(" · ") &&
            !m.title.startsWith("Distant call")
          )
            edge(m.id, "Radio", words(m));
          else if (
            m.icon === "autopilot" ||
            m.icon === "cargo" ||
            m.icon === "battery" ||
            m.icon === "power" ||
            m.icon === "oxygen"
          )
            edge(m.id, "Ship", words(m));
          else if (
            m.icon === "siren" ||
            m.tone === "danger" ||
            m.tone === "warning" ||
            m.tone === "good"
          )
            edge(m.id, "Ship", m.title);
        }
      }
      active = next;
    },
  };
}

const words = (m: Message) => [m.title, m.text].filter(Boolean).join(" · ");
