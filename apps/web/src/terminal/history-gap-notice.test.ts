import { describe, expect, test } from "bun:test";
import { clearHistoryGap, dismissHistoryGap, historyGaps, noteHistoryGap } from "./history-gap-notice.ts";

describe("history gap notice", () => {
  test("a note belongs to the terminal it was raised for", () => {
    noteHistoryGap("t1", "reconnect");
    expect(historyGaps.of("t1")).toBe("reconnect");
    expect(historyGaps.of("t2")).toBeNull();
    expect(historyGaps.of(null)).toBeNull();
    dismissHistoryGap("t1");
  });

  test("a lost stream on a live connection is told apart from a reconnect, and a reconnect wins once raised", () => {
    noteHistoryGap("t3", "stream");
    expect(historyGaps.of("t3")).toBe("stream");
    noteHistoryGap("t3", "reconnect");
    noteHistoryGap("t3", "stream");
    expect(historyGaps.of("t3")).toBe("reconnect");
    dismissHistoryGap("t3");
  });

  test("dismissing or clearing one terminal's note leaves another's", () => {
    noteHistoryGap("t4", "reconnect");
    noteHistoryGap("t5", "reconnect");
    dismissHistoryGap("t4");
    expect(historyGaps.of("t4")).toBeNull();
    expect(historyGaps.of("t5")).toBe("reconnect");
    clearHistoryGap("t5");
    expect(historyGaps.of("t5")).toBeNull();
  });

  test("a terminal the feed no longer lists live loses its note, so a reused address starts clean (#2292)", () => {
    noteHistoryGap("t6", "reconnect");
    noteHistoryGap("t7", "stream");
    historyGaps.keepOf(new Set(["t7"]));
    expect(historyGaps.of("t6")).toBeNull();
    expect(historyGaps.of("t7")).toBe("stream");
    dismissHistoryGap("t7");
  });
});
