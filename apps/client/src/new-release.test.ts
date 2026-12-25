import { expect, test } from "vitest";
import { programOf } from "./new-release";

test("a release that changes one part loaded later is another program", () => {
  const page = (part: string) =>
    `<script src="/assets/asset-list-11111111.js"></script><script type="importmap">{"imports":{"/assets/shop.js":"/assets/shop-${part}.js"}}</script><script type="module" crossorigin src="/assets/index-22222222.js"></script>`;
  expect(programOf(page("aaaaaaaa"))).toBe(programOf(page("aaaaaaaa")));
  expect(programOf(page("aaaaaaaa"))).not.toBe(programOf(page("bbbbbbbb")));
  expect(programOf("<h1>Bad gateway</h1>")).toBe("");
});
