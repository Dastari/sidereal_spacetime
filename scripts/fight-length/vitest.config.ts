import base from "../../vitest.config";

export default {
  ...base,
  root: new URL("../..", import.meta.url).pathname,
  test: {
    ...base.test,
    include: ["scripts/fight-length/*.measure.ts"],
    testTimeout: 1_500_000,
  },
};
