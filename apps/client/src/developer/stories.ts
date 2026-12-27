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
  behaviourIssues,
  bestDialoguesForPerson,
  dialogueIssues,
  isJobQuest,
  pageName,
  QUEST_DEEDS,
  questIssues,
  sceneIssues,
  type QuestDeed,
  type RuleIssue,
} from "@sidereal/scripting/rules";
import {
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
  CUE_OPTIONS,
  MOOD_OPTIONS,
  PLAYER_PRESETS,
  QUEST_STEP_KIND_OPTIONS,
  SCENE_EASE_OPTIONS,
  SCENE_FADE_OPTIONS,
  SCENE_POSE_OPTIONS,
  SCENE_WALK_OPTIONS,
  SIGNAL_OPTIONS,
  actionListGroups,
  autoLayoutBehaviour,
  autoLayoutDialogue,
  behaviourGraph,
  buildSceneTimelineProps,
  conditionFields,
  createBehaviourTryout,
  createDialogueTryout,
  createQuestTryout,
  defaultQuestStep,
  stepInWords,
  defaultSceneCue,
  dialogueGraph,
  musicOptions,
  parseSelectionId,
  questGraph,
  rewardSummary,
  roomsOfStation,
  sceneStateAt,
  selectionId,
  speakerCandidates,
  setQuestOptions,
  setSceneOptions,
  storyAuditBadge,
  storyAuditTraces,
  storyBoardGraph,
  storyCatalogues,
  storyCrossLinks,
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
  type Cue,
  type Mood,
  type PlayerPreset,
  type Quest,
  type QuestReward,
  type QuestStep,
  type Scene,
  type SceneActor,
  type SceneCue,
  type SceneCueKind,
  type SceneEase,
  type SceneFadeTarget,
  type ScenePose,
  type SceneWalkSpeed,
  type SignalId,
  type StepQuest,
  type StoryAuditIssue,
  type StoryBoardFilter,
  type StoryCollection,
  type StoryKind,
  type StorySelection,
  type StoryValue,
} from "./story-model";
import { offerQuest } from "./story-offer";
import {
  questTermGroups,
  stepTermFields,
  withValue,
} from "./story-quest-fields";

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
  /** Optional local-only game playback ("Try in game") for a draft scene. */
  readonly tryScene?: (scene: Scene, onDone: () => void) => void;
  /** Optional audio provider; defaults to `gameAudioMusicPlayer()`. */
  readonly music?: DeveloperMusicPlayer;
  readonly still?: () => boolean;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

const KEPT = "sidereal.developer.stories.v1",
  SAVE_MS = 900,
  STORY_KINDS: readonly StoryKind[] = [
    "dialogue",
    "quest",
    "behaviour",
    "scene",
  ];
export const isStoryKind = (kind: string) =>
  (STORY_KINDS as readonly string[]).includes(kind);
/** The story that was open last: an author goes to the game and back to try it. */
const OPEN = "sidereal.developer.story-open.v1";

const ISSUES = {
  dialogue: dialogueIssues,
  quest: questIssues,
  behaviour: behaviourIssues,
  scene: sceneIssues,
} as const;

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

/** A conversation, quest or scene that somebody has a part in. */
export interface PersonStory {
  readonly kind: StoryKind;
  readonly id: string;
  readonly name: string;
  /** Written for this person, not for everybody on the station. */
  readonly own: boolean;
  readonly open: () => void;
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

  // Try-out, scene timeline preview & music preview state
  let preset: PlayerPreset = PLAYER_PRESETS[0]!,
    speakerId = "",
    previewTrack = "",
    scenePlayheadMs = 0,
    scenePlaying = false,
    sceneReducedMotion = false,
    scenePlayTimer: ReturnType<typeof setInterval> | undefined,
    sceneLastTickMs = 0,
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
  let naming_:
    { kind: StoryKind; value: string; copy?: StoryValue } | undefined;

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
      if (got && kind === "scene")
        setSceneOptions(
          new Map(
            got.flatMap((r) => {
              const scene = parseStory(r.draft) ?? parseStory(r.published);
              return scene ? [[r.id, scene as Scene] as const] : [];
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
    const [last, id = ""] = host.storage?.getItem(OPEN)?.split(":") ?? [];
    if (!work && rowOf(last as StoryKind, id)) {
      openStoryAt(last as StoryKind, id);
      showInList = `${last}:${id}`;
    }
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

  const stopScenePlayback = () => {
    scenePlaying = false;
    if (scenePlayTimer !== undefined) {
      clearInterval(scenePlayTimer);
      scenePlayTimer = undefined;
    }
  };
  const startScenePlayback = () => {
    if (!work || work.kind !== "scene") return;
    const sc = work.value as Scene;
    if (scenePlayheadMs >= sc.durationMs) scenePlayheadMs = 0;
    scenePlaying = true;
    sceneLastTickMs = performance.now();
    if (scenePlayTimer !== undefined) clearInterval(scenePlayTimer);
    scenePlayTimer = setInterval(() => {
      if (!scenePlaying || !work || work.kind !== "scene") {
        stopScenePlayback();
        return;
      }
      const now = performance.now();
      const dt = Math.min(120, Math.max(0, now - sceneLastTickMs));
      sceneLastTickMs = now;
      const cur = work.value as Scene;
      scenePlayheadMs = Math.min(cur.durationMs, scenePlayheadMs + dt);
      if (scenePlayheadMs >= cur.durationMs) stopScenePlayback();
      ui.invalidate();
    }, 50);
    ui.invalidate();
  };
  const stopTryout = () => {
    stopScenePlayback();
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
    if (work) host.storage?.setItem(OPEN, `${kind}:${id}`);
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
    } else if (work?.kind === "scene") {
      scenePlayheadMs = 0;
      const sc = work.value as Scene;
      selection = sc.cues[0]
        ? { kind: "cue", cueId: sc.cues[0]!.id }
        : { kind: "story" };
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
    const scenes = new Map<string, Scene>();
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
        else if (kind === "scene") scenes.set(r.id, val as Scene);
        else behaviours.set(r.id, val as Behaviour);
      }
    }
    if (work) {
      if (work.kind === "dialogue")
        dialogues.set(work.id, work.value as Dialogue);
      else if (work.kind === "quest") quests.set(work.id, work.value as Quest);
      else if (work.kind === "scene") scenes.set(work.id, work.value as Scene);
      else behaviours.set(work.id, work.value as Behaviour);
    }
    return {
      dialogues,
      quests,
      behaviours,
      // Without the right to read them nobody can tell that one is missing.
      ...(rows.has("scene") && { scenes }),
    };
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
      } else if (kind === "scene") {
        const sc = work.value as Scene;
        if (sc.cues.some((c) => c.id === focus.nodeId)) {
          selection = { kind: "cue", cueId: focus.nodeId };
        }
      }
    }
    if (selection.kind === "story") view.resetView();
    // An answer stands inside the box of its page.
    else
      view.showNode(
        selection.kind === "choice"
          ? `node:${selection.nodeId}`
          : (selectionId(selection) ?? ""),
      );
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
      const talk = stories.dialogues.get(
        ref.direction === "incoming" ? ref.id : id,
      );
      const where = ref.nodeId
        ? `${roleText} · ${pageName(talk, ref.nodeId)}`
        : roleText;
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
              : ref.kind === "scene"
                ? "video"
                : "siren",
        press: () =>
          openStoryAt(ref.kind, ref.id, {
            nodeId: ref.nodeId,
            choiceId: ref.choiceId,
          }),
      };
    });

  // ------------------------------------------------------------ saving & undo
  const unsaved = (w = work) => {
    const row = w && rowOf(w.kind, w.id);
    return !!w && stableStringify(w.value) !== (row?.draft ?? row?.published);
  };
  const problems = (w = work): RuleIssue[] =>
    w ? validateStory(w.kind, w.value) : [];

  /** One after the other, so that a story left while another is being saved is saved too. */
  let saves: Promise<void> = Promise.resolve();
  const saveNow = (force = false) => {
    clearTimeout(saveTimer);
    const w = work;
    return (saves = saves.then(() => save(w, force)));
  };
  const save = async (w: Work | undefined, force: boolean) => {
    const row = w ? rowOf(w.kind, w.id) : undefined;
    const unstoredExample = !!row?.draft && !row.draftSha256;
    if (
      !w ||
      (!unsaved(w) && !(force && unstoredExample)) ||
      !may(w.kind, "definition.write")
    )
      return;
    const checked = validateDefinition(w.kind, w.id, w.value);
    if (!checked.ok) return;
    const back = !!row?.draft && checked.canonical === row.published;
    if (back && unstoredExample) return;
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
  /** Why players will not see it although it is published. */
  const unseen = ({ kind, id, value }: Work): string[] => {
    const name = (q: Quest) => `“${nameText(q.name)}”`;
    if (value.off) return ["Players will not see it: “In the game” is off."];
    if (kind === "quest") {
      if (!isOffered(id, value as Quest))
        return ["Nobody offers it yet, so no player can take it."];
      const by = offersOf(id);
      return by.length && by.every((ref) => rowOf(ref.kind, ref.id)?.draft)
        ? [
            `Publish the conversation “${nameText(by[0]!.name)}” too: it is offered there.`,
          ]
        : [];
    }
    if (kind !== "dialogue") return [];
    const { quests } = allStories();
    return storyCrossLinks({
      dialogues: new Map([[id, value as Dialogue]]),
      quests,
      behaviours: new Map(),
    }).flatMap((link) => {
      const quest = link.role === "offers" ? quests.get(link.toId) : undefined;
      return !quest
        ? []
        : quest.off
          ? [`${name(quest)} is not in the game yet, so it is not offered.`]
          : [];
    });
  };
  /** A story can only name what is published already. */
  const firstOf = ({ kind, id, value }: Work): string | undefined => {
    const missing = new Set<string>();
    ISSUES[kind](value, (of, name) => {
      if (
        (of === "quest" || of === "scene") &&
        `${of}:${name}` !== `${kind}:${id}` &&
        rows.has(of) &&
        !rowOf(of, name)?.published
      ) {
        const { quests, scenes } = allStories(),
          other = (of === "quest" ? quests : scenes)?.get(name);
        missing.add(`the ${of} “${nameText(other?.name ?? name)}”`);
      }
      return true;
    });
    return missing.size
      ? `Publish ${[...missing].join(" and ")} first`
      : undefined;
  };
  const publish = () => {
    const w = work,
      row = rowOf();
    if (!w || !row) return;
    const diff = differences();
    agree({
      title: `Publish ${w.value.name}, revision ${row.latest + 1}?`,
      lines: [
        ...diff.map((d) =>
          d.before === undefined
            ? `${d.label} is new: ${d.after}`
            : d.after === undefined
              ? `${d.label} goes away: ${d.before}`
              : `${d.label}: ${d.before} → ${d.after}`,
        ),
        w.kind === "dialogue"
          ? "New talks follow this revision; active talks finish cleanly on the revision they started with."
          : w.kind === "quest"
            ? "New quest accepts follow this revision; players already mid-quest finish the revision they started."
            : w.kind === "scene"
              ? "New play-scene triggers follow this revision; players watching a scene finish the revision they started."
              : "Stations follow this revision immediately on the next step.",
      ],
      warnings: [
        ...unseen(w),
        ...(w.kind === "quest" &&
        (w.value as Quest).summary ===
          DEFINITION_KIND_SPECS.quest.template("").summary
          ? ["The summary still has the words of the example."]
          : []),
        "A published revision cannot be edited, only followed by another.",
      ],
      accept: `Publish revision ${row.latest + 1}`,
      run: async () => {
        await saveNow(true);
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
        if (now?.draftSha256)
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
  /** The name in the way the game keeps it, with a number when it is taken. */
  const newId = (kind: StoryKind, name: string) => {
    const base =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 70) || kind,
      taken = (id: string) =>
        !!rowOf(kind, id) || Object.hasOwn(kept(), `${kind}:${id}`);
    let id = base;
    for (let n = 2; taken(id); n++) id = `${base}-${n}`;
    return id;
  };
  /** A new story stands somewhere down the list once it is saved: that is where the list goes. */
  let showInList = "";
  const openDraft = (kind: StoryKind, id: string, value: StoryValue) => {
    selectStory(kind, id, value);
    if (work) keep(work, work.value);
    showInList = `${kind}:${id}`;
    saveSoon();
  };
  const offersOf = (id: string) =>
    storyUsedBy(allStories(), { kind: "quest", id }).filter(
      (ref) => ref.direction === "incoming" && ref.role === "offers",
    );
  /** Nobody can take a quest that no answer starts. */
  const isOffered = (id: string, q: Quest) =>
    isJobQuest(q) || !!q.begins || offersOf(id).length > 0;
  /** Writes the offer, the report and the thanks into what the giver says, and shows it. */
  const letGiverOffer = (id: string, q: Quest) => {
    const { dialogues } = allStories(),
      said = bestDialoguesForPerson(dialogues, q.giver)[0],
      talk = said ? dialogues.get(said) : undefined,
      npc = npcProfile(q.giver),
      name = npc?.name ?? q.giver,
      // Words that others say too stay as they are: this person gets their own.
      own = talk?.people.length === 1 && talk.people[0] === q.giver,
      offer = offerQuest(
        own
          ? talk
          : {
              ...(talk ??
                (DEFINITION_KIND_SPECS.dialogue.template(
                  "",
                ) as unknown as Dialogue)),
              name,
              people: [q.giver],
            },
        id,
        q,
      );
    if (!offer)
      return agree({
        title: `${nameText(name)} has no room for another quest`,
        lines: [
          "A page holds eight answers. Take one away in their conversation, or choose somebody else as the giver.",
        ],
        warnings: [],
        accept: "Good",
        run: async () => {},
      });
    if (own && said) {
      selectStory("dialogue", said);
      change(offer.talk, `Offer ${q.name}`);
    } else {
      const { off: _, ...on } = offer.talk;
      openDraft("dialogue", newId("dialogue", q.giver), on);
    }
    selection = { kind: "node", nodeId: offer.page };
    view.showNode(`node:${offer.page}`);
    ui.invalidate();
  };
  const askNew = () => {
    const writable = STORY_KINDS.filter((k) => may(k, "definition.write"));
    if (writable.length === 1) {
      naming_ = { kind: writable[0]!, value: "" };
      naming.open();
      return ui.invalidate();
    }
    host.choose(
      "Make a new conversation, quest, reaction, or scene",
      writable.map((k) => ({
        id: `new-${k}`,
        label:
          k === "dialogue"
            ? "New conversation"
            : k === "quest"
              ? "New quest"
              : k === "scene"
                ? "New scene"
                : "New reaction",
        detail:
          k === "dialogue"
            ? "Pages, answers, conditions and actions"
            : k === "quest"
              ? "Ordered steps, conditions, music and reward"
              : k === "scene"
                ? "Camera moves, fades, cast walking, speech and on-end effects"
                : "States, signals, conditions and actions",
        group: "Stories",
        icon: iconPainter(
          k === "dialogue"
            ? "chat"
            : k === "quest"
              ? "task-list"
              : k === "scene"
                ? "video"
                : "siren",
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
    change(next, "Add page");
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
          ...(["free", "failed", "locked"].includes(qt.state)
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
          ...(qt.fails.length
            ? [
                {
                  id: "fail",
                  label: "Goes wrong",
                  icon: "close" as const,
                  tone: "danger" as const,
                  press: () => {
                    qt.fail();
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
      trackOptions = (current: string | undefined) =>
        current && !tracks.some((t) => t.value === current)
          ? [{ value: current, label: `${current} (unlisted)` }, ...tracks]
          : tracks,
      diff = differences(),
      drafted = !!row?.draft || unsaved(),
      blocker = publishBlocker(w.kind);

    const err = (path: string) =>
      issues.find((i) => i.path === path || i.path.startsWith(path + "."))
        ?.message;
    // A field applies its text when it is left, and that must never land in another story.
    const edit = writable
      ? (value: StoryValue, label: string) => {
          if (work === w) change(value, label);
        }
      : undefined;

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
      const names = Object.keys(d.nodes).map((id) => pageName(d, id));
      const nodeOptions = Object.keys(d.nodes).map((id, i) => ({
        value: id,
        label:
          names.indexOf(names[i]!) === names.lastIndexOf(names[i]!)
            ? names[i]!
            : `${names[i]} (${id})`,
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
          // The first one that holds opens the talk, so their order counts.
          ...([-1, 1] as const).flatMap((by) =>
            writable && d.entries[idx + by]
              ? [
                  {
                    id: by < 0 ? "entry-up" : "entry-down",
                    label: by < 0 ? "Asked earlier" : "Asked later",
                    icon: iconPainter(by < 0 ? "arrow-up" : "arrow-down"),
                    action: () => {
                      const entries = [...d.entries];
                      entries.splice(idx + by, 0, ...entries.splice(idx, 1));
                      edit?.({ ...d, entries }, "Move opening");
                      selection = { kind: "entry", index: idx + by };
                    },
                  },
                ]
              : [],
          ),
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
        title = pageName(d, nid);
        detailText = "Page";
        icon = "chat";
        const updateNode = (patch: Partial<DialogueNode>, label: string) => {
          const next = { ...node, ...patch };
          if (!next.mood || next.mood === "neutral")
            delete (next as { mood?: unknown }).mood;
          if (!next.do?.length) delete (next as { do?: unknown }).do;
          if (!next.quest) delete (next as { quest?: unknown }).quest;
          if (!next.title) delete (next as { title?: unknown }).title;
          if (!next.cue) delete (next as { cue?: unknown }).cue;
          edit?.({ ...d, nodes: { ...d.nodes, [nid]: next } }, label);
        };
        tools = [
          ...(writable
            ? [
                {
                  id: "add-choice",
                  label: "Answer",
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
                    edit?.(
                      { ...d, nodes: rest },
                      `Remove “${pageName(d, nid)}”`,
                    );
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
                id: `node-${nid}-title`,
                label: "Page name",
                description: "Only authors see it. Blank = the first words.",
                kind: "text",
                max: 40,
                value: node.title ?? "",
                disabled: !writable,
                invalid: err(`nodes.${nid}.title`),
                onChange: (title) => updateNode({ title }, "Name the page"),
              },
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
                onChange: (text) =>
                  updateNode({ text }, `Edit “${pageName(d, nid)}”`),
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
                  updateNode(
                    { mood: mood as Mood },
                    `Change face of “${pageName(d, nid)}”`,
                  ),
              },
              {
                id: `node-${nid}-cue`,
                label: "Music",
                description: "This part holds while the page waits.",
                kind: "choice",
                value: node.cue ?? "",
                options: CUE_OPTIONS,
                disabled: !writable,
                invalid: err(`nodes.${nid}.cue`),
                onChange: (cue) =>
                  updateNode(
                    { cue: (cue || undefined) as Cue | undefined },
                    `Change music of “${pageName(d, nid)}”`,
                  ),
              },
              {
                id: `node-${nid}-quest`,
                label: "Shows quest",
                description: "Shown beside the words.",
                kind: "choice",
                value: node.quest ?? "",
                options: [
                  { value: "", label: "No quest" },
                  ...storyCatalogues().quests,
                ],
                disabled: !writable,
                invalid: err(`nodes.${nid}.quest`),
                onChange: (quest) =>
                  updateNode(
                    { quest: quest || undefined },
                    `Change quest of “${pageName(d, nid)}”`,
                  ),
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
              label: `Answer ${ci + 1}`,
              kind: "fact" as const,
              value: `${c.text} → ${c.go === TALK_END ? "the end" : pageName(d, c.go)}`,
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
        detailText = `Answer on “${pageName(d, nid)}”`;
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
            label: "Page",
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
                      "Remove answer",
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
                id: `choice-${cid}-hint-text`,
                label: "Words of the hint",
                kind: "text",
                max: 12,
                value: choice.hintText ?? "",
                disabled: !writable,
                invalid: err(`nodes.${nid}.choices.${ci}.hintText`),
                onChange: (hintText) =>
                  updateChoice(
                    { hintText: hintText || undefined },
                    "Edit words of the hint",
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
                id: "story-music",
                label: "Music",
                description: "Moves with the talk, page by page.",
                kind: "choice",
                value: d.music ?? "",
                options: trackOptions(d.music),
                disabled: !writable,
                invalid: err("music"),
                onChange: (track) => {
                  const next = { ...d };
                  if (track) next.music = track;
                  else delete (next as { music?: unknown }).music;
                  edit?.(next, "Change music");
                },
              },
              {
                id: "story-off",
                label: "In the game",
                description: "Off = players do not see it.",
                kind: "toggle",
                value: !d.off,
                disabled: !writable,
                onChange: (on) => {
                  const next = { ...d };
                  if (!on) next.off = true;
                  else delete (next as { off?: unknown }).off;
                  edit?.(next, on ? "Switch on" : "Switch off");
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

      if (
        !isJobQuest(q) &&
        selection.kind === "step" &&
        q.steps[selection.index]
      ) {
        const idx = selection.index,
          st = q.steps[idx]!;
        title = `Step ${idx + 1}`;
        detailText = `Step (${st.kind})`;
        icon =
          st.kind === "visit"
            ? "map-pin"
            : st.kind === "talk"
              ? "chat"
              : st.kind === "buy"
                ? "store"
                : st.kind === "until"
                  ? "check"
                  : "package";

        const replaceStep = (nextStep: QuestStep, label: string) =>
          edit?.(
            {
              ...q,
              steps: q.steps.map((s, i) =>
                i === idx ? stepInWords(nextStep, st) : s,
              ),
            },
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
                    options: cat.talkers,
                    disabled: !writable,
                    invalid: err(`steps.${idx}.person`),
                    onChange: (person) =>
                      replaceStep({ ...st, person }, "Change person"),
                  },
                ]
              : st.kind === "until"
                ? []
                : [
                    ...(st.kind === "deed"
                      ? [
                          {
                            id: `step-${idx}-deed`,
                            label: "Deed",
                            kind: "choice",
                            value: st.deed as string,
                            options: QUEST_DEEDS.map(({ id, label }) => ({
                              value: id,
                              label,
                            })),
                            disabled: !writable,
                            invalid: err(`steps.${idx}.deed`),
                            onChange: (deed) =>
                              replaceStep(
                                { ...st, deed: deed as QuestDeed },
                                "Change deed",
                              ),
                          } satisfies PropertyField,
                        ]
                      : []),
                    {
                      id: `step-${idx}-item`,
                      label: "Item",
                      kind: "choice",
                      value: st.item ?? "",
                      options:
                        st.kind === "deed"
                          ? [{ value: "", label: "Anything" }, ...cat.items]
                          : cat.items,
                      disabled: !writable,
                      invalid: err(`steps.${idx}.item`),
                      onChange: (item) =>
                        replaceStep(
                          st.kind === "deed"
                            ? withValue(st, "item", item || undefined)
                            : { ...st, item },
                          "Change item",
                        ),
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
                      ...(st.do ? { do: st.do } : {}),
                      ...(st.editor ? { editor: st.editor } : {}),
                    },
                    `Change step kind to ${nextKind}`,
                  );
                },
              },
              ...targetFields,
              ...stepTermFields(
                st,
                idx,
                err,
                edit ? (next, label) => replaceStep(next, label) : undefined,
              ),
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
                options: trackOptions(st.music),
                disabled: !writable,
                invalid: err(`steps.${idx}.music`),
                onChange: (track) => {
                  const next = { ...st };
                  if (track) (next as { music?: string }).music = track;
                  else delete (next as { music?: string }).music;
                  replaceStep(next, "Change step music");
                },
              },
              {
                id: `step-${idx}-id`,
                label: "Step ID",
                description: "Conditions elsewhere name the step by it.",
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
          actionListGroups({
            prefix: `step-${idx}-do`,
            title: "When it is done",
            actions: st.do,
            use: "request",
            allowShop: false,
            issues,
            path: `steps.${idx}.do`,
            onChange: edit
              ? (next, label) => replaceStep(withValue(st, "do", next), label)
              : undefined,
          }),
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
        const giver = npcProfile(q.giver)?.name ?? q.giver;
        tools = [
          ...(may("dialogue", "definition.write") && !isOffered(w.id, q)
            ? [
                {
                  id: "quest-offer",
                  label: `Let ${nameText(giver.split(" ")[0]!)} offer it`,
                  icon: iconPainter("chat"),
                  text: true,
                  action: () => letGiverOffer(w.id, q),
                },
              ]
            : []),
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
            options: cat.talkers,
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
            options: trackOptions(q.music),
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
            label: "In the game",
            description: "Off = players do not see it.",
            kind: "toggle",
            value: !q.off,
            disabled: !writable,
            onChange: (on) => {
              const next = { ...q };
              if (!on) next.off = true;
              else delete (next as { off?: unknown }).off;
              edit?.(next, on ? "Switch on" : "Switch off");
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
            ...questTermGroups(
              q,
              err,
              edit ? (next, label) => edit(next, label) : undefined,
            ),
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
    } else if (w.kind === "scene") {
      const sc = w.value as Scene;
      const cat = storyCatalogues();
      const actorOptions = sc.cast.map((a) => ({
        value: a.id,
        label:
          a.person === "player"
            ? `Player (${a.id})`
            : `${npcProfile(a.person)?.name ?? a.person} (${a.id})`,
      }));
      const personOptions = [
        { value: "player", label: "Player (their own look)" },
        ...cat.concretePeople,
      ];
      const tracks = musicOptions(music.listMusic());
      if (selection.kind === "actor") {
        const selectedActorId = selection.actorId;
        const idx = sc.cast.findIndex((a) => a.id === selectedActorId);
        const actor = idx >= 0 ? sc.cast[idx] : undefined;
        if (actor) {
          title = actor.id;
          detailText = "Cast member";
          icon = "user";
          const updateActor = (patch: Partial<SceneActor>, label: string) => {
            const nextCast = sc.cast.map((a, i) =>
              i === idx ? { ...a, ...patch } : a,
            );
            edit?.({ ...sc, cast: nextCast }, label);
          };
          tools = [
            {
              id: "scene-meta",
              label: "Scene settings",
              icon: iconPainter("video"),
              text: true,
              action: () => {
                selection = { kind: "story" };
                ui.invalidate();
              },
            },
            ...(writable && sc.cast.length > 1
              ? [
                  {
                    id: "del-actor",
                    label: "Remove actor",
                    icon: iconPainter("trash"),
                    text: true,
                    action: () => {
                      const nextCast = sc.cast.filter((_, i) => i !== idx);
                      edit?.({ ...sc, cast: nextCast }, `Remove ${actor.id}`);
                      selection = { kind: "story" };
                    },
                  } as ToolbarItem,
                ]
              : []),
          ];
          groups = [
            {
              id: `actor-${actor.id}`,
              title: "Cast member",
              fields: [
                {
                  id: `actor-${actor.id}-person`,
                  label: "Person",
                  kind: "choice",
                  value: actor.person,
                  options: personOptions,
                  disabled: !writable,
                  invalid: err(`cast.${idx}.person`),
                  onChange: (person) =>
                    updateActor({ person }, "Change cast person"),
                },
                {
                  id: `actor-${actor.id}-x`,
                  label: "X (m)",
                  kind: "number",
                  value: actor.x,
                  min: -500,
                  max: 500,
                  step: 0.5,
                  disabled: !writable,
                  invalid: err(`cast.${idx}.x`),
                  onChange: (x) => updateActor({ x }, "Move cast X"),
                },
                {
                  id: `actor-${actor.id}-y`,
                  label: "Y (m)",
                  kind: "number",
                  value: actor.y,
                  min: -500,
                  max: 500,
                  step: 0.5,
                  disabled: !writable,
                  invalid: err(`cast.${idx}.y`),
                  onChange: (y) => updateActor({ y }, "Move cast Y"),
                },
                {
                  id: `actor-${actor.id}-deck`,
                  label: "Deck",
                  kind: "number",
                  value: actor.deck ?? 0,
                  min: 0,
                  max: 8,
                  step: 1,
                  disabled: !writable,
                  invalid: err(`cast.${idx}.deck`),
                  onChange: (deck) =>
                    updateActor({ deck: Math.round(deck) }, "Change deck"),
                },
                {
                  id: `actor-${actor.id}-facing`,
                  label: "Facing (rad)",
                  kind: "number",
                  value: Number(actor.facing.toFixed(2)),
                  min: -6.3,
                  max: 6.3,
                  step: 0.15,
                  disabled: !writable,
                  invalid: err(`cast.${idx}.facing`),
                  onChange: (facing) =>
                    updateActor({ facing }, "Turn cast member"),
                },
                {
                  id: `actor-${actor.id}-pose`,
                  label: "Pose",
                  kind: "choice",
                  value: actor.pose ?? "stand",
                  options: SCENE_POSE_OPTIONS,
                  disabled: !writable,
                  invalid: err(`cast.${idx}.pose`),
                  onChange: (pose) =>
                    updateActor({ pose: pose as ScenePose }, "Change pose"),
                },
              ],
            },
          ];
        }
      } else if (selection.kind === "cue") {
        const selectedCueId = selection.cueId;
        const idx = sc.cues.findIndex((c) => c.id === selectedCueId);
        const cue = idx >= 0 ? sc.cues[idx] : undefined;
        if (cue) {
          title = cue.id;
          detailText = `${cue.kind.charAt(0).toUpperCase() + cue.kind.slice(1)} cue`;
          icon =
            cue.kind === "camera"
              ? "camera"
              : cue.kind === "fade"
                ? "eye"
                : cue.kind === "move"
                  ? "move"
                  : cue.kind === "turn"
                    ? "compass"
                    : cue.kind === "say"
                      ? "chat"
                      : "music";
          const updateCue = (nextCue: SceneCue, label: string) => {
            const nextCues = sc.cues.map((c, i) => (i === idx ? nextCue : c));
            edit?.({ ...sc, cues: nextCues }, label);
          };
          tools = [
            {
              id: "scene-meta",
              label: "Scene settings",
              icon: iconPainter("video"),
              text: true,
              action: () => {
                selection = { kind: "story" };
                ui.invalidate();
              },
            },
            {
              id: "jump-cue",
              label: "Jump playhead",
              icon: iconPainter("play"),
              text: true,
              action: () => {
                scenePlayheadMs = cue.atMs;
                ui.invalidate();
              },
            },
            ...(writable && sc.cues.length > 1
              ? [
                  {
                    id: "del-cue",
                    label: "Delete cue",
                    icon: iconPainter("trash"),
                    text: true,
                    action: () => {
                      const nextCues = sc.cues.filter((_, i) => i !== idx);
                      edit?.({ ...sc, cues: nextCues }, `Delete cue ${cue.id}`);
                      selection = nextCues[0]
                        ? { kind: "cue", cueId: nextCues[0]!.id }
                        : { kind: "story" };
                    },
                  } as ToolbarItem,
                ]
              : []),
          ];
          const fields: PropertyField[] = [
            {
              id: `cue-${cue.id}-at`,
              label: "Start (ms)",
              kind: "number",
              value: cue.atMs,
              min: 0,
              max: sc.durationMs,
              step: 100,
              disabled: !writable,
              invalid: err(`cues.${idx}.atMs`),
              onChange: (atMs) =>
                updateCue({ ...cue, atMs: Math.round(atMs) }, "Move cue"),
            },
          ];
          if (cue.kind === "camera") {
            fields.push(
              {
                id: `cue-${cue.id}-dur`,
                label: "Duration (ms)",
                kind: "number",
                value: cue.durationMs,
                min: 0,
                max: Math.max(0, sc.durationMs - cue.atMs),
                step: 100,
                disabled: !writable,
                invalid: err(`cues.${idx}.durationMs`),
                onChange: (durationMs) =>
                  updateCue(
                    { ...cue, durationMs: Math.round(durationMs) },
                    "Change camera duration",
                  ),
              },
              {
                id: `cue-${cue.id}-x`,
                label: "Target X (m)",
                kind: "number",
                value: cue.x,
                min: -500,
                max: 500,
                step: 0.5,
                disabled: !writable,
                invalid: err(`cues.${idx}.x`),
                onChange: (x) => updateCue({ ...cue, x }, "Change camera X"),
              },
              {
                id: `cue-${cue.id}-y`,
                label: "Target Y (m)",
                kind: "number",
                value: cue.y,
                min: -500,
                max: 500,
                step: 0.5,
                disabled: !writable,
                invalid: err(`cues.${idx}.y`),
                onChange: (y) => updateCue({ ...cue, y }, "Change camera Y"),
              },
              {
                id: `cue-${cue.id}-dist`,
                label: "Distance (m)",
                kind: "number",
                value: cue.distance ?? 10,
                min: 3,
                max: 24,
                step: 0.5,
                disabled: !writable,
                invalid: err(`cues.${idx}.distance`),
                onChange: (distance) =>
                  updateCue({ ...cue, distance }, "Change camera distance"),
              },
              {
                id: `cue-${cue.id}-pitch`,
                label: "Pitch (rad)",
                kind: "number",
                value: Number((cue.pitch ?? 0.72).toFixed(2)),
                min: 0.25,
                max: 1.35,
                step: 0.05,
                disabled: !writable,
                invalid: err(`cues.${idx}.pitch`),
                onChange: (pitch) =>
                  updateCue({ ...cue, pitch }, "Change camera pitch"),
              },
              {
                id: `cue-${cue.id}-ease`,
                label: "Motion",
                kind: "choice",
                value: cue.ease ?? "smooth",
                options: SCENE_EASE_OPTIONS,
                disabled: !writable,
                invalid: err(`cues.${idx}.ease`),
                onChange: (ease) =>
                  updateCue(
                    { ...cue, ease: ease as SceneEase },
                    "Change camera motion",
                  ),
              },
            );
          } else if (cue.kind === "fade") {
            fields.push(
              {
                id: `cue-${cue.id}-to`,
                label: "Fade",
                kind: "choice",
                value: cue.to,
                options: SCENE_FADE_OPTIONS,
                disabled: !writable,
                invalid: err(`cues.${idx}.to`),
                onChange: (to) =>
                  updateCue(
                    { ...cue, to: to as SceneFadeTarget },
                    "Change fade direction",
                  ),
              },
              {
                id: `cue-${cue.id}-dur`,
                label: "Duration (ms)",
                kind: "number",
                value: cue.durationMs,
                min: 350,
                max: 5000,
                step: 50,
                disabled: !writable,
                invalid: err(`cues.${idx}.durationMs`),
                onChange: (durationMs) =>
                  updateCue(
                    { ...cue, durationMs: Math.round(durationMs) },
                    "Change fade duration",
                  ),
              },
            );
          } else if (cue.kind === "move") {
            fields.push(
              {
                id: `cue-${cue.id}-actor`,
                label: "Actor",
                kind: "choice",
                value: cue.actor,
                options: actorOptions,
                disabled: !writable,
                invalid: err(`cues.${idx}.actor`),
                onChange: (actor) =>
                  updateCue({ ...cue, actor }, "Change walking actor"),
              },
              {
                id: `cue-${cue.id}-x`,
                label: "To X (m)",
                kind: "number",
                value: cue.x,
                min: -500,
                max: 500,
                step: 0.5,
                disabled: !writable,
                invalid: err(`cues.${idx}.x`),
                onChange: (x) => updateCue({ ...cue, x }, "Change walk X"),
              },
              {
                id: `cue-${cue.id}-y`,
                label: "To Y (m)",
                kind: "number",
                value: cue.y,
                min: -500,
                max: 500,
                step: 0.5,
                disabled: !writable,
                invalid: err(`cues.${idx}.y`),
                onChange: (y) => updateCue({ ...cue, y }, "Change walk Y"),
              },
              {
                id: `cue-${cue.id}-dur`,
                label: "Duration (ms)",
                kind: "number",
                value: cue.durationMs,
                min: 200,
                max: 30_000,
                step: 100,
                disabled: !writable,
                invalid: err(`cues.${idx}.durationMs`),
                onChange: (durationMs) =>
                  updateCue(
                    { ...cue, durationMs: Math.round(durationMs) },
                    "Change walk duration",
                  ),
              },
              {
                id: `cue-${cue.id}-speed`,
                label: "Pace",
                kind: "choice",
                value: cue.speed ?? "walk",
                options: SCENE_WALK_OPTIONS,
                disabled: !writable,
                invalid: err(`cues.${idx}.speed`),
                onChange: (speed) =>
                  updateCue(
                    { ...cue, speed: speed as SceneWalkSpeed },
                    "Change pace",
                  ),
              },
            );
          } else if (cue.kind === "turn") {
            fields.push(
              {
                id: `cue-${cue.id}-actor`,
                label: "Actor",
                kind: "choice",
                value: cue.actor,
                options: actorOptions,
                disabled: !writable,
                invalid: err(`cues.${idx}.actor`),
                onChange: (actor) =>
                  updateCue({ ...cue, actor }, "Change turning actor"),
              },
              {
                id: `cue-${cue.id}-look`,
                label: "Look at",
                kind: "choice",
                value: cue.lookAt ?? "",
                options: [
                  { value: "", label: "Fixed angle (radians)" },
                  ...actorOptions.filter((o) => o.value !== cue.actor),
                ],
                disabled: !writable,
                invalid: err(`cues.${idx}.lookAt`),
                onChange: (lookAt) => {
                  if (lookAt) {
                    const next = { ...cue, lookAt };
                    delete (next as { facing?: number }).facing;
                    updateCue(next, "Change look-at target");
                  } else {
                    const next = { ...cue, facing: cue.facing ?? 0 };
                    delete (next as { lookAt?: string }).lookAt;
                    updateCue(next, "Switch to fixed angle");
                  }
                },
              },
              ...(!cue.lookAt
                ? [
                    {
                      id: `cue-${cue.id}-facing`,
                      label: "Facing (rad)",
                      kind: "number",
                      value: Number((cue.facing ?? 0).toFixed(2)),
                      min: -6.3,
                      max: 6.3,
                      step: 0.15,
                      disabled: !writable,
                      invalid: err(`cues.${idx}.facing`),
                      onChange: (facing: number) =>
                        updateCue({ ...cue, facing }, "Change facing"),
                    } as PropertyField,
                  ]
                : []),
            );
          } else if (cue.kind === "say") {
            fields.push(
              {
                id: `cue-${cue.id}-actor`,
                label: "Speaker",
                kind: "choice",
                value: cue.actor,
                options: actorOptions,
                disabled: !writable,
                invalid: err(`cues.${idx}.actor`),
                onChange: (actor) =>
                  updateCue({ ...cue, actor }, "Change speaker"),
              },
              {
                id: `cue-${cue.id}-text`,
                label: "Line",
                kind: "text",
                max: 600,
                value: cue.text,
                disabled: !writable,
                invalid: err(`cues.${idx}.text`),
                onChange: (text) =>
                  updateCue({ ...cue, text }, "Edit speech line"),
              },
              {
                id: `cue-${cue.id}-mood`,
                label: "Mood",
                kind: "choice",
                value: cue.mood ?? "neutral",
                options: MOOD_OPTIONS,
                disabled: !writable,
                invalid: err(`cues.${idx}.mood`),
                onChange: (mood) =>
                  updateCue({ ...cue, mood: mood as Mood }, "Change mood"),
              },
              {
                id: `cue-${cue.id}-dur`,
                label: "Duration (ms)",
                kind: "number",
                value: cue.durationMs,
                min: 800,
                max: 15_000,
                step: 200,
                disabled: !writable,
                invalid: err(`cues.${idx}.durationMs`),
                onChange: (durationMs) =>
                  updateCue(
                    { ...cue, durationMs: Math.round(durationMs) },
                    "Change speech duration",
                  ),
              },
              {
                id: `cue-${cue.id}-bubble`,
                label: "Speech bubble",
                kind: "toggle",
                value: !!cue.bubble,
                disabled: !writable,
                onChange: (bubble) => {
                  const next = { ...cue };
                  if (bubble) next.bubble = true;
                  else delete (next as { bubble?: boolean }).bubble;
                  updateCue(next, "Toggle speech bubble");
                },
              },
            );
          } else if (cue.kind === "music") {
            fields.push({
              id: `cue-${cue.id}-track`,
              label: "Track",
              kind: "choice",
              value: cue.track,
              options: tracks,
              disabled: !writable,
              invalid: err(`cues.${idx}.track`),
              onChange: (track) =>
                updateCue({ ...cue, track }, "Change music cue"),
            });
          }
          groups = [{ id: `cue-${cue.id}`, title: detailText, fields }];
        }
      }
      if (!groups.length) {
        title = nameText(sc.name);
        detailText = "Scene";
        icon = "video";
        tools = sc.music
          ? [
              {
                id: "preview-scene-music",
                label: previewTrack === sc.music ? "Stop music" : "Hear music",
                icon: iconPainter(previewTrack === sc.music ? "stop" : "play"),
                text: true,
                action: () => togglePreviewMusic(sc.music!),
              },
            ]
          : [];
        groups = [
          {
            id: "scene-meta",
            title: "Scene",
            fields: [
              {
                id: "scene-name",
                label: "Name",
                kind: "text",
                max: 80,
                value: sc.name,
                disabled: !writable,
                invalid: err("name"),
                onChange: (name) => edit?.({ ...sc, name }, "Rename scene"),
              },
              {
                id: "scene-station",
                label: "Station",
                kind: "choice",
                value: sc.station,
                options: cat.stations,
                disabled: !writable,
                invalid: err("station"),
                onChange: (station) => {
                  const firstRoom =
                    roomsOfStation(station)[0]?.value ?? sc.room;
                  edit?.({ ...sc, station, room: firstRoom }, "Change station");
                },
              },
              {
                id: "scene-room",
                label: "Room",
                kind: "choice",
                value: sc.room,
                options: roomsOfStation(sc.station),
                disabled: !writable,
                invalid: err("room"),
                onChange: (room) => edit?.({ ...sc, room }, "Change room"),
              },
              {
                id: "scene-dur",
                label: "Duration (ms)",
                kind: "number",
                value: sc.durationMs,
                min: 1000,
                max: 60_000,
                step: 500,
                disabled: !writable,
                invalid: err("durationMs"),
                onChange: (durationMs) =>
                  edit?.(
                    { ...sc, durationMs: Math.round(durationMs) },
                    "Change scene duration",
                  ),
              },
              {
                id: "scene-music",
                label: "Music",
                kind: "choice",
                value: sc.music ?? "",
                options: tracks,
                disabled: !writable,
                invalid: err("music"),
                onChange: (track) => {
                  const next = { ...sc };
                  if (track) next.music = track;
                  else delete (next as { music?: string }).music;
                  edit?.(next, "Change scene music");
                },
              },
              {
                id: "scene-off",
                label: "In the game",
                description: "Off = players do not see it.",
                kind: "toggle",
                value: !sc.off,
                disabled: !writable,
                onChange: (on) => {
                  const next = { ...sc };
                  if (!on) next.off = true;
                  else delete (next as { off?: boolean }).off;
                  edit?.(next, on ? "Switch on" : "Switch off");
                },
              },
            ],
          },
          actionListGroups({
            prefix: "scene-on-end",
            title: "When done or skipped (server)",
            actions: sc.onEnd,
            use: "request",
            allowShop: false,
            issues,
            path: "onEnd",
            onChange: edit
              ? (onEnd, label) => edit({ ...sc, onEnd }, label)
              : undefined,
          }),
        ];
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
                label: "In the game",
                description: "Off = players do not see it.",
                kind: "toggle",
                value: !b.off,
                disabled: !writable,
                onChange: (on) => {
                  const next = { ...b };
                  if (!on) next.off = true;
                  else delete (next as { off?: unknown }).off;
                  edit?.(next, on ? "Switch on" : "Switch off");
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
      discard:
        (row?.draftSha256 || unsaved()) && writable ? discard : undefined,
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
                firstOf(w) ??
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
            : selKind === "scene"
              ? stories.scenes?.get(selId)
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
      } else if (selKind === "scene") {
        const sc = selStory as Scene;
        facts.push(
          {
            id: "board-place",
            label: "Place",
            kind: "fact",
            value: `${sc.station}.${sc.room}`,
          },
          {
            id: "board-timeline",
            label: "Timeline",
            kind: "fact",
            value: `${(sc.durationMs / 1000).toFixed(1)}s · ${sc.cast.length} cast · ${sc.cues.length} cues`,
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
        detail: `${selKind === "dialogue" ? "Conversation" : selKind === "quest" ? "Quest" : selKind === "scene" ? "Scene" : "Reaction"} · ${selId}`,
        icon:
          selKind === "dialogue"
            ? "chat"
            : selKind === "quest"
              ? "task-list"
              : selKind === "scene"
                ? "video"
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
    const scenes = (rows.get("scene") ?? []).map((r) => mapRow("scene", r));
    const hasErrors = allIssues.some((i) => i.severity === "error");
    return {
      total:
        dialogues.length + quests.length + behaviours.length + scenes.length,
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
          id: "scenes",
          label: "Scenes",
          icon: iconPainter("video"),
          badge: { label: String(scenes.length) },
          children: scenes,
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
                label: "Page",
                icon: iconPainter("add"),
                text: true,
                action: addLine,
              },
              {
                id: "add-choice",
                label: "Answer",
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
    if (w.kind === "scene") {
      const sc = w.value as Scene;
      const addActor = () => {
        const used = new Set(sc.cast.map((a) => a.id));
        let id = "actor-1";
        for (let n = 1; used.has(id); n++) id = `actor-${n}`;
        const hasPlayer = sc.cast.some((a) => a.person === "player");
        const nextActor: SceneActor = {
          id,
          person: hasPlayer
            ? (storyCatalogues().concretePeople[0]?.value ?? "keystone.general")
            : "player",
          x: sc.cast.length * 1.5,
          y: 0,
          deck: 0,
          facing: 0,
        };
        change({ ...sc, cast: [...sc.cast, nextActor] }, `Add actor ${id}`);
        selection = { kind: "actor", actorId: id };
      };
      const addCue = (kind: SceneCueKind) => {
        const cue = defaultSceneCue(kind, sc, scenePlayheadMs);
        change({ ...sc, cues: [...sc.cues, cue] }, `Add ${kind} cue`);
        selection = { kind: "cue", cueId: cue.id };
      };
      return [
        boardToggle,
        ...(writable
          ? [
              {
                id: "scene-add-actor",
                label: "Cast",
                icon: iconPainter("add"),
                text: true,
                action: addActor,
              },
              {
                id: "scene-add-cue",
                label: "Cue",
                icon: iconPainter("add"),
                text: true,
                action: () =>
                  host.choose("Add a timeline cue at the playhead", [
                    {
                      id: "cue-cam",
                      label: "Camera move or cut",
                      detail: "Calm pan or cut to a point on the deck",
                      group: "Scene cues",
                      icon: iconPainter("camera"),
                      run: () => addCue("camera"),
                    },
                    {
                      id: "cue-say",
                      label: "Speech line",
                      detail: "TalkWindow or floating speech bubble",
                      group: "Scene cues",
                      icon: iconPainter("chat"),
                      run: () => addCue("say"),
                    },
                    {
                      id: "cue-move",
                      label: "Cast walk",
                      detail: "Walk an actor (or player puppet) calmly",
                      group: "Scene cues",
                      icon: iconPainter("move"),
                      run: () => addCue("move"),
                    },
                    {
                      id: "cue-turn",
                      label: "Turn or look at",
                      detail: "Turn an actor toward another actor or angle",
                      group: "Scene cues",
                      icon: iconPainter("compass"),
                      run: () => addCue("turn"),
                    },
                    {
                      id: "cue-fade",
                      label: "Fade",
                      detail: "Smooth fade to black or clear (≥ 350 ms)",
                      group: "Scene cues",
                      icon: iconPainter("eye"),
                      run: () => addCue("fade"),
                    },
                    {
                      id: "cue-music",
                      label: "Music change",
                      detail: "Switch or stop the scene track",
                      group: "Scene cues",
                      icon: iconPainter("music"),
                      run: () => addCue("music"),
                    },
                  ]),
              },
            ]
          : []),
        {
          kind: "toggle",
          id: "scene-play",
          label: scenePlaying ? "Pause" : "Play",
          icon: iconPainter(scenePlaying ? "pause" : "play"),
          text: true,
          active: scenePlaying,
          change: (on) =>
            on ? startScenePlayback() : (stopScenePlayback(), ui.invalidate()),
        },
        {
          kind: "toggle",
          id: "scene-still",
          label: "Reduced motion",
          icon: iconPainter("eye"),
          text: true,
          active: sceneReducedMotion,
          change: (on) => {
            sceneReducedMotion = on;
            ui.invalidate();
          },
        },
        ...(host.tryScene
          ? [
              {
                id: "scene-try-game",
                label: "Try in game",
                icon: iconPainter("play"),
                text: true,
                ...(problems().length > 0 && {
                  disabledReason:
                    "Fix the scene issues before trying it in the game",
                }),
                action: () => {
                  stopScenePlayback();
                  host.tryScene?.(sc, () => ui.invalidate());
                },
              },
            ]
          : []),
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
    /** `at`: `kind:id` of the one to show. */
    open: (at?: string) => {
      const [kind, id = ""] = at?.split(":") ?? [];
      void loadAll().then(() => {
        if (at && rowOf(kind as StoryKind, id))
          selectStory(kind as StoryKind, id);
      });
    },
    any: () => kinds.length > 0,
    /** Where somebody has a part, with a way to each. */
    of(personId: string): PersonStory[] {
      const everybody = `${personId.slice(0, personId.indexOf("."))}.*`;
      return STORY_KINDS.flatMap((kind) =>
        (rows.get(kind) ?? []).flatMap((row) => {
          const story = parseStory(row.draft ?? row.published);
          if (!story) return [];
          const own =
              kind === "dialogue"
                ? (story as Dialogue).people.includes(personId)
                : kind === "quest"
                  ? (story as Quest).giver === personId ||
                    ("steps" in story &&
                      (story as StepQuest).steps.some(
                        (s) => s.kind === "talk" && s.person === personId,
                      ))
                  : kind === "scene" &&
                    (story as Scene).cast.some((a) => a.person === personId),
            shared =
              kind === "dialogue" &&
              (story as Dialogue).people.includes(everybody);
          return own || shared
            ? [
                {
                  ...{ kind, id: row.id, own },
                  name: story.name,
                  open: () => selectStory(kind, row.id),
                },
              ]
            : [];
        }),
      );
    },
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
                : kind === "scene"
                  ? "Scenes"
                  : "Reactions",
          icon: iconPainter(
            kind === "dialogue"
              ? "chat"
              : kind === "quest"
                ? "task-list"
                : kind === "scene"
                  ? "video"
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
      const timeline =
        !boardMode && work?.kind === "scene"
          ? buildSceneTimelineProps({
              id: work.id,
              scene: work.value as Scene,
              issues,
              playheadMs: scenePlayheadMs,
              playing: scenePlaying,
              reducedMotion: sceneReducedMotion,
              selection,
              selectCue: (cueId) => {
                selection = cueId ? { kind: "cue", cueId } : { kind: "story" };
                ui.invalidate();
              },
              selectActor: (actorId) => {
                selection = { kind: "actor", actorId };
                ui.invalidate();
              },
              scrub: (timeMs) => {
                stopScenePlayback();
                scenePlayheadMs = timeMs;
                ui.invalidate();
              },
              moveCue: may("scene", "definition.write")
                ? (cueId, atMs, done) => {
                    if (!work || work.kind !== "scene") return;
                    const sc = work.value as Scene;
                    const nextCues = sc.cues.map((c) =>
                      c.id === cueId ? { ...c, atMs } : c,
                    );
                    const next: Scene = { ...sc, cues: nextCues };
                    if (done) change(next, `Move cue ${cueId}`);
                    else put(next);
                  }
                : undefined,
            })
          : undefined;
      const graph = boardMode
        ? {
            key: `board:${boardFilter}`,
            ...storyBoardGraph(stories, allIssues, boardFilter),
          }
        : work && work.kind !== "scene"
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

      const fresh = work && `${work.kind}:${work.id}` === showInList;
      if (fresh && rowOf()) {
        view.reveal(showInList);
        showInList = "";
      }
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
        tools: [
          ...topTools(allIssues),
          ...(!boardMode && work && may(work.kind, "definition.write")
            ? [
                {
                  id: "copy-story",
                  label: "Make a copy",
                  icon: iconPainter("copy"),
                  text: true,
                  action: () => {
                    if (!work) return;
                    naming_ = {
                      kind: work.kind,
                      value: work.value.name,
                      copy: structuredClone(work.value),
                    };
                    naming.open();
                    ui.invalidate();
                  },
                },
              ]
            : []),
        ],
        graph,
        timeline,
        status:
          !boardMode && !work
            ? {
                kind: "empty",
                title: "Pick a conversation, quest, or reaction from the list",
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
          : work?.kind === "scene"
            ? (() => {
                const sc = work.value as Scene;
                const st = sceneStateAt(sc, scenePlayheadMs, {
                  reducedMotion: sceneReducedMotion,
                });
                return [
                  {
                    id: "sc-pos",
                    time: `${(st.timeMs / 1000).toFixed(1)}s`,
                    badge: st.speech ? "Speaking" : "Camera",
                    tone: st.speech ? "warning" : "primary",
                    text: st.speech
                      ? `Line: “${st.speech.text}” (${st.speech.bubble ? "speech bubble" : "TalkWindow"})`
                      : `Camera at (${st.camera.x.toFixed(1)}, ${st.camera.y.toFixed(1)}) · dist ${st.camera.distance.toFixed(1)}m · fade ${Math.round(st.fadeAlpha * 100)}%${st.music ? ` · music ${st.music}` : ""}`,
                  },
                ];
              })()
            : mergedTraces(),
        tracesTitle: boardMode
          ? "Story checks"
          : work?.kind === "scene"
            ? "Timeline readout"
            : undefined,
        tracesIcon: boardMode
          ? "shield"
          : work?.kind === "scene"
            ? "video"
            : undefined,
        tracesDetail: boardMode
          ? allIssues.length
            ? `${allIssues.length} finding${allIssues.length === 1 ? "" : "s"} · click to open`
            : "all checks passed"
          : work?.kind === "scene"
            ? sceneReducedMotion
              ? "reduced motion preview"
              : "live stage preview"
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
          title: n.copy
            ? "Name the copy (starts switched off)"
            : n.kind === "dialogue"
              ? "What is this conversation called?"
              : n.kind === "quest"
                ? "What is this quest called?"
                : n.kind === "scene"
                  ? "What is this scene called?"
                  : "What is this reaction called?",
          value: n.value,
          max: 60,
          acceptLabel: "Make a draft",
          change: (value) => {
            n.value = value;
            ui.invalidate();
          },
          accept: () => {
            const name = n.value.trim(),
              id = newId(n.kind, name);
            openDraft(n.kind, id, {
              ...(n.copy
                ? { ...n.copy, off: true }
                : DEFINITION_KIND_SPECS[n.kind].template(id)),
              name,
            } as unknown as StoryValue);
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
