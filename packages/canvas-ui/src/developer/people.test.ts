import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "../kit/test-fixture";
import { createDeveloperPeople, type DeveloperPeopleProps } from "./people";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(over: Partial<DeveloperPeopleProps> = {}) {
  const f = kitFixture(1400, 800),
    view = createDeveloperPeople(f.ui, "people"),
    state: DeveloperPeopleProps = {
      outliner: {
        title: "People",
        icon: "users",
        nodes: [],
        total: 2,
        select: vi.fn(),
        goTo: vi.fn(),
      },
      tools: [],
      title: "Keystone",
      detail: "Draft",
      select: vi.fn(),
      move: vi.fn(),
      selected: "post:guard-1",
      floor: {
        bounds: [0, 0, 100, 100],
        rooms: [
          {
            id: "arrivals",
            name: "Arrivals",
            color: "#4fd1c5",
            outline: [
              { x: 10, y: 10 },
              { x: 90, y: 10 },
              { x: 90, y: 90 },
              { x: 10, y: 90 },
            ],
          },
        ],
        people: [
          {
            id: "post:guard-1",
            name: "Gate guard",
            icon: "user",
            color: "#4fd1c5",
            x: 50,
            y: 50,
            facing: 0,
            draggable: true,
          },
          {
            id: "shop:armoury",
            name: "Armoury",
            icon: "store",
            color: "#d4a660",
            x: 30,
            y: 30,
            facing: 0,
            draggable: false,
          },
        ],
        links: [
          {
            id: "mate-1",
            from: { x: 50, y: 50 },
            to: { x: 30, y: 30 },
          },
        ],
      },
      ...over,
    };
  f.ui.draw = () => view.draw({ x: 0, y: 0, w: 1400, h: 800 }, state);
  f.paint();
  const middle = (name: string) => {
    const { x, y, w, h } = f.find(name).rect;
    return { x: x + w / 2, y: y + h / 2 };
  };
  const pull = (name: string, dx: number, dy: number) => {
    const { x, y } = middle(name);
    f.pointer("pointermove", x, y);
    f.pointer("pointerdown", x, y);
    for (const part of [0.5, 1]) {
      f.pointer("pointermove", x + dx * part, y + dy * part);
      f.paint();
    }
    f.pointer("pointerup", x + dx, y + dy);
    f.paint();
  };
  return { ...f, state, pull };
}

it("selects people on the floor and drags a selected standing post", () => {
  const f = open();
  f.click("people-person-shop:armoury");
  expect(f.state.select).toHaveBeenLastCalledWith("shop:armoury");
  f.pull("people-person-post:guard-1", 40, -30);
  const [id, to, done] = vi.mocked(f.state.move!).mock.calls.at(-1)!;
  expect([id, done]).toEqual(["post:guard-1", true]);
  expect(to.x).toBeGreaterThan(50);
  expect(to.y).toBeGreaterThan(50);
});

it("places a new person on the floor when placing mode is active", () => {
  const put = vi.fn();
  const f = open({ placing: { label: "Click on a room floor", put } });
  f.clickAt(700, 420);
  expect(put).toHaveBeenCalledTimes(1);
});
