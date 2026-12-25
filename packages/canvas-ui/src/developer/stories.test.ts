import { afterEach, describe, expect, test, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { iconPainter } from "../kit/display/icon";
import { createDeveloperStories, storiesLayout } from "./stories";

describe("storiesLayout", () => {
  test("places outliner, graph, trace panel, and inspector on desktop", () => {
    const l = storiesLayout({ x: 0, y: 0, w: 1440, h: 860 }, true);
    expect(l.outliner?.w).toBe(276);
    expect(l.form?.w).toBeGreaterThanOrEqual(320);
    expect(l.traces?.h).toBeGreaterThan(100);
    expect(l.center.w).toBeGreaterThan(400);
    expect(l.center.x + l.center.w).toBeLessThan(l.form!.x);
  });

  test("collapses cleanly on narrow screens", () => {
    const l = storiesLayout({ x: 0, y: 0, w: 680, h: 700 }, true);
    expect(l.outliner).toBeUndefined();
    expect(l.traces).toBeUndefined();
    expect(l.form?.y).toBeGreaterThan(l.center.y);
  });

  test("reserves space above an open TalkWindow at 1440x900 without hiding graph, traces, or inspector", () => {
    const reserve = 312;
    const l = storiesLayout({ x: 0, y: 52, w: 1440, h: 820 }, true, reserve);
    const limit = 52 + 820 - reserve;
    expect(l.outliner!.y + l.outliner!.h).toBeLessThanOrEqual(limit);
    expect(l.center.y + l.center.h).toBeLessThanOrEqual(limit);
    expect(l.traces).toBeDefined();
    expect(l.traces!.y + l.traces!.h).toBeLessThanOrEqual(limit);
    expect(l.form!.y + l.form!.h).toBeLessThanOrEqual(limit);
  });
});

describe("createDeveloperStories", () => {
  let kit: ReturnType<typeof kitFixture> | undefined;
  afterEach(() => {
    kit?.ui.dispose();
    vi.unstubAllGlobals();
    kit = undefined;
  });

  test("draws nodes, edges, traces, and fires selection and publish", () => {
    kit = kitFixture(1440, 860);
    const { ui } = kit;
    const stories = createDeveloperStories(ui, "test-stories");
    const select = vi.fn();
    const publish = vi.fn();

    ui.draw = () => {
      stories.draw(
        { x: 0, y: 0, w: 1440, h: 860 },
        {
          outliner: {
            title: "Stories",
            icon: "chat",
            nodes: [
              {
                id: "conversations",
                label: "Conversations",
                children: [
                  {
                    id: "dialogue:general-keystone",
                    label: "General goods on Keystone",
                    badge: { label: "Draft", tone: "warning" },
                  },
                ],
              },
              {
                id: "quests",
                label: "Quests",
                children: [
                  {
                    id: "quest:placeholder",
                    label: "Coming with #879",
                    detail: "Managed in the quests branch",
                  },
                ],
              },
              {
                id: "reactions",
                label: "Reactions",
                children: [
                  {
                    id: "behaviour:raised-weapon",
                    label: "Raised weapon in a public room",
                  },
                ],
              },
            ],
            total: 2,
            selected: "dialogue:general-keystone",
            select: () => {},
            goTo: () => {},
          },
          tools: [
            {
              id: "add-line",
              label: "Line",
              icon: iconPainter("add"),
              text: true,
              action: () => {},
            },
          ],
          graph: {
            key: "dialogue:general-keystone",
            nodes: [
              {
                id: "node:hello",
                kind: "line",
                title: "hello",
                subtitle: "We have not talked before.",
                icon: "chat",
                x: 0,
                y: 80,
                draggable: true,
              },
              {
                id: "node:end",
                kind: "end",
                title: "Goodbye",
                subtitle: "Ends the talk",
                x: 0,
                y: -80,
              },
            ],
            edges: [
              {
                id: "e1",
                from: "node:hello",
                to: "node:end",
                label: "I have to go.",
              },
            ],
          },
          selected: "node:hello",
          select,
          traces: [
            {
              id: "t1",
              time: "08:41",
              badge: "Started",
              tone: "success",
              text: "Opened with hello.",
            },
          ],
          form: {
            title: "hello",
            detail: "Line",
            icon: "chat",
            tools: [],
            groups: [
              {
                id: "say",
                title: "They say",
                fields: [
                  {
                    id: "text",
                    label: "Text",
                    kind: "text",
                    value: "We have not talked before.",
                    onChange: () => {},
                  },
                ],
              },
            ],
            problems: [],
            changes: [
              {
                id: "nodes.hello.text",
                label: "hello: Text",
                before: "Old",
                after: "We have not talked before.",
              },
            ],
            publish: { label: "Publish revision 1…", run: publish },
          },
        },
      );
    };

    ui.paint();
    const nodeHit = ui.hits.find(
      (h) => h.id === "test-stories-node-node:hello",
    );
    expect(nodeHit).toBeDefined();
    nodeHit!.action?.();
    expect(select).toHaveBeenCalledWith("node:hello");

    const pubHit = ui.hits.find((h) => h.id === "test-stories-publish");
    expect(pubHit).toBeDefined();
    pubHit!.action?.();
    expect(publish).toHaveBeenCalled();
  });

  test("a window without room for the list opens it with a button, and a choice shuts it", () => {
    kit = kitFixture(960, 540);
    const { ui, paint, find } = kit;
    const row = "s-list:quest:one";
    const stories = createDeveloperStories(ui, "s"),
      select = vi.fn();
    ui.draw = () =>
      stories.draw(
        { x: 0, y: 0, w: 960, h: 540 },
        {
          outliner: {
            title: "Stories",
            nodes: [{ id: "quest:one", label: "One" }],
            total: 1,
            select,
            goTo: select,
          },
          tools: [],
          graph: { key: "k", nodes: [], edges: [] },
          select: () => {},
          traces: [],
          form: {
            ...{ title: "Hello", detail: "Line", icon: "chat" as const },
            ...{ tools: [], groups: [], problems: [], changes: [] },
          },
        },
      );

    paint();
    expect(() => find(row)).toThrow();
    kit.click("List");
    kit.click(row);
    expect(select).toHaveBeenCalledWith("quest:one");
    expect(() => find(row)).toThrow();
  });

  test("arrows go from box to box, also out of sight, and a phone gives the whole room to the list", () => {
    kit = kitFixture(390, 760);
    const { ui, paint } = kit;
    const stories = createDeveloperStories(ui, "s"),
      box = (id: string, x: number, y: number) => ({
        ...{ id, x, y, title: id, kind: "line" as const },
      });
    ui.draw = () =>
      stories.draw(
        { x: 0, y: 0, w: 390, h: 760 },
        {
          outliner: {
            title: "Stories",
            nodes: [{ id: "quest:one", label: "One" }],
            total: 1,
            select: () => {},
            goTo: () => {},
          },
          tools: [],
          graph: {
            key: "k",
            nodes: [box("a", 0, 0), box("b", 0, -120), box("c", 900, -120)],
            edges: [],
          },
          select: () => {},
          traces: [],
          form: {
            ...{ title: "Hello", detail: "Line", icon: "chat" as const },
            ...{ tools: [], groups: [], problems: [], changes: [] },
            publish: { label: "Publish", run: () => {} },
          },
        },
      );
    stories.showNode("a");
    paint();
    ui.focus = "s-node-a";
    ui.keyboard = true;
    const arrow = (key: string) => {
      const used = ui.hits.find((h) => h.id === ui.focus)!.key!({
        key,
        code: key,
        repeat: false,
      } as never);
      paint();
      return used;
    };
    expect(arrow("ArrowDown")).toBe(true);
    expect(arrow("ArrowRight")).toBe(true);
    expect(ui.focus).toBe("s-node-c");
    expect(ui.hits.some((h) => h.id === "s-node-c")).toBe(true);
    // At the edge the arrow leaves the graph.
    expect(arrow("ArrowRight")).toBe(false);
    kit.click("List");
    expect(ui.hits.some((h) => h.id === "s-publish")).toBe(false);
    kit.click("s-list:quest:one");
    expect(ui.hits.some((h) => h.id === "s-publish")).toBe(true);
  });

  test("draws clickable Used by links and clickable check rows", () => {
    kit = kitFixture(1440, 860);
    const { ui } = kit;
    const stories = createDeveloperStories(ui, "board-stories");
    const openLink = vi.fn();
    const openTrace = vi.fn();

    ui.draw = () => {
      stories.draw(
        { x: 0, y: 0, w: 1440, h: 860 },
        {
          outliner: {
            title: "Stories",
            icon: "chat",
            nodes: [],
            total: 0,
            select: () => {},
            goTo: () => {},
          },
          tools: [],
          graph: {
            key: "board",
            nodes: [
              {
                id: "quest:demo",
                kind: "opening",
                title: "Demo quest",
                subtitle: "Lv 1",
                tone: "warning",
                x: 0,
                y: 0,
              },
            ],
            edges: [],
          },
          selected: "quest:demo",
          select: () => {},
          tracesTitle: "Story checks",
          tracesIcon: "shield",
          traces: [
            {
              id: "chk-1",
              time: "Warn",
              badge: "Not offered",
              tone: "warning",
              text: "Demo quest has no reachable start-quest.",
              press: openTrace,
            },
          ],
          form: {
            title: "Demo quest",
            detail: "Quest",
            icon: "task-list",
            tools: [],
            groups: [],
            linksTitle: "Used by",
            links: [
              {
                id: "ref-1",
                label: "General goods on Keystone",
                detail: "Node find-your-feet-offer",
                badge: "Offers",
                tone: "primary",
                icon: "chat",
                press: openLink,
              },
            ],
            problems: [],
            changes: [],
          },
        },
      );
    };

    ui.paint();
    const linkHit = ui.hits.find((h) => h.id === "board-stories-link-ref-1");
    expect(linkHit).toBeDefined();
    linkHit!.action?.();
    expect(openLink).toHaveBeenCalledTimes(1);

    const traceHit = ui.hits.find((h) => h.id === "board-stories-trace-chk-1");
    expect(traceHit).toBeDefined();
    traceHit!.action?.();
    expect(openTrace).toHaveBeenCalledTimes(1);
  });
});
