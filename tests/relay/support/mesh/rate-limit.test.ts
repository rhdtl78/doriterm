import { expect, test } from "bun:test";
import { refusals } from "./rate-limit.ts";

test("a 4429 is a rate limit unless its reason says that the host was full; one without a reason is a rate limit", () => {
  const limited = [
    { code: 4429, reason: "rate limited" },
    { code: 4429, reason: "" },
  ];
  const full = [
    { code: 4429, reason: "too many pending sessions" },
    { code: 4429, reason: "closed by host" },
  ];
  expect(refusals([{ code: 1012, reason: "rate limited" }, ...full, ...limited])).toEqual({ limited, full });
});
