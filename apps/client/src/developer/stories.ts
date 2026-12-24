/**
 * The Stories room in developer mode (#876 item 9, backed by #879):
 * Conversations (`dialogue`), Quests (`quest`), and Reactions (`behaviour`).
 * Reuses the real content-definition draft/publish path, `gameAudio.listMusic()`,
 * and the real in-game TalkWindow for conversation try-out.
 */
import {
  createDeveloperNameDialog,
  createDeveloperReview,
  createDeveloperStories,
  type StoryFormProps,
  type StoryLinkRow,
  type StoryTraceRow,
  type StoryTryoutBar,
} from "@sidereal/canvas-ui/developer";
import {
  iconPainter,
  nameText,
  type PaletteCommand,
  type PropertyField,
  type PropertyGroup,
  type StatusItem,
  type ToolbarItem,
  type TreeItem,
} from "@sidereal/canvas-ui/kit";
import { createTalkPortrait, createTalkWindow } from "@sidereal/canvas-ui/talk";
import { npcProfile } from "@sidereal/content/npcs";
import {
  SIGNALS,
  TALK_END,
  isJobQuest,
  type RuleIssue,
} from "@sidereal/scripting/rules";
import {
  DEFINITION_ID_PATTERN,
  DEFINITION_KIND_SPECS,
  publishBlocker,
  retireBlocker,
  validateDefinition,
  type DefinitionCapability,
} from "@sidereal/sim/content-definitions";
import type {
  DefinitionDetail,
  DefinitionKindRow,
  DefinitionRow,
} from "@sidereal/sim/developer-definitions";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import type { DefinitionCalls } from "./definitions";
import { gameAudioMusicPlayer, type DeveloperMusicPlayer } from "./music";
import {
  CHOICE_KIND_OPTIONS,
  HINT_OPTIONS,
  MOOD_OPTIONS,
  PLAYER_PRESETS,
  QUEST_STEP_KIND_OPTIONS,
  SIGNAL_OPTIONS,
  actionListGroups,
  autoLayoutBehaviour,
  autoLayoutDialogue,
  behaviourGraph,
  conditionFields,
  createBehaviourTryout,
  createDialogueTryout,
  createQuestTryout,
  defaultQuestStep,
  dialogueGraph,
  musicOptions,
  parseSelectionId,
  questGraph,
  rewardSummary,
  selectionId,
  speakerCandidates,
  setQuestOptions,
  storyAuditBadge,
  storyAuditTraces,
  storyBoardGraph,
  storyCatalogues,
  storyDifferences,
  storyLinkRoleBadge,
  storyLinkRoleLabel,
  storySetIssues,
  storyUsedBy,
  validateStory,
  type Behaviour,
  type BehaviourRule,
  type ChoiceKind,
  type Dialogue,
  type DialogueChoice,
  type DialogueNode,
  type Hint,
  type Mood,
  type PlayerPreset,
  type Quest,
  type QuestReward,
  type QuestStep,
  type SignalId,
  type StepQuest,
  type StoryAuditIssue,
  type StoryBoardFilter,
  type StoryCollection,
  type StoryKind,
  type StorySelection,
  type StoryValue,
} from "./story-model";

type Ui = Parameters<typeof createDeveloperReview>[0];
type Rect = { x: number; y: number; w: number; h: number };

export interface LiveRuleTrace {
  readonly seq: bigint;
  readonly atMicros: bigint;
  readonly kind: string;
  readonly ref: string;
  readonly state: string;
  readonly next: string;
  readonly text: string;
}

export interface StoriesHost {
  readonly ask: <T>(
    question: (calls: DefinitionCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  readonly choose: (
    placeholder: string,
    items: readonly PaletteCommand[],
  ) => void;
  /** Optional live rule traces from `adminRuleTraces` view when subscribed. */
  readonly traces?: () => readonly LiveRuleTrace[];
  /** Optional audio provider; defaults to `gameAudioMusicPlayer()`. */
  readonly music?: DeveloperMusicPlayer;
  readonly still?: () => boolean;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

const KEPT = "sidereal.developer.stories.v1",
  SAVE_MS = 900,
  STORY_KINDS: readonly StoryKind[] = ["dialogue", "quest", "behaviour"];

const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^(SenderError|Error): /,
    "",
  );
const parseStory = (json: string | undefined) =>
  json ? (JSON.parse(json) as StoryValue) : undefined;

function formatMicrosTime(micros: bigint) {
  const ms = Number(micros / 1000n);
  if (!Number.isFinite(ms) || ms <= 0) return "--:--";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

interface Work {
  readonly kind: StoryKind;
  readonly id: string;
  value: StoryValue;
  readonly before: { value: StoryValue; label: string }[];
  readonly after: { value: StoryValue; label: string }[];
}

export function createStoriesRoom(ui: Ui, host: StoriesHost) {
  const view = createDeveloperStories(ui, "developer-stories"),
    review = createDeveloperReview(ui, "developer-story-review"),
    naming = createDeveloperNameDialog(ui, "developer-new-story"),
    music = host.music ?? gameAudioMusicPlayer();

  let kinds: readonly DefinitionKindRow[] = [],
    trouble = "",
    closed = false;
  const rows = new Map<StoryKind, readonly DefinitionRow[]>();
  let work: Work | undefined,
    detail: DefinitionDetail | undefined,
    selection: StorySelection = { kind: "story" },
    ruleIndex = 0,
    boardMode = false,
    boardFilter: StoryBoardFilter = "all",
    boardSelected: string | undefined,
    saving = false,
    saveTimer: ReturnType<typeof setTimeout> | undefined,
    savedAt = 0,
    notSaved = "";

  // Try-out & music preview state
  let preset: PlayerPreset = PLAYER_PRESETS[0]!,
    speakerId = "",
    previewTrack = "",
    dialogueTryout: ReturnType<typeof createDialogueTryout> | undefined,
    questTryout: ReturnType<typeof createQuestTryout> | undefined,
    behaviourTryout: ReturnType<typeof createBehaviourTryout> | undefined;

  const stopPreviewMusic = () => {
    if (!previewTrack) return;
    previewTrack = "";
    music.stopMusic();
  };
  const togglePreviewMusic = (trackId: string) => {
    if (!trackId) return;
    if (previewTrack === trackId) {
      stopPreviewMusic();
    } else {
      music.playMusic(trackId);
      previewTrack = trackId;
    }
    ui.invalidate();
  };

  const portrait = createTalkPortrait({
    look: () =>
      npcProfile(speakerId)?.look ?? npcProfile("keystone.general")!.look,
    still: host.still ?? (() => ui.still()),
    changed: () => ui.invalidate(),
  });
  const talkWindow = createTalkWindow(
    () => dialogueTryout?.view(),
    {
      choose: (n) => {
        dialogueTryout?.choose(n);
        ui.invalidate();
      },
      leave: () => {
        dialogueTryout?.leave();
        dialogueTryout = undefined;
        portrait.dispose();
        ui.invalidate();
      },
    },
    { portrait: portrait.source },
  );

  let asking:
    | {
        title: string;
        lines: string[];
        warnings: string[];
        accept: string;
        run: () => Promise<void>;
        pending?: boolean;
        blocked?: string;
      }
    | undefined;
  let naming_: { kind: StoryKind; value: string } | undefined;

  const operation = () => `dev-${crypto.randomUUID()}`;
  const may = (kind: StoryKind, capability: DefinitionCapability) =>
    !!kinds.find((k) => k.kind === kind)?.may.includes(capability);
  const rowOf = (kind = work?.kind, id = work?.id) =>
    kind && id ? rows.get(kind)?.find((r) => r.id === id) : undefined;

  // ------------------------------------------------------------ local draft cache
  const kept = (): Record<string, StoryValue> => {
    try {
      return JSON.parse(host.storage?.getItem(KEPT) ?? "{}");
    } catch {
      return {};
    }
  };
  const keep = (w: Work, value: StoryValue | undefined) => {
    const all = kept(),
      key = `${w.kind}:${w.id}`;
    if (value) all[key] = value;
    else delete all[key];
    try {
      host.storage?.setItem(KEPT, JSON.stringify(all));
    } catch {
      // Server keeps valid drafts.
    }
  };

  // ------------------------------------------------------------ loading
  const load = async (kind: StoryKind) => {
    try {
      const got = await host.ask<DefinitionRow[]>((c) =>
        c.definitions({ kind }),
      );
      if (got) rows.set(kind, got);
      if (got && kind === "quest")
        setQuestOptions(
          new Map(
            got.flatMap((r) => {
              const quest = parseStory(r.draft) ?? parseStory(r.published);
              return quest ? [[r.id, quest as Quest] as const] : [];
            }),
          ),
        );
      trouble = "";
    } catch (error) {
      trouble = words(error);
    }
    ui.invalidate();
  };
  const loadAll = async () => {
    try {
      const all = await host.ask<DefinitionKindRow[]>((c) =>
        c.definitionKinds(),
      );
      if (all)
        kinds = all.filter((k) =>
          (STORY_KINDS as readonly string[]).includes(k.kind),
        );
      trouble = "";
    } catch (error) {
      trouble = words(error);
    }
    await Promise.all(kinds.map((k) => load(k.kind as StoryKind)));
    if (!work) {
      for (const kind of STORY_KINDS) {
        const first = rows.get(kind)?.[0];
        if (first) {
          selectStory(kind, first.id);
          break;
        }
      }
    }
    ui.invalidate();
  };
  const loadDetail = async () => {
    const mine = work;
    if (!mine) return;
    try {
      const got = await host.ask<DefinitionDetail>((c) =>
        c.definition({ kind: mine.kind, id: mine.id }),
      );
      if (work === mine) detail = got;
    } catch {
      // A brand-new draft has no past revisions yet.
    }
    ui.invalidate();
  };

  const stopTryout = () => {
    dialogueTryout = undefined;
    questTryout = undefined;
    behaviourTryout = undefined;
    stopPreviewMusic();
    portrait.dispose();
  };

  const selectStory = (kind: StoryKind, id: string, start?: StoryValue) => {
    boardMode = false;
    if (work?.kind === kind && work.id === id && !start) {
      ui.invalidate();
      return;
    }
    void saveNow();
    stopTryout();
    detail = undefined;
    notSaved = "";
    const row = rowOf(kind, id);
    const value =
      kept()[`${kind}:${id}`] ??
      start ??
      parseStory(row?.draft) ??
      parseStory(row?.published);
    work = value ? { kind, id, value, before: [], after: [] } : undefined;
    if (work?.kind === "dialogue") {
      const firstNode = Object.keys((work.value as Dialogue).nodes)[0];
      selection = firstNode
        ? { kind: "node", nodeId: firstNode }
        : { kind: "story" };
      speakerId = speakerCandidates(work.value as Dialogue)[0]?.value ?? "";
    } else if (work?.kind === "quest") {
      selection = { kind: "story" };
    } else if (work?.kind === "behaviour") {
      const rx = work.value as Behaviour;
      selection = rx.states[rx.start]
        ? { kind: "state", stateId: rx.start }
        : { kind: "story" };
      ruleIndex = 0;
    } else {
      selection = { kind: "story" };
    }
    void loadDetail();
    ui.invalidate();
  };

  /** Live snapshot of all loaded stories with the current active draft overlaid. */
  const allStories = (): StoryCollection => {
    const dialogues = new Map<string, Dialogue>();
    const quests = new Map<string, Quest>();
    const behaviours = new Map<string, Behaviour>();
    const local = kept();
    for (const kind of STORY_KINDS) {
      for (const r of rows.get(kind) ?? []) {
        const val =
          work?.kind === kind && work.id === r.id
            ? work.value
            : (local[`${kind}:${r.id}`] ??
              parseStory(r.draft) ??
              parseStory(r.published));
        if (!val) continue;
        if (kind === "dialogue") dialogues.set(r.id, val as Dialogue);
        else if (kind === "quest") quests.set(r.id, val as Quest);
        else behaviours.set(r.id, val as Behaviour);
      }
    }
    if (work) {
      if (work.kind === "dialogue")
        dialogues.set(work.id, work.value as Dialogue);
      else if (work.kind === "quest") quests.set(work.id, work.value as Quest);
      else behaviours.set(work.id, work.value as Behaviour);
    }
    return { dialogues, quests, behaviours };
  };

  const openStoryAt = (
    kind: StoryKind,
    id: string,
    focus?: { readonly nodeId?: string; readonly choiceId?: string },
  ) => {
    selectStory(kind, id);
    if (focus?.nodeId && work?.kind === kind && work.id === id) {
      if (kind === "dialogue") {
        const d = work.value as Dialogue;
        if (Object.hasOwn(d.nodes, focus.nodeId)) {
          selection =
            focus.choiceId &&
            d.nodes[focus.nodeId]?.choices.some((c) => c.id === focus.choiceId)
              ? {
                  kind: "choice",
                  nodeId: focus.nodeId,
                  choiceId: focus.choiceId,
                }
              : { kind: "node", nodeId: focus.nodeId };
        }
      } else if (kind === "behaviour") {
        const b = work.value as Behaviour;
        if (Object.hasOwn(b.states, focus.nodeId)) {
          selection = { kind: "state", stateId: focus.nodeId };
          ruleIndex = 0;
        }
      } else if (kind === "quest") {
        const q = work.value as Quest;
        if (!isJobQuest(q)) {
          const idx = q.steps.findIndex((s) => s.id === focus.nodeId);
          if (idx >= 0) selection = { kind: "step", index: idx };
        }
      }
    }
    view.resetView();
    ui.invalidate();
  };

  const openBoard = (focusKey?: string) => {
    void saveNow();
    stopTryout();
    boardMode = true;
    if (focusKey) boardSelected = focusKey;
    else if (!boardSelected && work) boardSelected = `${work.kind}:${work.id}`;
    view.resetView();
    ui.invalidate();
  };

  const jumpToIssue = (issue: StoryAuditIssue) => {
    openStoryAt(issue.kind, issue.id, { nodeId: issue.nodeId });
  };

  const usedByLinks = (
    stories: StoryCollection,
    kind: StoryKind,
    id: string,
  ): StoryLinkRow[] =>
    storyUsedBy(stories, { kind, id }).map((ref, i) => {
      const badge = storyLinkRoleBadge(ref.role);
      const roleText = storyLinkRoleLabel(ref.role, ref.direction);
      const where = ref.nodeId ? `${roleText} · ${ref.nodeId}` : roleText;
      return {
        id: `${i}-${ref.direction}-${ref.kind}-${ref.id}-${ref.role}`,
        label: nameText(ref.name),
        detail: ref.reachable ? where : `${where} (unreachable)`,
        badge: badge.label,
        tone: ref.reachable ? badge.tone : "warning",
        icon:
          ref.kind === "dialogue"
            ? "chat"
            : ref.kind === "quest"
              ? "task-list"
              : "siren",
        press: () =>
          openStoryAt(ref.kind, ref.id, {
            nodeId: ref.nodeId,
            choiceId: ref.choiceId,
          }),
      };
    });

  // ------------------------------------------------------------ saving & undo
  const stored = () => {
    const row = rowOf();
    return row?.draft ?? row?.published;
  };
  const unsaved = () => !!work && stableStringify(work.value) !== stored();
  const problems = (w = work): RuleIssue[] =>
    w ? validateStory(w.kind, w.value) : [];

  const saveNow = async () => {
    clearTimeout(saveTimer);
    const w = work;
    if (!w || saving || !unsaved() || !may(w.kind, "definition.write")) return;
    const checked = validateDefinition(w.kind, w.id, w.value);
    if (!checked.ok) return;
    const row = rowOf(w.kind, w.id);
    const back = !!row?.draft && checked.canonical === row.published;
    saving = true;
    ui.invalidate();
    try {
      await host.ask(async (c) => {
        const named = {
          kind: w.kind,
          definitionId: w.id,
          operationId: operation(),
          expectedRevision: BigInt(row?.revision ?? 0),
        };
        await (back
          ? c.discardDefinition(named)
          : c.saveDefinition({ ...named, payloadJson: checked.canonical }));
        return "null";
      });
      notSaved = "";
      savedAt = performance.now();
      if (stableStringify(w.value) === checked.canonical) keep(w, undefined);
      await load(w.kind);
    } catch (error) {
      notSaved = words(error);
      await load(w.kind);
    } finally {
      saving = false;
    }
    if (!notSaved && work === w && unsaved()) saveSoon();
    ui.invalidate();
  };
  const saveSoon = () => {
    clearTimeout(saveTimer);
    if (!closed) saveTimer = setTimeout(() => void saveNow(), SAVE_MS);
  };
  const put = (value: StoryValue) => {
    if (!work) return;
    work.value = value;
    keep(work, value);
    saveSoon();
    ui.invalidate();
  };
  const change = (value: StoryValue, label: string) => {
    if (!work || stableStringify(value) === stableStringify(work.value)) return;
    work.before.push({ value: work.value, label });
    work.after.length = 0;
    put(value);
  };
  const step = (from: Work["before"], to: Work["before"]) => {
    const last = from.at(-1);
    return (
      last && {
        label: last.label,
        run: () => {
          if (!work || !from.pop()) return;
          to.push({ value: work.value, label: last.label });
          put(last.value);
        },
      }
    );
  };

  // ------------------------------------------------------------ review, publish, discard, revisions
  const agree = (next: NonNullable<typeof asking>) => {
    asking = next;
    review.open();
    ui.invalidate();
  };
  const settle = async () => {
    const mine = asking;
    if (!mine || mine.pending) return;
    mine.pending = true;
    ui.invalidate();
    try {
      await mine.run();
      asking = undefined;
      review.close();
    } catch (error) {
      mine.pending = false;
      mine.blocked = words(error);
    }
    ui.invalidate();
  };
  const differences = () => {
    const row = rowOf();
    return work
      ? storyDifferences(work.kind, parseStory(row?.published), work.value)
      : [];
  };
  const publish = () => {
    const w = work,
      row = rowOf();
    if (!w || !row) return;
    const diff = differences();
    agree({
      title: `Publish ${w.value.name}, revision ${row.latest + 1}?`,
      lines: [
        ...diff.map(
          (d) =>
            `${d.label}: ${d.before ?? "nothing"} → ${d.after ?? "nothing"}`,
        ),
        w.kind === "dialogue"
          ? "New talks follow this revision; active talks finish cleanly on the revision they started with."
          : w.kind === "quest"
            ? "New quest accepts follow this revision; players already mid-quest finish the revision they started."
            : "Stations follow this revision immediately on the next step.",
      ],
      warnings: [
        "A published revision cannot be edited, only followed by another.",
      ],
      accept: `Publish revision ${row.latest + 1}`,
      run: async () => {
        await saveNow();
        const now = rowOf(w.kind, w.id);
        if (!now?.draftSha256) throw Error(notSaved || "There is no draft");
        await host.ask(async (c) => {
          await c.publishDefinition({
            kind: w.kind,
            definitionId: w.id,
            operationId: operation(),
            expectedRevision: BigInt(now.revision),
            expectedDraftSha256: now.draftSha256!,
          });
          return "null";
        });
        w.before.length = w.after.length = 0;
        await load(w.kind);
        await loadDetail();
      },
    });
  };
  const discard = () => {
    const w = work,
      row = rowOf();
    if (!w || !row) return;
    agree({
      title: `Throw away the draft of ${w.value.name}?`,
      lines: [
        row.published
          ? row.current
            ? `It returns to revision ${row.current}.`
            : "It returns to the game's authored version."
          : "It was never published, so it is gone.",
      ],
      warnings: [],
      accept: "Throw it away",
      run: async () => {
        clearTimeout(saveTimer);
        const now = rowOf(w.kind, w.id);
        if (now?.draft)
          await host.ask(async (c) => {
            await c.discardDefinition({
              kind: w.kind,
              definitionId: w.id,
              operationId: operation(),
              expectedRevision: BigInt(now.revision),
            });
            return "null";
          });
        keep(w, undefined);
        await load(w.kind);
        const left = rowOf(w.kind, w.id);
        work = undefined;
        if (left) selectStory(w.kind, w.id);
      },
    });
  };
  const retire = (revision: number) => {
    const w = work,
      row = rowOf();
    if (!w || !row) return;
    agree({
      title: `Retire revision ${revision} of ${w.value.name}?`,
      lines: [
        revision === row.current
          ? "The game falls back to the newest remaining revision or the authored default."
          : "Nothing new follows it.",
      ],
      warnings: ["It cannot be brought back, only published again."],
      accept: `Retire revision ${revision}`,
      run: async () => {
        await saveNow();
        await host.ask(async (c) => {
          await c.retireDefinition({
            kind: w.kind,
            definitionId: w.id,
            operationId: operation(),
            expectedRevision: BigInt(rowOf(w.kind, w.id)?.revision ?? 0),
            revision: BigInt(revision),
          });
          return "null";
        });
        await load(w.kind);
        await loadDetail();
      },
    });
  };
  const revisions = () => {
    const w = work,
      past = detail?.past ?? [];
    if (!w) return;
    const meta = (p: DefinitionDetail["past"][number]) =>
      [
        p.by && `by ${p.by}`,
        Number(p.micros) &&
          new Date(Number(p.micros) / 1000).toLocaleDateString(undefined, {
            day: "numeric",
            month: "short",
            year: "numeric",
          }),
        p.retired && "retired",
      ]
        .filter(Boolean)
        .join(" · ");
    host.choose("Which revision?", [
      ...(may(w.kind, "definition.write")
        ? past.map((p) => ({
            id: `use-${p.revision}`,
            label:
              p.revision === 0
                ? "Restore authored version"
                : `Take values of revision ${p.revision}`,
            detail: meta(p),
            group: "Into the draft",
            icon: iconPainter("history"),
            run: () =>
              change(
                parseStory(p.payload)!,
                p.revision === 0
                  ? "Authored version"
                  : `Revision ${p.revision}`,
              ),
          }))
        : []),
      ...(may(w.kind, "definition.publish") && rowOf()?.revision !== "0"
        ? past
            .filter(
              (p) =>
                p.revision > 0 &&
                !p.retired &&
                !retireBlocker(
                  w.kind,
                  w.id,
                  past
                    .filter((q) => q.revision > 0)
                    .map((q) => ({
                      revision: BigInt(q.revision),
                      status: q.retired ? "retired" : "published",
                    })),
                  BigInt(p.revision),
                ),
            )
            .map((p) => ({
              id: `retire-${p.revision}`,
              label: `Retire revision ${p.revision}`,
              detail: meta(p),
              group: "For good",
              icon: iconPainter("remove"),
              run: () => retire(p.revision),
            }))
        : []),
    ]);
  };
  const askNew = () => {
    const writable = STORY_KINDS.filter((k) => may(k, "definition.write"));
    if (writable.length === 1) {
      naming_ = { kind: writable[0]!, value: "" };
      naming.open();
      return ui.invalidate();
    }
    host.choose(
      "Make a new conversation, quest, or reaction",
      writable.map((k) => ({
        id: `new-${k}`,
        label:
          k === "dialogue"
            ? "New conversation"
            : k === "quest"
              ? "New quest"
              : "New reaction",
        detail:
          k === "dialogue"
            ? "Lines, choices, conditions and actions"
            : k === "quest"
              ? "Ordered steps, conditions, music and reward"
              : "States, signals, conditions and actions",
        group: "Stories",
        icon: iconPainter(
          k === "dialogue" ? "chat" : k === "quest" ? "task-list" : "siren",
        ),
        run: () => {
          naming_ = { kind: k, value: "" };
          naming.open();
          ui.invalidate();
        },
      })),
    );
  };

  // ------------------------------------------------------------ dialogue mutations
  const uniqueKey = (
    existing: Readonly<Record<string, unknown>>,
    base: string,
  ) => {
    if (!Object.hasOwn(existing, base)) return base;
    for (let n = 2; n < 200; n++) {
      const id = `${base}-${n}`;
      if (!Object.hasOwn(existing, id)) return id;
    }
    return `${base}-${Date.now() % 1000}`;
  };
  const addLine = () => {
    if (!work || work.kind !== "dialogue") return;
    const d = work.value as Dialogue;
    const id = uniqueKey(d.nodes, "line");
    const auto = autoLayoutDialogue(d);
    let minY = 0;
    for (const key of Object.keys(d.nodes)) {
      const y = d.nodes[key]?.editor?.y ?? auto.get(key)?.y ?? 0;
      if (y < minY) minY = y;
    }
    const next: Dialogue = {
      ...d,
      nodes: {
        ...d.nodes,
        [id]: {
          text: "Hello, {player}.",
          choices: [
            { id: "bye", kind: "leave", text: "Goodbye.", go: TALK_END },
          ],
          editor: { x: 0, y: minY - 150 },
        },
      },
    };
    change(next, `Add line ${id}`);
    selection = { kind: "node", nodeId: id };
  };
  const addChoice = () => {
    if (!work || work.kind !== "dialogue") return;
    const d = work.value as Dialogue;
    const targetNode =
      selection.kind === "node"
        ? selection.nodeId
        : selection.kind === "choice"
          ? selection.nodeId
          : Object.keys(d.nodes)[0];
    if (!targetNode || !d.nodes[targetNode]) return;
    const node = d.nodes[targetNode]!;
    const used = new Set(node.choices.map((c) => c.id));
    let cid = "reply";
    for (let n = 2; used.has(cid); n++) cid = `reply-${n}`;
    const choice: DialogueChoice = {
      id: cid,
      kind: "say",
      text: "Tell me more.",
      go: TALK_END,
    };
    const next: Dialogue = {
      ...d,
      nodes: {
        ...d.nodes,
        [targetNode]: { ...node, choices: [...node.choices, choice] },
      },
    };
    change(next, `Add choice ${cid}`);
    selection = { kind: "choice", nodeId: targetNode, choiceId: cid };
  };
  const addOpening = () => {
    if (!work || work.kind !== "dialogue") return;
    const d = work.value as Dialogue;
    const first = Object.keys(d.nodes)[0] ?? "hello";
    const insertAt = Math.max(0, d.entries.length - 1);
    const entries = [...d.entries];
    entries.splice(insertAt, 0, {
      when: { is: "remembers", key: "met" },
      go: first,
    });
    change({ ...d, entries }, "Add opening");
    selection = { kind: "entry", index: insertAt };
  };

  // ------------------------------------------------------------ quest mutations
  const addQuestStep = () => {
    if (!work || work.kind !== "quest") return;
    const q = work.value as Quest;
    if (isJobQuest(q)) return;
    const used = new Set(q.steps.map((s) => s.id));
    let id = "step-1";
    for (let n = 1; used.has(id); n++) id = `step-${n}`;
    // Keep any existing `bring` step last as required by quest rules.
    const bringIdx = q.steps.findIndex((s) => s.kind === "bring");
    const insertAt = bringIdx >= 0 ? bringIdx : q.steps.length;
    const nextSteps = [...q.steps];
    nextSteps.splice(insertAt, 0, defaultQuestStep(id, "visit"));
    change({ ...q, steps: nextSteps }, `Add step ${id}`);
    selection = { kind: "step", index: insertAt };
  };
  const moveQuestStep = (index: number, delta: -1 | 1) => {
    if (!work || work.kind !== "quest") return;
    const q = work.value as Quest;
    if (isJobQuest(q)) return;
    const target = index + delta;
    if (target < 0 || target >= q.steps.length) return;
    const nextSteps = [...q.steps];
    const [moved] = nextSteps.splice(index, 1);
    nextSteps.splice(target, 0, moved!);
    change({ ...q, steps: nextSteps }, `Reorder step ${moved!.id}`);
    selection = { kind: "step", index: target };
  };

  // ------------------------------------------------------------ behaviour mutations
  const addState = () => {
    if (!work || work.kind !== "behaviour") return;
    const b = work.value as Behaviour;
    const id = uniqueKey(b.states, "state");
    const auto = autoLayoutBehaviour(b);
    let maxX = 0;
    for (const k of Object.keys(b.states)) {
      const x = b.states[k]?.editor?.x ?? auto.get(k)?.x ?? 0;
      if (x > maxX) maxX = x;
    }
    const next: Behaviour = {
      ...b,
      states: {
        ...b.states,
        [id]: { rules: [], editor: { x: maxX + 290, y: 0 } },
      },
    };
    change(next, `Add state ${id}`);
    selection = { kind: "state", stateId: id };
    ruleIndex = 0;
  };
  const addRule = () => {
    if (!work || work.kind !== "behaviour") return;
    const b = work.value as Behaviour;
    const sid =
      selection.kind === "state" || selection.kind === "rule"
        ? selection.stateId
        : b.start;
    const st = b.states[sid];
    if (!st) return;
    const rule: BehaviourRule = { on: SIGNALS[0].id, go: b.start };
    const next: Behaviour = {
      ...b,
      states: {
        ...b.states,
        [sid]: { ...st, rules: [...st.rules, rule] },
      },
    };
    change(next, `Add rule to ${sid}`);
    selection = { kind: "state", stateId: sid };
    ruleIndex = st.rules.length;
  };

  // ------------------------------------------------------------ try-out controls
  const startDialogueTryout = () => {
    if (!work || work.kind !== "dialogue") return;
    const d = work.value as Dialogue;
    const candidates = speakerCandidates(d);
    if (!candidates.some((c) => c.value === speakerId))
      speakerId = candidates[0]?.value ?? "";
    dialogueTryout = createDialogueTryout(d, speakerId, preset);
    ui.invalidate();
  };
  const startQuestTryout = () => {
    if (!work || work.kind !== "quest") return;
    stopPreviewMusic();
    questTryout = createQuestTryout(work.value as Quest, preset);
    ui.invalidate();
  };
  const startBehaviourTryout = () => {
    if (!work || work.kind !== "behaviour") return;
    behaviourTryout = createBehaviourTryout(work.value as Behaviour, preset);
    ui.invalidate();
  };

  const tryoutBar = (): StoryTryoutBar | undefined => {
    if (!work) return undefined;
    if (work.kind === "dialogue" && dialogueTryout) {
      const candidates = speakerCandidates(work.value as Dialogue);
      const speakerLabel =
        candidates.find((c) => c.value === speakerId)?.label ?? "Speaker";
      return {
        title: "Player",
        chips: PLAYER_PRESETS.map((p) => ({
          id: p.id,
          label: p.label,
          selected: preset.id === p.id,
          press: () => {
            preset = p;
            startDialogueTryout();
          },
        })),
        actions: [
          ...(candidates.length > 1
            ? [
                {
                  id: "speaker",
                  label: speakerLabel.split(" (")[0]!,
                  icon: "user" as const,
                  press: () =>
                    host.choose(
                      "Who is talking?",
                      candidates.map((c) => ({
                        id: `spk-${c.value}`,
                        label: c.label,
                        group: "Approved speakers",
                        icon: iconPainter("user"),
                        run: () => {
                          speakerId = c.value;
                          startDialogueTryout();
                        },
                      })),
                    ),
                },
              ]
            : []),
          {
            id: "restart",
            label: "Restart",
            icon: "history" as const,
            press: startDialogueTryout,
          },
        ],
        close: () => {
          stopTryout();
          ui.invalidate();
        },
      };
    }
    if (work.kind === "quest" && questTryout) {
      const qt = questTryout;
      const track = qt.activeMusic;
      return {
        title: `Quest: ${qt.state}`,
        chips: PLAYER_PRESETS.map((p) => ({
          id: p.id,
          label: p.label,
          selected: preset.id === p.id,
          press: () => {
            preset = p;
            startQuestTryout();
          },
        })),
        actions: [
          ...(qt.state === "free" || qt.state === "locked"
            ? [
                {
                  id: "take",
                  label: "Start quest",
                  icon: "task-list" as const,
                  tone: "primary" as const,
                  press: () => {
                    qt.take();
                    ui.invalidate();
                  },
                },
              ]
            : []),
          ...(qt.state === "active"
            ? [
                {
                  id: "step",
                  label: "Do step",
                  icon: "check" as const,
                  tone: "success" as const,
                  press: () => {
                    qt.advanceStep();
                    ui.invalidate();
                  },
                },
              ]
            : []),
          ...(qt.state === "ready"
            ? [
                {
                  id: "handin",
                  label: "Hand in",
                  icon: "gift" as const,
                  tone: "warning" as const,
                  press: () => {
                    qt.handIn();
                    ui.invalidate();
                  },
                },
              ]
            : []),
          ...(track
            ? [
                {
                  id: "music",
                  label: previewTrack === track ? "Stop music" : "Play music",
                  icon: (previewTrack === track ? "volume" : "music") as
                    "volume" | "music",
                  selected: previewTrack === track,
                  press: () => togglePreviewMusic(track),
                },
              ]
            : []),
          {
            id: "restart",
            label: "Reset",
            icon: "history" as const,
            press: startQuestTryout,
          },
        ],
        close: () => {
          stopTryout();
          ui.invalidate();
        },
      };
    }
    if (work.kind === "behaviour" && behaviourTryout) {
      return {
        title: `State: ${behaviourTryout.state}`,
        chips: PLAYER_PRESETS.map((p) => ({
          id: p.id,
          label: p.label,
          selected: preset.id === p.id,
          press: () => {
            preset = p;
            startBehaviourTryout();
          },
        })),
        actions: [
          ...SIGNALS.map((s) => ({
            id: `sig-${s.id}`,
            label: s.id,
            icon: "siren" as const,
            press: () => {
              behaviourTryout?.signal(s.id);
              ui.invalidate();
            },
          })),
          {
            id: "wait-5",
            label: "+5s",
            icon: "clock" as const,
            press: () => {
              behaviourTryout?.advance(5);
              ui.invalidate();
            },
          },
          {
            id: "restart",
            label: "Reset",
            icon: "history" as const,
            press: startBehaviourTryout,
          },
        ],
        close: () => {
          stopTryout();
          ui.invalidate();
        },
      };
    }
    return undefined;
  };

  // ------------------------------------------------------------ inspector groups
  const buildForm = (
    issues: readonly RuleIssue[],
  ): StoryFormProps | undefined => {
    if (!work) return undefined;
    const w = work,
      row = rowOf(),
      writable = may(w.kind, "definition.write"),
      cat = storyCatalogues(),
      tracks = musicOptions(music.listMusic()),
      diff = differences(),
      drafted = !!row?.draft || unsaved(),
      blocker = publishBlocker(w.kind);

    const err = (path: string) =>
      issues.find((i) => i.path === path || i.path.startsWith(path + "."))
        ?.message;
    const edit = writable ? change : undefined;

    let title = nameText(w.value.name || w.id),
      detailText =
        w.kind === "dialogue"
          ? "Conversation"
          : w.kind === "quest"
            ? "Quest"
            : "Reaction",
      icon: StoryFormProps["icon"] =
        w.kind === "dialogue"
          ? "chat"
          : w.kind === "quest"
            ? "task-list"
            : "siren",
      tools: ToolbarItem[] = [],
      groups: PropertyGroup[] = [];

    if (w.kind === "dialogue") {
      const d = w.value as Dialogue;
      const nodeOptions = Object.keys(d.nodes).map((id) => ({
        value: id,
        label: id,
      }));
      const goOptions = [
        ...nodeOptions,
        { value: TALK_END, label: "End the talk" },
      ];

      if (selection.kind === "entry" && d.entries[selection.index]) {
        const idx = selection.index,
          entry = d.entries[idx]!;
        title = `Opening ${idx + 1}`;
        detailText = "Opening";
        icon = "flag";
        const updateEntry = (patch: Partial<typeof entry>, label: string) => {
          const next = { ...entry, ...patch };
          if (next.when === undefined) delete (next as { when?: unknown }).when;
          if (!next.quiet) delete (next as { quiet?: unknown }).quiet;
          edit?.(
            { ...d, entries: d.entries.map((e, i) => (i === idx ? next : e)) },
            label,
          );
        };
        tools = [
          {
            id: "overview",
            label: "Story details",
            icon: iconPainter("book"),
            text: true,
            action: () => {
              selection = { kind: "story" };
              ui.invalidate();
            },
          },
          ...(writable && d.entries.length > 1
            ? [
                {
                  id: "del-entry",
                  label: "Delete",
                  icon: iconPainter("trash"),
                  danger: true,
                  action: () => {
                    edit?.(
                      { ...d, entries: d.entries.filter((_, i) => i !== idx) },
                      "Remove opening",
                    );
                    selection = { kind: "story" };
                  },
                },
              ]
            : []),
        ];
        groups = [
          {
            id: "entry-go",
            title: "Opens at",
            fields: [
              {
                id: "entry-target",
                label: "First line",
                kind: "choice",
                value: entry.go,
                options: nodeOptions,
                disabled: !writable,
                invalid: err(`entries.${idx}.go`),
                onChange: (go) => updateEntry({ go }, "Change opening target"),
              },
              {
                id: "entry-quiet",
                label: "Open shop first",
                kind: "toggle",
                value: !!entry.quiet,
                disabled: !writable,
                invalid: err(`entries.${idx}.quiet`),
                onChange: (quiet) =>
                  updateEntry({ quiet }, "Toggle shop first"),
              },
            ],
          },
          {
            id: "entry-when",
            title: "Only if",
            fields: conditionFields({
              prefix: `entry-${idx}-when`,
              condition: entry.when,
              issues,
              path: `entries.${idx}.when`,
              onChange: edit
                ? (when, label) => updateEntry({ when }, label)
                : undefined,
            }),
          },
        ];
      } else if (selection.kind === "node" && d.nodes[selection.nodeId]) {
        const nid = selection.nodeId,
          node = d.nodes[nid]!;
        title = nid;
        detailText = "Line";
        icon = "chat";
        const updateNode = (patch: Partial<DialogueNode>, label: string) => {
          const next = { ...node, ...patch };
          if (!next.mood || next.mood === "neutral")
            delete (next as { mood?: unknown }).mood;
          if (!next.do?.length) delete (next as { do?: unknown }).do;
          if (!next.quest) delete (next as { quest?: unknown }).quest;
          edit?.({ ...d, nodes: { ...d.nodes, [nid]: next } }, label);
        };
        tools = [
          ...(writable
            ? [
                {
                  id: "add-choice",
                  label: "Choice",
                  icon: iconPainter("add"),
                  text: true,
                  action: addChoice,
                },
              ]
            : []),
          {
            id: "overview",
            label: "Story details",
            icon: iconPainter("book"),
            text: true,
            action: () => {
              selection = { kind: "story" };
              ui.invalidate();
            },
          },
          ...(writable && Object.keys(d.nodes).length > 1
            ? [
                {
                  id: "del-node",
                  label: "Delete",
                  icon: iconPainter("trash"),
                  danger: true,
                  action: () => {
                    const { [nid]: _, ...rest } = d.nodes;
                    edit?.({ ...d, nodes: rest }, `Remove line ${nid}`);
                    selection = { kind: "story" };
                  },
                },
              ]
            : []),
        ];
        groups = [
          {
            id: "node-say",
            title: "They say",
            fields: [
              {
                id: `node-${nid}-text`,
                label: "Text",
                description:
                  "Links: {player}, {speaker}, {item:id}, {place:plan.room}, {person:id}, {faction:id}",
                kind: "text",
                max: 600,
                value: node.text,
                disabled: !writable,
                invalid: err(`nodes.${nid}.text`),
                onChange: (text) => updateNode({ text }, `Edit line ${nid}`),
              },
              {
                id: `node-${nid}-mood`,
                label: "Face",
                kind: "choice",
                value: node.mood ?? "neutral",
                options: MOOD_OPTIONS,
                disabled: !writable,
                invalid: err(`nodes.${nid}.mood`),
                onChange: (mood) =>
                  updateNode({ mood: mood as Mood }, `Change face of ${nid}`),
              },
            ],
          },
          actionListGroups({
            prefix: `node-${nid}-do`,
            title: "Then",
            actions: node.do,
            use: "request",
            allowShop: false,
            issues,
            path: `nodes.${nid}.do`,
            onChange: edit
              ? (next, label) => updateNode({ do: next }, label)
              : undefined,
          }),
          {
            id: "node-choices",
            title: `Answers (${node.choices.length})`,
            fields: node.choices.map((c, ci) => ({
              id: `node-${nid}-c-${ci}`,
              label: c.id,
              kind: "fact" as const,
              value: `${c.text} → ${c.go}`,
              invalid: err(`nodes.${nid}.choices.${ci}`),
            })),
          },
        ];
      } else if (
        selection.kind === "choice" &&
        d.nodes[selection.nodeId]?.choices.some(
          (c) => c.id === (selection as { choiceId: string }).choiceId,
        )
      ) {
        const { nodeId: nid, choiceId: cid } = selection;
        const node = d.nodes[nid]!;
        const ci = node.choices.findIndex((c) => c.id === cid);
        const choice = node.choices[ci]!;
        title = choice.text.slice(0, 26) || cid;
        detailText = `Choice of ${nid}`;
        icon = "chat";
        const updateChoice = (
          patch: Partial<DialogueChoice>,
          label: string,
        ) => {
          const next = { ...choice, ...patch };
          if (next.when === undefined) delete (next as { when?: unknown }).when;
          if (!next.locked) delete (next as { locked?: unknown }).locked;
          if (!next.hint) delete (next as { hint?: unknown }).hint;
          if (!next.hintText) delete (next as { hintText?: unknown }).hintText;
          if (!next.do?.length) delete (next as { do?: unknown }).do;
          const nextChoices = node.choices.map((c, i) => (i === ci ? next : c));
          edit?.(
            {
              ...d,
              nodes: { ...d.nodes, [nid]: { ...node, choices: nextChoices } },
            },
            label,
          );
        };
        tools = [
          {
            id: "back-node",
            label: `Line ${nid}`,
            icon: iconPainter("chat"),
            text: true,
            action: () => {
              selection = { kind: "node", nodeId: nid };
              ui.invalidate();
            },
          },
          ...(writable && node.choices.length > 1
            ? [
                {
                  id: "del-choice",
                  label: "Delete",
                  icon: iconPainter("trash"),
                  danger: true,
                  action: () => {
                    const nextChoices = node.choices.filter((_, i) => i !== ci);
                    edit?.(
                      {
                        ...d,
                        nodes: {
                          ...d.nodes,
                          [nid]: { ...node, choices: nextChoices },
                        },
                      },
                      `Remove choice ${cid}`,
                    );
                    selection = { kind: "node", nodeId: nid };
                  },
                },
              ]
            : []),
        ];
        groups = [
          {
            id: "choice-main",
            title: "Player answer",
            fields: [
              {
                id: `choice-${cid}-text`,
                label: "Text",
                kind: "text",
                max: 120,
                value: choice.text,
                disabled: !writable,
                invalid: err(`nodes.${nid}.choices.${ci}.text`),
                onChange: (text) => updateChoice({ text }, "Edit answer text"),
              },
              {
                id: `choice-${cid}-kind`,
                label: "Kind",
                kind: "choice",
                value: choice.kind,
                options: CHOICE_KIND_OPTIONS,
                disabled: !writable,
                invalid: err(`nodes.${nid}.choices.${ci}.kind`),
                onChange: (kind) =>
                  updateChoice(
                    { kind: kind as ChoiceKind },
                    "Change answer kind",
                  ),
              },
              {
                id: `choice-${cid}-go`,
                label: "Goes to",
                kind: "choice",
                value: choice.go,
                options: goOptions,
                disabled: !writable,
                invalid: err(`nodes.${nid}.choices.${ci}.go`),
                onChange: (go) => updateChoice({ go }, "Change answer target"),
              },
              {
                id: `choice-${cid}-hint`,
                label: "Hint",
                kind: "choice",
                value: choice.hint ?? "",
                options: HINT_OPTIONS,
                disabled: !writable,
                invalid: err(`nodes.${nid}.choices.${ci}.hint`),
                onChange: (hint) =>
                  updateChoice(
                    { hint: (hint || undefined) as Hint | undefined },
                    "Change hint",
                  ),
              },
              {
                id: `choice-${cid}-locked`,
                label: "Locked text",
                description:
                  "Shown greyed out while the condition does not hold.",
                kind: "text",
                max: 120,
                value: choice.locked ?? "",
                disabled: !writable,
                invalid: err(`nodes.${nid}.choices.${ci}.locked`),
                onChange: (locked) =>
                  updateChoice(
                    { locked: locked || undefined },
                    "Edit locked text",
                  ),
              },
            ],
          },
          {
            id: "choice-when",
            title: "Only if",
            fields: conditionFields({
              prefix: `choice-${nid}-${cid}-when`,
              condition: choice.when,
              issues,
              path: `nodes.${nid}.choices.${ci}.when`,
              onChange: edit
                ? (when, label) => updateChoice({ when }, label)
                : undefined,
            }),
          },
          actionListGroups({
            prefix: `choice-${nid}-${cid}-do`,
            title: "Then",
            actions: choice.do,
            use: "request",
            allowShop: choice.go === TALK_END,
            issues,
            path: `nodes.${nid}.choices.${ci}.do`,
            onChange: edit
              ? (next, label) => updateChoice({ do: next }, label)
              : undefined,
          }),
        ];
      } else {
        const peopleFields: PropertyField[] = [
          {
            id: "story-people-count",
            label: "Speakers",
            kind: "number",
            min: 1,
            max: 40,
            step: 1,
            value: d.people.length,
            disabled: !writable,
            invalid: err("people"),
            onChange: (n) => {
              const count = Math.max(1, Math.min(40, Math.round(n)));
              const next = Array.from({ length: count }, (_, i) =>
                i < d.people.length ? d.people[i]! : cat.people[0]!.value,
              );
              edit?.({ ...d, people: next }, "Change speakers");
            },
          },
          ...d.people.map((person, i): PropertyField => ({
            id: `story-person-${i}`,
            label: `Person ${i + 1}`,
            kind: "choice",
            value: person,
            options: cat.people,
            disabled: !writable,
            invalid: err(`people.${i}`),
            onChange: (nextId) =>
              edit?.(
                {
                  ...d,
                  people: d.people.map((p, idx) => (idx === i ? nextId : p)),
                },
                "Choose speaker",
              ),
          })),
        ];
        groups = [
          {
            id: "story-meta",
            title: "Conversation",
            fields: [
              {
                id: "story-name",
                label: "Name",
                kind: "text",
                max: 80,
                value: d.name,
                disabled: !writable,
                invalid: err("name"),
                onChange: (name) =>
                  edit?.({ ...d, name }, "Rename conversation"),
              },
              {
                id: "story-about",
                label: "About",
                kind: "text",
                max: 400,
                value: d.about ?? "",
                disabled: !writable,
                invalid: err("about"),
                onChange: (about) => {
                  const next = { ...d };
                  if (about) next.about = about;
                  else delete (next as { about?: unknown }).about;
                  edit?.(next, "Edit description");
                },
              },
              {
                id: "story-off",
                label: "Switched off",
                kind: "toggle",
                value: !!d.off,
                disabled: !writable,
                onChange: (off) => {
                  const next = { ...d };
                  if (off) next.off = true;
                  else delete (next as { off?: unknown }).off;
                  edit?.(next, off ? "Switch off" : "Switch on");
                },
              },
            ],
          },
          {
            id: "story-people",
            title: "Who talks like this",
            fields: peopleFields,
          },
        ];
      }
    } else if (w.kind === "quest") {
      const q = w.value as Quest;
      const musicTrackOpts = (current: string | undefined) =>
        current && !tracks.some((t) => t.value === current)
          ? [{ value: current, label: `${current} (unlisted)` }, ...tracks]
          : tracks;

      if (
        !isJobQuest(q) &&
        selection.kind === "step" &&
        q.steps[selection.index]
      ) {
        const idx = selection.index,
          st = q.steps[idx]!;
        title = `Step ${idx + 1}: ${st.id}`;
        detailText = `Step (${st.kind})`;
        icon =
          st.kind === "visit"
            ? "map-pin"
            : st.kind === "talk"
              ? "chat"
              : st.kind === "buy"
                ? "store"
                : "package";

        const replaceStep = (nextStep: QuestStep, label: string) =>
          edit?.(
            { ...q, steps: q.steps.map((s, i) => (i === idx ? nextStep : s)) },
            label,
          );

        tools = [
          {
            id: "quest-overview",
            label: "Quest",
            icon: iconPainter("task-list"),
            text: true,
            action: () => {
              selection = { kind: "story" };
              ui.invalidate();
            },
          },
          ...(writable && idx > 0
            ? [
                {
                  id: "step-up",
                  label: "Move up",
                  icon: iconPainter("arrow-up"),
                  action: () => moveQuestStep(idx, -1),
                },
              ]
            : []),
          ...(writable && idx < q.steps.length - 1
            ? [
                {
                  id: "step-down",
                  label: "Move down",
                  icon: iconPainter("arrow-down"),
                  action: () => moveQuestStep(idx, 1),
                },
              ]
            : []),
          ...(st.music
            ? [
                {
                  id: "step-music-play",
                  label: previewTrack === st.music ? "Stop" : "Listen",
                  icon: iconPainter(
                    previewTrack === st.music ? "volume" : "music",
                  ),
                  text: true,
                  action: () => togglePreviewMusic(st.music!),
                },
              ]
            : []),
          ...(writable && q.steps.length > 1
            ? [
                {
                  id: "del-step",
                  label: "Delete",
                  icon: iconPainter("trash"),
                  danger: true,
                  action: () => {
                    edit?.(
                      { ...q, steps: q.steps.filter((_, i) => i !== idx) },
                      `Remove step ${st.id}`,
                    );
                    selection = { kind: "story" };
                  },
                },
              ]
            : []),
        ];

        const targetFields: PropertyField[] =
          st.kind === "visit"
            ? [
                {
                  id: `step-${idx}-place`,
                  label: "Place",
                  kind: "choice",
                  value: st.place,
                  options: cat.places,
                  disabled: !writable,
                  invalid: err(`steps.${idx}.place`),
                  onChange: (place) =>
                    replaceStep({ ...st, place }, "Change place"),
                },
              ]
            : st.kind === "talk"
              ? [
                  {
                    id: `step-${idx}-person`,
                    label: "Person",
                    kind: "choice",
                    value: st.person,
                    options: cat.concretePeople,
                    disabled: !writable,
                    invalid: err(`steps.${idx}.person`),
                    onChange: (person) =>
                      replaceStep({ ...st, person }, "Change person"),
                  },
                ]
              : [
                  {
                    id: `step-${idx}-item`,
                    label: "Item",
                    kind: "choice",
                    value: st.item,
                    options: cat.items,
                    disabled: !writable,
                    invalid: err(`steps.${idx}.item`),
                    onChange: (item) =>
                      replaceStep({ ...st, item }, "Change item"),
                  },
                  {
                    id: `step-${idx}-count`,
                    label: "How many",
                    kind: "number",
                    min: 1,
                    max: 99,
                    step: 1,
                    value: st.count,
                    disabled: !writable,
                    invalid: err(`steps.${idx}.count`),
                    onChange: (count) =>
                      replaceStep(
                        { ...st, count: Math.round(count) },
                        "Change count",
                      ),
                  },
                ];

        groups = [
          {
            id: `step-${idx}-main`,
            title: "Step",
            fields: [
              {
                id: `step-${idx}-id`,
                label: "Step ID",
                kind: "text",
                max: 40,
                value: st.id,
                disabled: !writable,
                invalid: err(`steps.${idx}.id`),
                onChange: (id) =>
                  replaceStep(
                    {
                      ...st,
                      id: id.toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
                    },
                    "Rename step ID",
                  ),
              },
              {
                id: `step-${idx}-kind`,
                label: "Kind",
                kind: "choice",
                value: st.kind,
                options: QUEST_STEP_KIND_OPTIONS,
                disabled: !writable,
                invalid: err(`steps.${idx}.kind`),
                onChange: (nextKind) => {
                  const fresh = defaultQuestStep(
                    st.id,
                    nextKind as QuestStep["kind"],
                  );
                  replaceStep(
                    {
                      ...fresh,
                      text: st.text,
                      ...(st.hidden ? { hidden: true } : {}),
                      ...(st.when ? { when: st.when } : {}),
                      ...(st.music ? { music: st.music } : {}),
                      ...(st.editor ? { editor: st.editor } : {}),
                    },
                    `Change step kind to ${nextKind}`,
                  );
                },
              },
              ...targetFields,
              {
                id: `step-${idx}-text`,
                label: "Text",
                kind: "text",
                max: 120,
                value: st.text,
                disabled: !writable,
                invalid: err(`steps.${idx}.text`),
                onChange: (text) =>
                  replaceStep({ ...st, text }, "Edit step text"),
              },
              {
                id: `step-${idx}-hidden`,
                label: "Hidden until reached",
                kind: "toggle",
                value: !!st.hidden,
                disabled: !writable,
                onChange: (hidden) => {
                  const next = { ...st };
                  if (hidden) (next as { hidden?: boolean }).hidden = true;
                  else delete (next as { hidden?: boolean }).hidden;
                  replaceStep(next, "Toggle hidden step");
                },
              },
              {
                id: `step-${idx}-music`,
                label: "Music track",
                kind: "choice",
                value: st.music ?? "",
                options: musicTrackOpts(st.music),
                disabled: !writable,
                invalid: err(`steps.${idx}.music`),
                onChange: (track) => {
                  const next = { ...st };
                  if (track) (next as { music?: string }).music = track;
                  else delete (next as { music?: string }).music;
                  replaceStep(next, "Change step music");
                },
              },
            ],
          },
          {
            id: `step-${idx}-when`,
            title: "Only if (step condition)",
            fields: conditionFields({
              prefix: `step-${idx}-when`,
              condition: st.when,
              issues,
              path: `steps.${idx}.when`,
              onChange: edit
                ? (when, label) => {
                    const next = { ...st };
                    if (when) (next as { when?: typeof when }).when = when;
                    else delete (next as { when?: unknown }).when;
                    replaceStep(next, label);
                  }
                : undefined,
            }),
          },
        ];
      } else if (!isJobQuest(q) && selection.kind === "reward") {
        title = "Reward";
        detailText = q.repeatMinutes
          ? `Repeatable (${q.repeatMinutes}m)`
          : "One-time reward";
        icon = "gift";
        const r = q.reward;
        const updateReward = (nextReward: QuestReward, label: string) =>
          edit?.({ ...q, reward: nextReward }, label);
        const items = r.items ?? [];

        tools = [
          {
            id: "quest-overview",
            label: "Quest details",
            icon: iconPainter("task-list"),
            text: true,
            action: () => {
              selection = { kind: "story" };
              ui.invalidate();
            },
          },
        ];

        const itemFields: PropertyField[] = [
          {
            id: "reward-items-count",
            label: "Reward items",
            kind: "number",
            min: 0,
            max: 6,
            step: 1,
            value: items.length,
            disabled: !writable,
            invalid: err("reward.items"),
            onChange: (n) => {
              const count = Math.max(0, Math.min(6, Math.round(n)));
              const nextItems = Array.from({ length: count }, (_, i) =>
                i < items.length
                  ? items[i]!
                  : { item: cat.items[0]?.value ?? "medkit", count: 1 },
              );
              const next = { ...r };
              if (nextItems.length) next.items = nextItems;
              else delete (next as { items?: unknown }).items;
              updateReward(next, "Change reward items");
            },
          },
          ...items.flatMap((entry, i): PropertyField[] => [
            {
              id: `reward-item-${i}-id`,
              label: `Item ${i + 1}`,
              kind: "choice",
              value: entry.item,
              options: cat.items,
              disabled: !writable,
              invalid: err(`reward.items.${i}.item`),
              onChange: (item) =>
                updateReward(
                  {
                    ...r,
                    items: items.map((e, idx) =>
                      idx === i ? { ...e, item } : e,
                    ),
                  },
                  "Change reward item",
                ),
            },
            {
              id: `reward-item-${i}-count`,
              label: `Item ${i + 1} count`,
              kind: "number",
              min: 1,
              max: 99,
              step: 1,
              value: entry.count,
              disabled: !writable,
              invalid: err(`reward.items.${i}.count`),
              onChange: (count) =>
                updateReward(
                  {
                    ...r,
                    items: items.map((e, idx) =>
                      idx === i ? { ...e, count: Math.round(count) } : e,
                    ),
                  },
                  "Change reward item count",
                ),
            },
          ]),
        ];

        groups = [
          {
            id: "reward-pay",
            title: "Payout",
            fields: [
              {
                id: "reward-credits",
                label: "Credits",
                kind: "text",
                max: 8,
                value: r.credits !== undefined ? String(r.credits) : "",
                disabled: !writable,
                invalid: err("reward.credits") ?? err("reward"),
                onChange: (typed) => {
                  const n = Number(typed);
                  const next = { ...r };
                  if (typed.trim() && Number.isFinite(n) && n > 0)
                    next.credits = Math.round(n);
                  else delete (next as { credits?: unknown }).credits;
                  updateReward(next, "Change credits reward");
                },
              },
              {
                id: "reward-xp",
                label: "Experience",
                kind: "text",
                max: 6,
                value: r.experience !== undefined ? String(r.experience) : "",
                disabled: !writable,
                invalid: err("reward.experience"),
                onChange: (typed) => {
                  const n = Number(typed);
                  const next = { ...r };
                  if (typed.trim() && Number.isFinite(n) && n > 0)
                    next.experience = Math.round(n);
                  else delete (next as { experience?: unknown }).experience;
                  updateReward(next, "Change experience reward");
                },
              },
              {
                id: "reward-chits-faction",
                label: "Chits faction",
                kind: "choice",
                value: r.chits?.faction ?? "",
                options: [{ value: "", label: "No chits" }, ...cat.factions],
                disabled: !writable,
                invalid: err("reward.chits.faction"),
                onChange: (faction) => {
                  const next = { ...r };
                  if (faction)
                    next.chits = {
                      faction,
                      amount: r.chits?.amount ?? 10,
                    };
                  else delete (next as { chits?: unknown }).chits;
                  updateReward(next, "Change chits faction");
                },
              },
              ...(r.chits
                ? [
                    {
                      id: "reward-chits-amount",
                      label: "Chits amount",
                      kind: "number" as const,
                      min: 1,
                      max: 500,
                      step: 1,
                      value: r.chits.amount,
                      disabled: !writable,
                      invalid: err("reward.chits.amount"),
                      onChange: (amount: number) =>
                        updateReward(
                          {
                            ...r,
                            chits: { ...r.chits!, amount: Math.round(amount) },
                          },
                          "Change chits amount",
                        ),
                    },
                  ]
                : []),
            ],
          },
          { id: "reward-items", title: "Items", fields: itemFields },
        ];
      } else {
        // Quest overview
        tools = [
          ...(!isJobQuest(q)
            ? [
                {
                  id: "edit-reward",
                  label: "Reward",
                  icon: iconPainter("gift"),
                  text: true,
                  action: () => {
                    selection = { kind: "reward" };
                    ui.invalidate();
                  },
                },
              ]
            : []),
          ...(q.music
            ? [
                {
                  id: "quest-music-play",
                  label: previewTrack === q.music ? "Stop" : "Listen",
                  icon: iconPainter(
                    previewTrack === q.music ? "volume" : "music",
                  ),
                  text: true,
                  action: () => togglePreviewMusic(q.music!),
                },
              ]
            : []),
        ];

        const baseFields: PropertyField[] = [
          {
            id: "quest-name",
            label: "Name",
            kind: "text",
            max: 60,
            value: q.name,
            disabled: !writable,
            invalid: err("name"),
            onChange: (name) => edit?.({ ...q, name }, "Rename quest"),
          },
          {
            id: "quest-summary",
            label: "Summary",
            description:
              "Shown to the player; supports {item:id}, {place:plan.room}, {person:id}, {faction:id}",
            kind: "text",
            max: 600,
            value: q.summary,
            disabled: !writable,
            invalid: err("summary"),
            onChange: (summary) => edit?.({ ...q, summary }, "Edit summary"),
          },
          {
            id: "quest-about",
            label: "Author note",
            kind: "text",
            max: 400,
            value: q.about ?? "",
            disabled: !writable,
            invalid: err("about"),
            onChange: (about) => {
              const next = { ...q };
              if (about) next.about = about;
              else delete (next as { about?: unknown }).about;
              edit?.(next, "Edit author note");
            },
          },
          {
            id: "quest-giver",
            label: "Giver",
            kind: "choice",
            value: q.giver,
            options: cat.concretePeople,
            disabled: !writable,
            invalid: err("giver"),
            onChange: (giver) => edit?.({ ...q, giver }, "Change giver"),
          },
          {
            id: "quest-level",
            label: "From level",
            kind: "number",
            min: 1,
            max: 100,
            step: 1,
            value: q.level,
            disabled: !writable || isJobQuest(q),
            invalid: err("level"),
            onChange: (level) =>
              edit?.({ ...q, level: Math.round(level) }, "Change level"),
          },
          {
            id: "quest-music",
            label: "Music track",
            kind: "choice",
            value: q.music ?? "",
            options: musicTrackOpts(q.music),
            disabled: !writable,
            invalid: err("music"),
            onChange: (track) => {
              const next = { ...q };
              if (track) (next as { music?: string }).music = track;
              else delete (next as { music?: string }).music;
              edit?.(next, "Change quest music");
            },
          },
          {
            id: "quest-off",
            label: "Switched off",
            kind: "toggle",
            value: !!q.off,
            disabled: !writable,
            onChange: (off) => {
              const next = { ...q };
              if (off) next.off = true;
              else delete (next as { off?: unknown }).off;
              edit?.(next, off ? "Switch off" : "Switch on");
            },
          },
        ];

        if (isJobQuest(q)) {
          groups = [
            {
              id: "quest-meta",
              title: "Counter job quest",
              fields: [
                ...baseFields,
                {
                  id: "quest-job",
                  label: "Station job",
                  kind: "choice",
                  value: q.job,
                  options: cat.jobs,
                  disabled: !writable,
                  invalid: err("job"),
                  onChange: (job) =>
                    edit?.({ ...q, job }, "Change counter job"),
                },
              ],
            },
          ];
        } else {
          groups = [
            {
              id: "quest-meta",
              title: "Quest",
              fields: [
                ...baseFields,
                {
                  id: "quest-repeat",
                  label: "Repeat after (min)",
                  description:
                    "Blank = once per character. Repeatable quests are checked by the money-loop guard (max 600 cr/h, no shop arbitrage, no Unique items).",
                  kind: "text",
                  max: 8,
                  value:
                    q.repeatMinutes !== undefined
                      ? String(q.repeatMinutes)
                      : "",
                  disabled: !writable,
                  invalid: err("repeatMinutes"),
                  onChange: (typed) => {
                    const n = Number(typed);
                    const next: StepQuest = { ...q };
                    if (typed.trim() && Number.isFinite(n))
                      (next as { repeatMinutes?: number }).repeatMinutes =
                        Math.round(n);
                    else
                      delete (next as { repeatMinutes?: unknown })
                        .repeatMinutes;
                    edit?.(next, "Change repeat interval");
                  },
                },
              ],
            },
            {
              id: "quest-when",
              title: "Only if (who can take it)",
              fields: conditionFields({
                prefix: "quest-when",
                condition: q.when,
                issues,
                path: "when",
                onChange: edit
                  ? (when, label) => {
                      const next: StepQuest = { ...q };
                      if (when) (next as { when?: typeof when }).when = when;
                      else delete (next as { when?: unknown }).when;
                      edit(next, label);
                    }
                  : undefined,
              }),
            },
          ];
        }
      }
    } else {
      // Behaviour (Reaction)
      const b = w.value as Behaviour;
      const stateOptions = Object.keys(b.states).map((s) => ({
        value: s,
        label: s,
      }));
      if (
        (selection.kind === "state" || selection.kind === "rule") &&
        b.states[selection.stateId]
      ) {
        const sid = selection.stateId,
          st = b.states[sid]!;
        title = sid;
        detailText = sid === b.start ? "Start state" : "State";
        icon = sid === b.start ? "flag" : "siren";
        if (ruleIndex >= st.rules.length)
          ruleIndex = Math.max(0, st.rules.length - 1);
        const updateRules = (
          nextRules: readonly BehaviourRule[],
          label: string,
        ) =>
          edit?.(
            {
              ...b,
              states: { ...b.states, [sid]: { ...st, rules: nextRules } },
            },
            label,
          );
        tools = [
          ...(writable
            ? [
                {
                  id: "add-rule",
                  label: "Rule",
                  icon: iconPainter("add"),
                  text: true,
                  action: addRule,
                },
              ]
            : []),
          ...(writable && b.start !== sid
            ? [
                {
                  id: "set-start",
                  label: "Start here",
                  icon: iconPainter("flag"),
                  text: true,
                  action: () => edit?.({ ...b, start: sid }, `Start at ${sid}`),
                },
              ]
            : []),
          {
            id: "overview",
            label: "Reaction",
            icon: iconPainter("book"),
            text: true,
            action: () => {
              selection = { kind: "story" };
              ui.invalidate();
            },
          },
          ...(writable && Object.keys(b.states).length > 1 && b.start !== sid
            ? [
                {
                  id: "del-state",
                  label: "Delete",
                  icon: iconPainter("trash"),
                  danger: true,
                  action: () => {
                    const { [sid]: _, ...rest } = b.states;
                    edit?.({ ...b, states: rest }, `Remove state ${sid}`);
                    selection = { kind: "story" };
                  },
                },
              ]
            : []),
        ];

        const rule = st.rules[ruleIndex];
        const rulePickerFields: PropertyField[] = st.rules.length
          ? [
              {
                id: `state-${sid}-pick-rule`,
                label: "Rule",
                kind: "choice",
                value: String(ruleIndex),
                options: st.rules.map((r, i) => ({
                  value: String(i),
                  label: `Rule ${i + 1}: ${r.on ?? "timer"}${r.afterMs ? ` (${Math.round(r.afterMs / 1000)}s)` : ""} → ${r.go ?? sid}`,
                })),
                onChange: (v) => {
                  ruleIndex = Number(v);
                  ui.invalidate();
                },
              },
            ]
          : [
              {
                id: `state-${sid}-empty`,
                label: "Rules",
                kind: "fact",
                value: "No rules yet. Press + Rule above.",
              },
            ];

        groups = [
          {
            id: `state-${sid}-rules`,
            title: "Rules",
            fields: rulePickerFields,
          },
        ];

        if (rule) {
          const ri = ruleIndex;
          const updateRule = (patch: Partial<BehaviourRule>, label: string) => {
            const next = { ...rule, ...patch };
            if (!next.on) delete (next as { on?: unknown }).on;
            if (next.afterMs === undefined)
              delete (next as { afterMs?: unknown }).afterMs;
            if (next.when === undefined)
              delete (next as { when?: unknown }).when;
            if (!next.do?.length) delete (next as { do?: unknown }).do;
            if (!next.go) delete (next as { go?: unknown }).go;
            updateRules(
              st.rules.map((r, i) => (i === ri ? next : r)),
              label,
            );
          };
          groups.push(
            {
              id: `state-${sid}-rule-${ri}`,
              title: `Rule ${ri + 1}`,
              fields: [
                {
                  id: `rule-${sid}-${ri}-on`,
                  label: "Signal",
                  kind: "choice",
                  value: rule.on ?? "",
                  options: SIGNAL_OPTIONS,
                  disabled: !writable,
                  invalid:
                    err(`states.${sid}.rules.${ri}.on`) ??
                    err(`states.${sid}.rules.${ri}`),
                  onChange: (on) =>
                    updateRule(
                      { on: (on || undefined) as SignalId | undefined },
                      "Change signal",
                    ),
                },
                {
                  id: `rule-${sid}-${ri}-wait`,
                  label: "After (ms)",
                  kind: "text",
                  max: 10,
                  value: rule.afterMs !== undefined ? String(rule.afterMs) : "",
                  disabled: !writable,
                  invalid: err(`states.${sid}.rules.${ri}.afterMs`),
                  onChange: (typed) => {
                    const n = Number(typed);
                    updateRule(
                      {
                        afterMs:
                          typed.trim() && Number.isFinite(n)
                            ? Math.round(n)
                            : undefined,
                      },
                      "Change wait",
                    );
                  },
                },
                {
                  id: `rule-${sid}-${ri}-go`,
                  label: "Next state",
                  kind: "choice",
                  value: rule.go ?? "",
                  options: [
                    { value: "", label: "Stay in this state" },
                    ...stateOptions,
                  ],
                  disabled: !writable,
                  invalid: err(`states.${sid}.rules.${ri}.go`),
                  onChange: (go) =>
                    updateRule({ go: go || undefined }, "Change next state"),
                },
              ],
            },
            {
              id: `state-${sid}-rule-${ri}-when`,
              title: "Only if",
              fields: conditionFields({
                prefix: `rule-${sid}-${ri}-when`,
                condition: rule.when,
                issues,
                path: `states.${sid}.rules.${ri}.when`,
                onChange: edit
                  ? (when, label) => updateRule({ when }, label)
                  : undefined,
              }),
            },
            actionListGroups({
              prefix: `state-${sid}-rule-${ri}-do`,
              title: "Then",
              actions: rule.do,
              use: "reaction",
              allowShop: false,
              issues,
              path: `states.${sid}.rules.${ri}.do`,
              onChange: edit
                ? (next, label) => updateRule({ do: next }, label)
                : undefined,
            }),
          );
        }
      } else {
        groups = [
          {
            id: "rx-meta",
            title: "Reaction",
            fields: [
              {
                id: "rx-name",
                label: "Name",
                kind: "text",
                max: 80,
                value: b.name,
                disabled: !writable,
                invalid: err("name"),
                onChange: (name) => edit?.({ ...b, name }, "Rename reaction"),
              },
              {
                id: "rx-about",
                label: "About",
                kind: "text",
                max: 400,
                value: b.about ?? "",
                disabled: !writable,
                invalid: err("about"),
                onChange: (about) => {
                  const next = { ...b };
                  if (about) next.about = about;
                  else delete (next as { about?: unknown }).about;
                  edit?.(next, "Edit description");
                },
              },
              {
                id: "rx-start",
                label: "First state",
                kind: "choice",
                value: b.start,
                options: stateOptions,
                disabled: !writable,
                invalid: err("start"),
                onChange: (start) =>
                  edit?.({ ...b, start }, "Change first state"),
              },
              {
                id: "rx-off",
                label: "Switched off",
                kind: "toggle",
                value: !!b.off,
                disabled: !writable,
                onChange: (off) => {
                  const next = { ...b };
                  if (off) next.off = true;
                  else delete (next as { off?: unknown }).off;
                  edit?.(next, off ? "Switch off" : "Switch on");
                },
              },
            ],
          },
        ];
      }
    }

    const stories = allStories();
    const audit = storySetIssues(stories).filter(
      (i) => i.kind === w.kind && i.id === w.id,
    );
    const auditErrors = audit.filter((i) => i.severity === "error");
    const auditWarnings = audit.filter((i) => i.severity === "warning");

    return {
      title,
      detail: detailText,
      icon,
      tools,
      groups,
      linksTitle: "Used by & links",
      links: usedByLinks(stories, w.kind, w.id),
      problems: [
        ...(notSaved ? [`Not saved: ${notSaved}`] : []),
        ...issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)),
        ...auditErrors.map((i) => `Dead end: ${i.message}`),
        ...auditWarnings.map((i) => `Check: ${i.message}`),
      ],
      changes: row?.published ? diff : [],
      discard: drafted && writable ? discard : undefined,
      publish:
        drafted && may(w.kind, "definition.publish")
          ? {
              label: `Publish revision ${(row?.latest ?? 0) + 1}…`,
              run: publish,
              blocked:
                blocker ??
                (issues.length || auditErrors.length
                  ? "Put right what is red first"
                  : undefined) ??
                (saving || unsaved() ? "Saving the draft…" : undefined),
            }
          : undefined,
    };
  };

  const buildBoardForm = (
    stories: StoryCollection,
    allIssues: readonly StoryAuditIssue[],
  ): StoryFormProps => {
    const cut = boardSelected?.indexOf(":") ?? -1;
    const selKind =
      cut > 0 ? (boardSelected!.slice(0, cut) as StoryKind) : undefined;
    const selId = cut > 0 ? boardSelected!.slice(cut + 1) : undefined;
    const selStory =
      selKind && selId
        ? selKind === "dialogue"
          ? stories.dialogues.get(selId)
          : selKind === "quest"
            ? stories.quests.get(selId)
            : stories.behaviours.get(selId)
        : undefined;

    if (selKind && selId && selStory) {
      const row = rowOf(selKind, selId);
      const storyIssues = allIssues.filter(
        (i) => i.kind === selKind && i.id === selId,
      );
      const facts: PropertyField[] = [
        {
          id: "board-status",
          label: "Status",
          kind: "fact",
          value: selStory.off
            ? "Switched off"
            : row?.draft
              ? row.published
                ? "Draft over live"
                : "New draft"
              : "Live",
        },
      ];
      if (selKind === "dialogue") {
        const d = selStory as Dialogue;
        facts.push(
          {
            id: "board-people",
            label: "Speakers",
            kind: "fact",
            value: d.people
              .map((p) =>
                p.endsWith(".*")
                  ? `All on ${p.slice(0, -2)}`
                  : (npcProfile(p)?.name ?? p),
              )
              .join(", "),
          },
          {
            id: "board-lines",
            label: "Lines",
            kind: "fact",
            value: `${Object.keys(d.nodes).length} lines · ${d.entries.length} openings`,
          },
        );
      } else if (selKind === "quest") {
        const q = selStory as Quest;
        facts.push(
          {
            id: "board-giver",
            label: "Giver",
            kind: "fact",
            value: npcProfile(q.giver)?.name ?? q.giver,
          },
          {
            id: "board-kind",
            label: isJobQuest(q) ? "Counter job" : "Steps",
            kind: "fact",
            value: isJobQuest(q)
              ? q.job
              : `${q.steps.length} step${q.steps.length === 1 ? "" : "s"} · ${rewardSummary(q.reward)}`,
          },
        );
      } else {
        const b = selStory as Behaviour;
        facts.push({
          id: "board-states",
          label: "States",
          kind: "fact",
          value: `${Object.keys(b.states).length} states · starts in ${b.start}`,
        });
      }
      return {
        title: nameText(selStory.name),
        detail: `${selKind === "dialogue" ? "Conversation" : selKind === "quest" ? "Quest" : "Reaction"} · ${selId}`,
        icon:
          selKind === "dialogue"
            ? "chat"
            : selKind === "quest"
              ? "task-list"
              : "siren",
        tools: [
          {
            id: "board-open",
            label: "Open in editor",
            icon: iconPainter("edit"),
            text: true,
            action: () => openStoryAt(selKind, selId),
          },
        ],
        groups: [{ id: "board-info", title: "Overview", fields: facts }],
        linksTitle: "Used by & links",
        links: usedByLinks(stories, selKind, selId),
        problems: storyIssues.map((i) => i.message),
        changes: [],
      };
    }

    const errors = allIssues.filter((i) => i.severity === "error").length;
    const warnings = allIssues.length - errors;
    const issueLinks: StoryLinkRow[] = allIssues.slice(0, 12).map((i, idx) => {
      const badge = storyAuditBadge(i.code);
      const storyTitle =
        i.kind === "dialogue"
          ? (stories.dialogues.get(i.id)?.name ?? i.id)
          : i.kind === "quest"
            ? (stories.quests.get(i.id)?.name ?? i.id)
            : (stories.behaviours.get(i.id)?.name ?? i.id);
      return {
        id: `issue-${idx}-${i.kind}-${i.id}`,
        label: nameText(storyTitle),
        detail: i.message,
        badge: badge.label,
        tone: badge.tone,
        icon:
          i.kind === "dialogue"
            ? "chat"
            : i.kind === "quest"
              ? "task-list"
              : "siren",
        press: () => jumpToIssue(i),
      };
    });
    const questLinks: StoryLinkRow[] = [...stories.quests.entries()].map(
      ([qid, q]) => ({
        id: `q-${qid}`,
        label: nameText(q.name),
        detail: npcProfile(q.giver)?.name ?? q.giver,
        badge: isJobQuest(q) ? "Job" : `${q.steps.length} steps`,
        tone: "primary",
        icon: "task-list",
        press: () => openStoryAt("quest", qid),
      }),
    );

    return {
      title: "Quest board",
      detail: `${stories.dialogues.size} talks · ${stories.quests.size} quests · ${stories.behaviours.size} reactions`,
      icon: "columns",
      tools: [],
      groups: [
        {
          id: "board-summary",
          title: "Story checks",
          fields: [
            {
              id: "board-errors",
              label: "Dead ends & errors",
              kind: "fact",
              value: errors ? `${errors} to fix` : "None",
            },
            {
              id: "board-warnings",
              label: "Warnings",
              kind: "fact",
              value: warnings ? `${warnings} to review` : "None",
            },
          ],
        },
      ],
      linksTitle: issueLinks.length
        ? "Jump to findings"
        : "Quests on the board",
      links: issueLinks.length ? issueLinks : questLinks,
      problems: [],
      changes: [],
    };
  };

  // ------------------------------------------------------------ outliner & traces
  const outlinerNodes = (
    allIssues: readonly StoryAuditIssue[],
  ): { nodes: TreeItem[]; total: number } => {
    const issueMap = new Map<string, StoryAuditIssue>();
    for (const issue of allIssues) {
      const key = `${issue.kind}:${issue.id}`;
      const existing = issueMap.get(key);
      if (
        !existing ||
        (issue.severity === "error" && existing.severity !== "error")
      )
        issueMap.set(key, issue);
    }
    const mapRow = (kind: StoryKind, r: DefinitionRow): TreeItem => {
      const val =
        work?.kind === kind && work.id === r.id
          ? work.value
          : (parseStory(r.draft) ?? parseStory(r.published));
      const detail =
        kind === "quest" && val
          ? isJobQuest(val as Quest)
            ? "Job"
            : `${(val as StepQuest).steps.length} step${(val as StepQuest).steps.length === 1 ? "" : "s"}`
          : undefined;
      const issue = issueMap.get(`${kind}:${r.id}`);
      return {
        id: `${kind}:${r.id}`,
        label: nameText(val?.name ?? r.id),
        detail,
        badge:
          issue?.severity === "error"
            ? storyAuditBadge(issue.code)
            : r.draft
              ? { label: r.published ? "Draft" : "New", tone: "warning" }
              : issue
                ? storyAuditBadge(issue.code)
                : val?.off
                  ? { label: "Off", tone: "neutral" }
                  : undefined,
      };
    };
    const dialogues = (rows.get("dialogue") ?? []).map((r) =>
      mapRow("dialogue", r),
    );
    const quests = (rows.get("quest") ?? []).map((r) => mapRow("quest", r));
    const behaviours = (rows.get("behaviour") ?? []).map((r) =>
      mapRow("behaviour", r),
    );
    const hasErrors = allIssues.some((i) => i.severity === "error");
    return {
      total: dialogues.length + quests.length + behaviours.length,
      nodes: [
        {
          id: "board",
          label: "Quest board",
          detail: allIssues.length
            ? `${allIssues.length} check${allIssues.length === 1 ? "" : "s"}`
            : "Overview & checks",
          icon: iconPainter("columns"),
          badge: allIssues.length
            ? {
                label: String(allIssues.length),
                tone: hasErrors ? "danger" : "warning",
              }
            : { label: "Clean", tone: "success" },
        },
        {
          id: "conversations",
          label: "Conversations",
          icon: iconPainter("chat"),
          badge: { label: String(dialogues.length) },
          children: dialogues,
        },
        {
          id: "quests",
          label: "Quests",
          icon: iconPainter("task-list"),
          badge: { label: String(quests.length) },
          children: quests,
        },
        {
          id: "reactions",
          label: "Reactions",
          icon: iconPainter("siren"),
          badge: { label: String(behaviours.length) },
          children: behaviours,
        },
      ],
    };
  };

  const mergedTraces = (): StoryTraceRow[] => {
    const local =
      dialogueTryout?.traces ??
      questTryout?.traces ??
      behaviourTryout?.traces ??
      [];
    const key = work ? `${work.kind}:${work.id}@` : "";
    const server = (host.traces?.() ?? [])
      .filter((t) => !key || t.ref.startsWith(key))
      .slice(-30)
      .reverse()
      .map((t): StoryTraceRow => ({
        id: `srv-${String(t.seq)}`,
        time: formatMicrosTime(t.atMicros),
        badge:
          t.kind === "fired"
            ? "Fired"
            : t.kind === "failed"
              ? "Failed"
              : "Asked",
        tone:
          t.kind === "fired"
            ? "success"
            : t.kind === "failed"
              ? "danger"
              : "primary",
        text: t.text.replace(/\s+/g, " ").trim(),
      }));
    return [...local, ...server];
  };

  const topTools = (allIssues: readonly StoryAuditIssue[]): ToolbarItem[] => {
    const boardToggle: ToolbarItem = {
      kind: "toggle",
      id: "board-view",
      label: allIssues.length ? `Board (${allIssues.length})` : "Board",
      icon: iconPainter("columns"),
      text: true,
      active: boardMode,
      change: (on) => {
        if (on) openBoard();
        else {
          boardMode = false;
          view.resetView();
          ui.invalidate();
        }
      },
    };
    if (boardMode) {
      const cut = boardSelected?.indexOf(":") ?? -1;
      const selKind =
        cut > 0 ? (boardSelected!.slice(0, cut) as StoryKind) : undefined;
      const selId = cut > 0 ? boardSelected!.slice(cut + 1) : undefined;
      return [
        boardToggle,
        {
          kind: "toggle",
          id: "board-linked",
          label: "Linked only",
          icon: iconPainter("link"),
          text: true,
          active: boardFilter === "linked",
          change: (on) => {
            boardFilter = on ? "linked" : "all";
            view.resetView();
            ui.invalidate();
          },
        },
        ...(selKind && selId
          ? [
              {
                id: "board-open-top",
                label: "Open in editor",
                icon: iconPainter("edit"),
                text: true,
                action: () => openStoryAt(selKind, selId),
              } as ToolbarItem,
            ]
          : []),
        {
          id: "board-fit",
          label: "Fit",
          icon: iconPainter("grid"),
          text: true,
          action: () => view.resetView(),
        },
      ];
    }
    if (!work) return [boardToggle];
    const w = work,
      writable = may(w.kind, "definition.write");
    if (w.kind === "dialogue") {
      return [
        boardToggle,
        ...(writable
          ? [
              {
                id: "add-line",
                label: "Line",
                icon: iconPainter("add"),
                text: true,
                action: addLine,
              },
              {
                id: "add-choice",
                label: "Choice",
                icon: iconPainter("add"),
                text: true,
                action: addChoice,
              },
              {
                id: "add-open",
                label: "Opening",
                icon: iconPainter("add"),
                text: true,
                action: addOpening,
              },
            ]
          : []),
        {
          kind: "toggle",
          id: "talk-now",
          label: "Talk to them now",
          icon: iconPainter("chat"),
          text: true,
          active: !!dialogueTryout,
          change: (on) =>
            on ? startDialogueTryout() : (stopTryout(), ui.invalidate()),
        },
        ...(detail?.past.length
          ? [
              {
                id: "revisions",
                label: `Revisions: ${detail.past.length}`,
                icon: iconPainter("history"),
                text: true,
                action: revisions,
              },
            ]
          : []),
        {
          id: "arrange",
          label: "Arrange",
          icon: iconPainter("grid"),
          text: true,
          action: () => {
            if (!writable) return view.resetView();
            const d = w.value as Dialogue;
            const auto = autoLayoutDialogue(d);
            const nextNodes: Record<string, DialogueNode> = {};
            for (const [k, n] of Object.entries(d.nodes)) {
              const p = auto.get(k);
              nextNodes[k] = p
                ? { ...n, editor: { ...n.editor, x: p.x, y: p.y } }
                : n;
            }
            change({ ...d, nodes: nextNodes }, "Arrange graph");
            view.resetView();
          },
        },
      ];
    }
    if (w.kind === "quest") {
      const q = w.value as Quest;
      return [
        boardToggle,
        ...(writable && !isJobQuest(q)
          ? [
              {
                id: "add-step",
                label: "Step",
                icon: iconPainter("add"),
                text: true,
                action: addQuestStep,
              },
              {
                id: "edit-reward",
                label: "Reward",
                icon: iconPainter("gift"),
                text: true,
                action: () => {
                  selection = { kind: "reward" };
                  ui.invalidate();
                },
              },
            ]
          : []),
        {
          kind: "toggle",
          id: "try-quest",
          label: "Try out",
          icon: iconPainter("task-list"),
          text: true,
          active: !!questTryout,
          change: (on) =>
            on ? startQuestTryout() : (stopTryout(), ui.invalidate()),
        },
        ...(detail?.past.length
          ? [
              {
                id: "revisions",
                label: `Revisions: ${detail.past.length}`,
                icon: iconPainter("history"),
                text: true,
                action: revisions,
              },
            ]
          : []),
        {
          id: "arrange",
          label: "Arrange",
          icon: iconPainter("grid"),
          text: true,
          action: () => {
            if (!writable || isJobQuest(q)) return view.resetView();
            const cleared = q.steps.map((s) => {
              const next = { ...s };
              delete (next as { editor?: unknown }).editor;
              return next;
            });
            change({ ...q, steps: cleared }, "Arrange quest steps");
            view.resetView();
          },
        },
      ];
    }
    return [
      boardToggle,
      ...(writable
        ? [
            {
              id: "add-state",
              label: "State",
              icon: iconPainter("add"),
              text: true,
              action: addState,
            },
            {
              id: "add-rule",
              label: "Rule",
              icon: iconPainter("add"),
              text: true,
              action: addRule,
            },
          ]
        : []),
      {
        kind: "toggle",
        id: "try-rx",
        label: "Try out",
        icon: iconPainter("siren"),
        text: true,
        active: !!behaviourTryout,
        change: (on) =>
          on ? startBehaviourTryout() : (stopTryout(), ui.invalidate()),
      },
      ...(detail?.past.length
        ? [
            {
              id: "revisions",
              label: `Revisions: ${detail.past.length}`,
              icon: iconPainter("history"),
              text: true,
              action: revisions,
            },
          ]
        : []),
      {
        id: "arrange",
        label: "Arrange",
        icon: iconPainter("grid"),
        text: true,
        action: () => {
          if (!writable) return view.resetView();
          const b = w.value as Behaviour;
          const auto = autoLayoutBehaviour(b);
          const nextStates: Record<string, Behaviour["states"][string]> = {};
          for (const [k, s] of Object.entries(b.states)) {
            const p = auto.get(k);
            nextStates[k] = p
              ? { ...s, editor: { ...s.editor, x: p.x, y: p.y } }
              : s;
          }
          change({ ...b, states: nextStates }, "Arrange graph");
          view.resetView();
        },
      },
    ];
  };

  return {
    open: () => void loadAll(),
    any: () => kinds.length > 0,
    refresh() {
      for (const k of kinds) void load(k.kind as StoryKind);
      void loadDetail();
    },
    close() {
      void saveNow();
      closed = true;
      clearTimeout(saveTimer);
      stopTryout();
    },
    rest() {
      void saveNow();
      stopTryout();
    },
    steps: () => ({
      undo: work && step(work.before, work.after),
      redo: work && step(work.after, work.before),
    }),
    stop() {
      if (dialogueTryout || questTryout || behaviourTryout) {
        stopTryout();
        ui.invalidate();
        return true;
      }
      return false;
    },
    key(e: KeyboardEvent) {
      if (!dialogueTryout) return false;
      const used = talkWindow.key(e.code);
      if (used) ui.invalidate();
      return used;
    },
    commands: (): PaletteCommand[] => [
      {
        id: "story-board",
        label: "Quest board & story checks",
        detail: "Overview of all conversations, quests and reactions",
        group: "Stories",
        icon: iconPainter("columns"),
        run: () => openBoard(),
      },
      ...STORY_KINDS.flatMap((kind) =>
        (rows.get(kind) ?? []).map((r) => ({
          id: `story-${kind}-${r.id}`,
          label: nameText(parseStory(r.draft ?? r.published)?.name ?? r.id),
          detail: r.id,
          group:
            kind === "dialogue"
              ? "Conversations"
              : kind === "quest"
                ? "Quests"
                : "Reactions",
          icon: iconPainter(
            kind === "dialogue"
              ? "chat"
              : kind === "quest"
                ? "task-list"
                : "siren",
          ),
          run: () => selectStory(kind, r.id),
        })),
      ),
    ],
    status: (): StatusItem[] => [
      notSaved
        ? { id: "draft", label: "Draft", value: "not saved", tone: "danger" }
        : saving || unsaved()
          ? {
              id: "draft",
              label: "Draft",
              value: problems().length ? "not saved yet" : "saving",
            }
          : savedAt
            ? { id: "draft", label: "Draft", value: "saved", tone: "success" }
            : { id: "draft", label: "Drafts", value: "nobody else sees them" },
    ],
    draw(r: Rect) {
      const stories = allStories();
      const allIssues = storySetIssues(stories);
      const list = outlinerNodes(allIssues);
      const issues = problems();
      const storyAudit = work
        ? allIssues.filter((i) => i.kind === work!.kind && i.id === work!.id)
        : [];
      const canWriteAny = STORY_KINDS.some((k) => may(k, "definition.write"));
      const graph = boardMode
        ? {
            key: `board:${boardFilter}`,
            ...storyBoardGraph(stories, allIssues, boardFilter),
          }
        : work
          ? work.kind === "dialogue"
            ? {
                key: `dialogue:${work.id}`,
                ...dialogueGraph(
                  work.value as Dialogue,
                  issues,
                  selection,
                  dialogueTryout?.nodeId,
                  storyAudit,
                ),
              }
            : work.kind === "quest"
              ? {
                  key: `quest:${work.id}`,
                  ...questGraph(
                    work.value as Quest,
                    issues,
                    questTryout?.stepIndex,
                  ),
                }
              : {
                  key: `behaviour:${work.id}`,
                  ...behaviourGraph(
                    work.value as Behaviour,
                    issues,
                    behaviourTryout?.state,
                    storyAudit,
                  ),
                }
          : undefined;

      const reserveBottom =
        !boardMode && dialogueTryout
          ? talkWindow.rect
            ? Math.max(0, r.y + r.h - (talkWindow.rect.y - 38) + 10)
            : 312
          : 0;

      view.draw(r, {
        reserveBottom,
        outliner: {
          title: "Stories",
          icon: "chat",
          nodes: list.nodes,
          total: list.total,
          selected: boardMode
            ? "board"
            : work
              ? `${work.kind}:${work.id}`
              : undefined,
          select: (id) => {
            if (id === "board") {
              openBoard();
              return;
            }
            const cut = id.indexOf(":");
            if (cut < 0) return;
            const kind = id.slice(0, cut) as StoryKind,
              storyId = id.slice(cut + 1);
            if (STORY_KINDS.includes(kind)) selectStory(kind, storyId);
          },
          goTo: () => view.resetView(),
          add: canWriteAny ? { label: "New", run: askNew } : undefined,
          status: trouble
            ? {
                kind: "error",
                title: "Stories cannot be read",
                detail: trouble,
              }
            : !kinds.length
              ? { kind: "loading", label: "Reading the stories" }
              : undefined,
        },
        tools: topTools(allIssues),
        graph,
        status:
          !boardMode && !work
            ? {
                kind: "empty",
                title: "Pick a conversation, quest, or reaction on the left",
              }
            : undefined,
        selected: boardMode ? boardSelected : selectionId(selection),
        select: (id) => {
          if (boardMode) {
            boardSelected = id;
            ui.invalidate();
            return;
          }
          selection = parseSelectionId(id);
          ruleIndex = 0;
          ui.invalidate();
        },
        move:
          !boardMode && work && may(work.kind, "definition.write")
            ? (nodeKey, to, done) => {
                if (!work) return;
                if (work.kind === "dialogue" && nodeKey.startsWith("node:")) {
                  const nid = nodeKey.slice(5),
                    d = work.value as Dialogue,
                    n = d.nodes[nid];
                  if (!n) return;
                  const next: Dialogue = {
                    ...d,
                    nodes: {
                      ...d.nodes,
                      [nid]: {
                        ...n,
                        editor: {
                          ...n.editor,
                          x: Math.round(to.x),
                          y: Math.round(to.y),
                        },
                      },
                    },
                  };
                  if (done) change(next, `Move line ${nid}`);
                  else put(next);
                } else if (
                  work.kind === "quest" &&
                  nodeKey.startsWith("step:")
                ) {
                  const idx = Number(nodeKey.slice(5)),
                    q = work.value as Quest;
                  if (isJobQuest(q) || !q.steps[idx]) return;
                  const st = q.steps[idx]!;
                  const next: StepQuest = {
                    ...q,
                    steps: q.steps.map((s, i) =>
                      i === idx
                        ? {
                            ...s,
                            editor: {
                              ...s.editor,
                              x: Math.round(to.x),
                              y: Math.round(to.y),
                            },
                          }
                        : s,
                    ),
                  };
                  if (done) change(next, `Move step ${st.id}`);
                  else put(next);
                } else if (
                  work.kind === "behaviour" &&
                  nodeKey.startsWith("state:")
                ) {
                  const sid = nodeKey.slice(6),
                    b = work.value as Behaviour,
                    s = b.states[sid];
                  if (!s) return;
                  const next: Behaviour = {
                    ...b,
                    states: {
                      ...b.states,
                      [sid]: {
                        ...s,
                        editor: {
                          ...s.editor,
                          x: Math.round(to.x),
                          y: Math.round(to.y),
                        },
                      },
                    },
                  };
                  if (done) change(next, `Move state ${sid}`);
                  else put(next);
                }
              }
            : undefined,
        tryout: boardMode ? undefined : tryoutBar(),
        traces: boardMode
          ? storyAuditTraces(stories, allIssues, jumpToIssue)
          : mergedTraces(),
        tracesTitle: boardMode ? "Story checks" : undefined,
        tracesIcon: boardMode ? "shield" : undefined,
        tracesDetail: boardMode
          ? allIssues.length
            ? `${allIssues.length} finding${allIssues.length === 1 ? "" : "s"} · click to open`
            : "all checks passed"
          : dialogueTryout || questTryout || behaviourTryout
            ? `trying as ${preset.label}`
            : "live & try-out",
        form: boardMode
          ? buildBoardForm(stories, allIssues)
          : buildForm(issues),
      });

      if (dialogueTryout) talkWindow.draw(ui);

      if (asking)
        review.draw({
          title: asking.title,
          plan: asking,
          acceptLabel: asking.accept,
          pending: asking.pending,
          accept: () => void settle(),
          again: () => {
            if (asking) asking.blocked = undefined;
            ui.invalidate();
          },
          closed: () => {
            if (!asking?.pending) asking = undefined;
          },
        });
      if (naming_) {
        const n = naming_;
        naming.draw({
          title:
            n.kind === "dialogue"
              ? "Which ID does this conversation get?"
              : n.kind === "quest"
                ? "Which ID does this quest get?"
                : "Which ID does this reaction get?",
          value: n.value,
          max: 80,
          acceptLabel: "Make a draft",
          change: (value) => {
            n.value = value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
            ui.invalidate();
          },
          accept: () => {
            const id = n.value;
            if (
              !DEFINITION_ID_PATTERN.test(id) ||
              rows.get(n.kind)?.some((x) => x.id === id)
            )
              return;
            const start = DEFINITION_KIND_SPECS[n.kind].template(
              id,
            ) as unknown as StoryValue;
            selectStory(n.kind, id, start);
            if (work) keep(work, work.value);
            saveSoon();
          },
          closed: () => {
            naming_ = undefined;
          },
        });
      }
    },
  };
}
export type StoriesRoom = ReturnType<typeof createStoriesRoom>;
