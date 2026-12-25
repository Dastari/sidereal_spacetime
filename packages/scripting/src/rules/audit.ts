/**
 * Reachability, dead-end and cross-story checks for conversations, quests and reactions (#876).
 * Pure rules over authored/draft definitions: finds shadowed openings, unreachable lines/states,
 * dialogue cycles with no exit, trap reaction states, unoffered/unfinishable quests, prerequisite
 * cycles, unknown quest references, and reverse "Used by" cross-links.
 */
import type { Behaviour } from "./behaviour";
import { dialogueFits, pageName, TALK_END, type Dialogue } from "./dialogue";
import { isJobQuest, type Quest } from "./quest";
import type { Scene } from "./scene";
import { parseText } from "./text";
import type { Action, Condition } from "./vocabulary";

export type StoryAuditKind = "dialogue" | "quest" | "behaviour" | "scene";
export type StoryAuditSeverity = "error" | "warning";

export type StoryAuditCode =
  | "shadowed-opening"
  | "unreachable-node"
  | "dead-end-cycle"
  | "conditional-dead-end"
  | "unreachable-state"
  | "trap-state"
  | "quest-not-offered"
  | "quest-no-finish"
  | "quest-prereq-cycle"
  | "unknown-quest-ref"
  | "unknown-scene-ref"
  | "duplicate-speaker";

export interface StoryAuditIssue {
  readonly severity: StoryAuditSeverity;
  readonly code: StoryAuditCode;
  readonly kind: StoryAuditKind;
  readonly id: string;
  readonly path: string;
  readonly message: string;
  readonly nodeId?: string;
}

export interface StoryCollection {
  readonly dialogues: ReadonlyMap<string, Dialogue>;
  readonly quests: ReadonlyMap<string, Quest>;
  readonly behaviours: ReadonlyMap<string, Behaviour>;
  readonly scenes?: ReadonlyMap<string, Scene>;
}

export type StoryLinkRole =
  | "offers"
  | "finishes"
  | "checks"
  | "shows"
  | "requires"
  | "talk-step"
  | "plays-scene";

export interface StoryCrossLink {
  readonly fromKind: StoryAuditKind;
  readonly fromId: string;
  readonly toKind: StoryAuditKind;
  readonly toId: string;
  readonly role: StoryLinkRole;
  readonly nodeId?: string;
  readonly choiceId?: string;
  readonly reachable: boolean;
}

export interface StoryReference {
  readonly kind: StoryAuditKind;
  readonly id: string;
  readonly name: string;
  readonly role: StoryLinkRole;
  readonly direction: "incoming" | "outgoing";
  readonly nodeId?: string;
  readonly choiceId?: string;
  readonly reachable: boolean;
}

function collectConditionQuests(c: Condition | undefined, out: string[]): void {
  if (!c) return;
  if ("all" in c) {
    for (const child of c.all) collectConditionQuests(child, out);
  } else if ("any" in c) {
    for (const child of c.any) collectConditionQuests(child, out);
  } else if ("not" in c) {
    collectConditionQuests(c.not, out);
  } else if (c.is === "quest") {
    out.push(c.quest);
  }
}

function collectTextQuests(text: string | undefined, out: string[]): void {
  if (!text) return;
  try {
    for (const part of parseText(text)) {
      if (part.type === "link" && part.kind === "quest") out.push(part.id);
    }
  } catch {
    // Structural validation reports syntax errors separately.
  }
}

function collectActionQuests(
  actions: readonly Action[] | undefined,
  out: { role: "offers" | "finishes"; quest: string }[],
): void {
  if (!actions) return;
  for (const a of actions) {
    if (a.do === "start-quest") out.push({ role: "offers", quest: a.quest });
    else if (a.do === "finish-quest")
      out.push({ role: "finishes", quest: a.quest });
  }
}

function collectActionScenes(
  actions: readonly Action[] | undefined,
  out: string[],
): void {
  if (!actions) return;
  for (const a of actions) {
    if (a.do === "play-scene") out.push(a.scene);
  }
}

/** Reachable node IDs in a dialogue, starting only from openings that are not shadowed. */
export function dialogueReachableNodes(dialogue: Dialogue): Set<string> {
  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const entry of dialogue.entries) {
    if (Object.hasOwn(dialogue.nodes, entry.go) && !reachable.has(entry.go)) {
      reachable.add(entry.go);
      queue.push(entry.go);
    }
    if (entry.when === undefined) break;
  }
  for (let i = 0; i < queue.length; i++) {
    const node = dialogue.nodes[queue[i]!];
    for (const choice of node?.choices ?? []) {
      if (
        choice.go !== TALK_END &&
        Object.hasOwn(dialogue.nodes, choice.go) &&
        !reachable.has(choice.go)
      ) {
        reachable.add(choice.go);
        queue.push(choice.go);
      }
    }
  }
  return reachable;
}

/** Checks a single conversation for shadowed openings, unreachable lines, and dead-end loops. */
export function dialogueGraphIssues(
  id: string,
  dialogue: Dialogue,
): StoryAuditIssue[] {
  const issues: StoryAuditIssue[] = [];
  let seenDefault = false;
  dialogue.entries.forEach((entry, i) => {
    if (seenDefault) {
      issues.push({
        severity: "warning",
        code: "shadowed-opening",
        kind: "dialogue",
        id,
        path: `entries.${i}`,
        message: "Never reached: an earlier opening has no condition",
      });
    } else if (entry.when === undefined) {
      seenDefault = true;
    }
  });

  const reachable = dialogueReachableNodes(dialogue);
  const names = Object.keys(dialogue.nodes);
  for (const name of names) {
    if (!reachable.has(name)) {
      issues.push({
        severity: "warning",
        code: "unreachable-node",
        kind: "dialogue",
        id,
        path: `nodes.${name}`,
        nodeId: name,
        message: `Page “${pageName(dialogue, name)}” is unreachable from any opening`,
      });
    }
  }

  // Reverse BFS from TALK_END to find every node that can eventually end the talk,
  // plus a stricter unconditional-only pass so players without met conditions cannot get trapped.
  const canExit = new Set<string>();
  const canExitAlways = new Set<string>();
  const rev = new Map<string, string[]>();
  const revAlways = new Map<string, string[]>();
  const exitQueue: string[] = [];
  const exitAlwaysQueue: string[] = [];
  for (const name of names) {
    const node = dialogue.nodes[name];
    for (const choice of node?.choices ?? []) {
      const unconditional = choice.when === undefined;
      if (choice.go === TALK_END) {
        if (!canExit.has(name)) {
          canExit.add(name);
          exitQueue.push(name);
        }
        if (unconditional && !canExitAlways.has(name)) {
          canExitAlways.add(name);
          exitAlwaysQueue.push(name);
        }
      } else if (Object.hasOwn(dialogue.nodes, choice.go)) {
        const list = rev.get(choice.go) ?? [];
        list.push(name);
        rev.set(choice.go, list);
        if (unconditional) {
          const alwaysList = revAlways.get(choice.go) ?? [];
          alwaysList.push(name);
          revAlways.set(choice.go, alwaysList);
        }
      }
    }
  }
  for (let i = 0; i < exitQueue.length; i++) {
    for (const prev of rev.get(exitQueue[i]!) ?? []) {
      if (!canExit.has(prev)) {
        canExit.add(prev);
        exitQueue.push(prev);
      }
    }
  }
  for (let i = 0; i < exitAlwaysQueue.length; i++) {
    for (const prev of revAlways.get(exitAlwaysQueue[i]!) ?? []) {
      if (!canExitAlways.has(prev)) {
        canExitAlways.add(prev);
        exitAlwaysQueue.push(prev);
      }
    }
  }
  for (const name of names) {
    if (!reachable.has(name)) continue;
    if (!canExit.has(name)) {
      issues.push({
        severity: "error",
        code: "dead-end-cycle",
        kind: "dialogue",
        id,
        path: `nodes.${name}`,
        nodeId: name,
        message: `Dead end: no path from “${pageName(dialogue, name)}” ends the talk`,
      });
    } else if (!canExitAlways.has(name)) {
      issues.push({
        severity: "warning",
        code: "conditional-dead-end",
        kind: "dialogue",
        id,
        path: `nodes.${name}`,
        nodeId: name,
        message: `May trap player: every exit from “${pageName(dialogue, name)}” requires a condition`,
      });
    }
  }
  return issues;
}

/** Reachable states in a reaction, starting from `behaviour.start`. */
export function behaviourReachableStates(behaviour: Behaviour): Set<string> {
  const reachable = new Set<string>();
  if (!Object.hasOwn(behaviour.states, behaviour.start)) return reachable;
  const queue = [behaviour.start];
  reachable.add(behaviour.start);
  for (let i = 0; i < queue.length; i++) {
    const state = behaviour.states[queue[i]!];
    for (const rule of state?.rules ?? []) {
      const next = rule.go;
      if (
        next &&
        Object.hasOwn(behaviour.states, next) &&
        !reachable.has(next)
      ) {
        reachable.add(next);
        queue.push(next);
      }
    }
  }
  return reachable;
}

/** Checks a single reaction for unreachable states and trap states that can never leave. */
export function behaviourGraphIssues(
  id: string,
  behaviour: Behaviour,
): StoryAuditIssue[] {
  const issues: StoryAuditIssue[] = [];
  const reachable = behaviourReachableStates(behaviour);
  for (const [stateId, state] of Object.entries(behaviour.states)) {
    if (!reachable.has(stateId)) {
      issues.push({
        severity: "warning",
        code: "unreachable-state",
        kind: "behaviour",
        id,
        path: `states.${stateId}`,
        nodeId: stateId,
        message: `State “${stateId}” is unreachable from “${behaviour.start}”`,
      });
      continue;
    }
    if (stateId !== behaviour.start) {
      const leaves = state.rules.some(
        (r) =>
          r.go !== undefined &&
          r.go !== stateId &&
          Object.hasOwn(behaviour.states, r.go),
      );
      if (!leaves) {
        issues.push({
          severity: "warning",
          code: "trap-state",
          kind: "behaviour",
          id,
          path: `states.${stateId}`,
          nodeId: stateId,
          message: `Trap state: no rule leaves “${stateId}” for another state`,
        });
      }
    }
  }
  return issues;
}

/** Enabled dialogues that win specificity for a given person ID (exact match beats `<plan>.*`). */
export function bestDialoguesForPerson(
  dialogues: ReadonlyMap<string, Dialogue>,
  personId: string,
): string[] {
  let best = 0;
  let winners: string[] = [];
  for (const [id, d] of dialogues) {
    if (d.off) continue;
    // Of two that name them, the one that is theirs alone, as on the server.
    const fit = dialogueFits(d, personId),
      score = fit && fit * 2 + (d.people.length === 1 ? 1 : 0);
    if (score > best) {
      best = score;
      winners = [id];
    } else if (score > 0 && score === best) {
      winners.push(id);
    }
  }
  return winners;
}

/** Extracts all cross-story references (dialogues ↔ quests, quest prerequisites, reactions → quests). */
export function storyCrossLinks(stories: StoryCollection): StoryCrossLink[] {
  const links: StoryCrossLink[] = [];
  const seen = new Set<string>();
  const add = (link: StoryCrossLink) => {
    const key = [
      link.fromKind,
      link.fromId,
      link.toKind,
      link.toId,
      link.role,
      link.nodeId ?? "",
      link.choiceId ?? "",
      link.reachable ? "1" : "0",
    ].join("|");
    if (seen.has(key)) return;
    seen.add(key);
    links.push(link);
  };

  for (const [dialogueId, dialogue] of stories.dialogues) {
    const reachable = dialogueReachableNodes(dialogue);
    let seenDefault = false;
    for (const entry of dialogue.entries) {
      const entryReachable = !seenDefault;
      if (entry.when === undefined) seenDefault = true;
      const condQuests: string[] = [];
      collectConditionQuests(entry.when, condQuests);
      for (const q of condQuests) {
        add({
          fromKind: "dialogue",
          fromId: dialogueId,
          toKind: "quest",
          toId: q,
          role: "checks",
          nodeId: Object.hasOwn(dialogue.nodes, entry.go)
            ? entry.go
            : undefined,
          reachable: entryReachable,
        });
      }
    }
    for (const [nodeId, node] of Object.entries(dialogue.nodes)) {
      const isReachable = reachable.has(nodeId);
      if (node.quest) {
        add({
          fromKind: "dialogue",
          fromId: dialogueId,
          toKind: "quest",
          toId: node.quest,
          role: "shows",
          nodeId,
          reachable: isReachable,
        });
      }
      const textQuests: string[] = [];
      collectTextQuests(node.text, textQuests);
      for (const q of textQuests) {
        add({
          fromKind: "dialogue",
          fromId: dialogueId,
          toKind: "quest",
          toId: q,
          role: "shows",
          nodeId,
          reachable: isReachable,
        });
      }
      const nodeActions: { role: "offers" | "finishes"; quest: string }[] = [];
      collectActionQuests(node.do, nodeActions);
      for (const act of nodeActions) {
        add({
          fromKind: "dialogue",
          fromId: dialogueId,
          toKind: "quest",
          toId: act.quest,
          role: act.role,
          nodeId,
          reachable: isReachable,
        });
      }
      const nodeScenes: string[] = [];
      collectActionScenes(node.do, nodeScenes);
      for (const scId of nodeScenes) {
        add({
          fromKind: "dialogue",
          fromId: dialogueId,
          toKind: "scene",
          toId: scId,
          role: "plays-scene",
          nodeId,
          reachable: isReachable,
        });
      }
      for (const choice of node.choices) {
        const condQuests: string[] = [];
        collectConditionQuests(choice.when, condQuests);
        for (const q of condQuests) {
          add({
            fromKind: "dialogue",
            fromId: dialogueId,
            toKind: "quest",
            toId: q,
            role: "checks",
            nodeId,
            choiceId: choice.id,
            reachable: isReachable,
          });
        }
        const choiceActions: {
          role: "offers" | "finishes";
          quest: string;
        }[] = [];
        collectActionQuests(choice.do, choiceActions);
        for (const act of choiceActions) {
          add({
            fromKind: "dialogue",
            fromId: dialogueId,
            toKind: "quest",
            toId: act.quest,
            role: act.role,
            nodeId,
            choiceId: choice.id,
            reachable: isReachable,
          });
        }
        const choiceScenes: string[] = [];
        collectActionScenes(choice.do, choiceScenes);
        for (const scId of choiceScenes) {
          add({
            fromKind: "dialogue",
            fromId: dialogueId,
            toKind: "scene",
            toId: scId,
            role: "plays-scene",
            nodeId,
            choiceId: choice.id,
            reachable: isReachable,
          });
        }
      }
    }
  }

  for (const [questId, quest] of stories.quests) {
    const summaryQuests: string[] = [];
    collectTextQuests(quest.summary, summaryQuests);
    for (const q of summaryQuests) {
      add({
        fromKind: "quest",
        fromId: questId,
        toKind: "quest",
        toId: q,
        role: "shows",
        reachable: true,
      });
    }
    if (!isJobQuest(quest)) {
      const reqs: string[] = [];
      collectConditionQuests(quest.when, reqs);
      for (const step of quest.steps) {
        collectConditionQuests(step.when, reqs);
        const stepScenes: string[] = [];
        collectActionScenes(step.do, stepScenes);
        for (const scId of stepScenes) {
          add({
            fromKind: "quest",
            fromId: questId,
            toKind: "scene",
            toId: scId,
            role: "plays-scene",
            nodeId: step.id,
            reachable: true,
          });
        }
        if (step.kind === "talk") {
          for (const dId of bestDialoguesForPerson(
            stories.dialogues,
            step.person,
          )) {
            add({
              fromKind: "quest",
              fromId: questId,
              toKind: "dialogue",
              toId: dId,
              role: "talk-step",
              nodeId: step.id,
              reachable: true,
            });
          }
        }
      }
      for (const req of reqs) {
        add({
          fromKind: "quest",
          fromId: questId,
          toKind: "quest",
          toId: req,
          role: "requires",
          reachable: true,
        });
      }
    }
  }

  for (const [behaviourId, behaviour] of stories.behaviours) {
    const reachable = behaviourReachableStates(behaviour);
    for (const [stateId, state] of Object.entries(behaviour.states)) {
      const isReachable = reachable.has(stateId);
      for (const rule of state.rules) {
        const condQuests: string[] = [];
        collectConditionQuests(rule.when, condQuests);
        for (const q of condQuests) {
          add({
            fromKind: "behaviour",
            fromId: behaviourId,
            toKind: "quest",
            toId: q,
            role: "checks",
            nodeId: stateId,
            reachable: isReachable,
          });
        }
        const ruleScenes: string[] = [];
        collectActionScenes(rule.do, ruleScenes);
        for (const scId of ruleScenes) {
          add({
            fromKind: "behaviour",
            fromId: behaviourId,
            toKind: "scene",
            toId: scId,
            role: "plays-scene",
            nodeId: stateId,
            reachable: isReachable,
          });
        }
      }
    }
  }

  for (const [sceneId, scene] of stories.scenes ?? []) {
    const endQuests: { role: "offers" | "finishes"; quest: string }[] = [];
    collectActionQuests(scene.onEnd, endQuests);
    for (const act of endQuests) {
      add({
        fromKind: "scene",
        fromId: sceneId,
        toKind: "quest",
        toId: act.quest,
        role: act.role,
        reachable: true,
      });
    }
    for (const cue of scene.cues) {
      if (cue.kind !== "say") continue;
      const cueQuests: string[] = [];
      collectTextQuests(cue.text, cueQuests);
      for (const q of cueQuests) {
        add({
          fromKind: "scene",
          fromId: sceneId,
          toKind: "quest",
          toId: q,
          role: "shows",
          nodeId: cue.id,
          reachable: true,
        });
      }
    }
  }

  return links;
}

/** Whole-set story audit: per-story graph checks + cross-story quest/dialogue integrity. */
export function storySetIssues(stories: StoryCollection): StoryAuditIssue[] {
  const issues: StoryAuditIssue[] = [];

  for (const [id, dialogue] of stories.dialogues) {
    issues.push(...dialogueGraphIssues(id, dialogue));
  }
  for (const [id, behaviour] of stories.behaviours) {
    issues.push(...behaviourGraphIssues(id, behaviour));
  }

  // Detect duplicate explicit speaker claims across enabled dialogues.
  const speakerClaims = new Map<string, string[]>();
  for (const [id, dialogue] of stories.dialogues) {
    if (dialogue.off) continue;
    for (const person of dialogue.people) {
      const list = speakerClaims.get(person) ?? [];
      if (!list.includes(id)) list.push(id);
      speakerClaims.set(person, list);
    }
  }
  for (const [person, all] of speakerClaims) {
    // Whoever has words of their own says those, whatever they share with others.
    const own = all.filter(
        (id) => stories.dialogues.get(id)!.people.length === 1,
      ),
      owners = own.length ? own : all;
    if (owners.length > 1) {
      for (const id of owners) {
        issues.push({
          severity: "warning",
          code: "duplicate-speaker",
          kind: "dialogue",
          id,
          path: "people",
          message: `Speaker “${person}” is claimed by multiple conversations: ${owners.join(", ")}`,
        });
      }
    }
  }

  const links = storyCrossLinks(stories);

  // Unknown quest or scene references.
  const reportedUnknown = new Set<string>();
  for (const link of links) {
    if (link.toKind === "quest" && !stories.quests.has(link.toId)) {
      const key = `${link.fromKind}:${link.fromId}:quest:${link.toId}:${link.nodeId ?? ""}`;
      if (reportedUnknown.has(key)) continue;
      reportedUnknown.add(key);
      issues.push({
        severity: "error",
        code: "unknown-quest-ref",
        kind: link.fromKind,
        id: link.fromId,
        path: link.nodeId
          ? link.fromKind === "dialogue"
            ? `nodes.${link.nodeId}`
            : link.fromKind === "behaviour"
              ? `states.${link.nodeId}`
              : "when"
          : "when",
        nodeId: link.nodeId,
        message: `References unknown quest “${link.toId}”`,
      });
    } else if (
      link.toKind === "scene" &&
      stories.scenes &&
      !stories.scenes.has(link.toId)
    ) {
      const key = `${link.fromKind}:${link.fromId}:scene:${link.toId}:${link.nodeId ?? ""}`;
      if (reportedUnknown.has(key)) continue;
      reportedUnknown.add(key);
      issues.push({
        severity: "error",
        code: "unknown-scene-ref",
        kind: link.fromKind,
        id: link.fromId,
        path: link.nodeId
          ? link.fromKind === "dialogue"
            ? `nodes.${link.nodeId}`
            : link.fromKind === "behaviour"
              ? `states.${link.nodeId}`
              : "steps"
          : "steps",
        nodeId: link.nodeId,
        message: `References unknown scene “${link.toId}”`,
      });
    }
  }

  // Quest offer / finish reachability through the giver's winning enabled conversation(s).
  for (const [questId, quest] of stories.quests) {
    if (quest.off) continue;
    const { begins, ends } = isJobQuest(quest) ? {} : quest;
    if (begins && ends) continue;
    const giverDialogues = bestDialoguesForPerson(
      stories.dialogues,
      quest.giver,
    );
    if (!giverDialogues.length) {
      issues.push({
        severity: "warning",
        code: "quest-not-offered",
        kind: "quest",
        id: questId,
        path: "giver",
        message: `Nobody offers it: no conversation that is in the game has “${quest.giver}” as its speaker`,
      });
      continue;
    }
    const giverSet = new Set(giverDialogues);
    const hasOffer = links.some(
      (l) =>
        l.fromKind === "dialogue" &&
        giverSet.has(l.fromId) &&
        l.toKind === "quest" &&
        l.toId === questId &&
        l.role === "offers" &&
        l.reachable,
    );
    if (!hasOffer && !begins) {
      issues.push({
        severity: "warning",
        code: "quest-not-offered",
        kind: "quest",
        id: questId,
        path: "giver",
        message: `Nobody offers it: no answer in ${giverDialogues.join(", ")} starts it`,
      });
    }
    const hasFinish = links.some(
      (l) =>
        l.fromKind === "dialogue" &&
        giverSet.has(l.fromId) &&
        l.toKind === "quest" &&
        l.toId === questId &&
        l.role === "finishes" &&
        l.reachable,
    );
    if (!hasFinish && !ends) {
      issues.push({
        severity: "warning",
        code: "quest-no-finish",
        kind: "quest",
        id: questId,
        path: "giver",
        message: `It cannot be handed in: no answer in ${giverDialogues.join(", ")} finishes it`,
      });
    }
  }

  // Quest prerequisite cycles (`quest --requires--> quest`).
  const prereqs = new Map<string, string[]>();
  for (const link of links) {
    if (
      link.fromKind === "quest" &&
      link.toKind === "quest" &&
      link.role === "requires" &&
      stories.quests.has(link.toId)
    ) {
      const list = prereqs.get(link.fromId) ?? [];
      if (!list.includes(link.toId)) list.push(link.toId);
      prereqs.set(link.fromId, list);
    }
  }
  const inCycle = new Set<string>();
  const cyclePath = new Map<string, string>();
  for (const start of stories.quests.keys()) {
    const stack: string[] = [start];
    const visited = new Set<string>();
    const dfs = (curr: string): boolean => {
      for (const next of prereqs.get(curr) ?? []) {
        if (next === start) {
          cyclePath.set(start, [...stack, start].join(" → "));
          return true;
        }
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
          if (dfs(next)) return true;
          stack.pop();
        }
      }
      return false;
    };
    if (dfs(start)) inCycle.add(start);
  }
  for (const questId of inCycle) {
    issues.push({
      severity: "error",
      code: "quest-prereq-cycle",
      kind: "quest",
      id: questId,
      path: "when",
      message: `Prerequisite cycle: ${cyclePath.get(questId)}`,
    });
  }

  return issues;
}

const ROLE_ORDER: Readonly<Record<StoryLinkRole, number>> = {
  offers: 0,
  finishes: 1,
  "plays-scene": 2,
  requires: 3,
  "talk-step": 4,
  shows: 5,
  checks: 6,
};

function storyName(
  stories: StoryCollection,
  kind: StoryAuditKind,
  id: string,
): string {
  if (kind === "dialogue") return stories.dialogues.get(id)?.name ?? id;
  if (kind === "quest") return stories.quests.get(id)?.name ?? id;
  if (kind === "scene") return stories.scenes?.get(id)?.name ?? id;
  return stories.behaviours.get(id)?.name ?? id;
}

/** Reverse ("Used by") and outgoing references for a single story, deduplicated and ordered for 1-click navigation. */
export function storyUsedBy(
  stories: StoryCollection,
  target: { readonly kind: StoryAuditKind; readonly id: string },
): StoryReference[] {
  const links = storyCrossLinks(stories);
  const bySpot = new Map<string, StoryReference>();
  const add = (ref: StoryReference) => {
    const key = `${ref.direction}|${ref.kind}|${ref.id}|${ref.nodeId ?? ""}`;
    const prev = bySpot.get(key);
    if (!prev || ROLE_ORDER[ref.role] < ROLE_ORDER[prev.role]) {
      bySpot.set(key, ref);
    }
  };
  for (const link of links) {
    if (link.toKind === target.kind && link.toId === target.id) {
      add({
        kind: link.fromKind,
        id: link.fromId,
        name: storyName(stories, link.fromKind, link.fromId),
        role: link.role,
        direction: "incoming",
        nodeId: link.nodeId,
        choiceId: link.choiceId,
        reachable: link.reachable,
      });
    } else if (link.fromKind === target.kind && link.fromId === target.id) {
      if (
        (link.toKind === "dialogue" && !stories.dialogues.has(link.toId)) ||
        (link.toKind === "quest" && !stories.quests.has(link.toId)) ||
        (link.toKind === "behaviour" && !stories.behaviours.has(link.toId)) ||
        (link.toKind === "scene" && !stories.scenes?.has(link.toId))
      )
        continue;
      add({
        kind: link.toKind,
        id: link.toId,
        name: storyName(stories, link.toKind, link.toId),
        role: link.role,
        direction: "outgoing",
        nodeId: link.nodeId,
        choiceId: link.choiceId,
        reachable: link.reachable,
      });
    }
  }
  return [...bySpot.values()].sort((a, b) => {
    if (a.direction !== b.direction) return a.direction === "incoming" ? -1 : 1;
    if (ROLE_ORDER[a.role] !== ROLE_ORDER[b.role])
      return ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
    return a.name.localeCompare(b.name);
  });
}
