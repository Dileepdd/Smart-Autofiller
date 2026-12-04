import { describe, expect, it } from "vitest";
import { FILLS_BEFORE_ASKING, FILLS_BEFORE_ASKING_AGAIN, migrateReviewPrompt, shouldAsk } from "../src/shared/reviewPrompt";

const fresh = migrateReviewPrompt(undefined);

describe("rating request", () => {
  it("waits for enough fills before asking", () => {
    expect(shouldAsk(fresh, FILLS_BEFORE_ASKING - 1)).toBe(false);
    expect(shouldAsk(fresh, FILLS_BEFORE_ASKING)).toBe(true);
  });

  it("after Later, asks once more only after many more fills", () => {
    const later = { dismissals: 1, dismissedAtFills: 12, done: false };
    expect(shouldAsk(later, 12 + FILLS_BEFORE_ASKING_AGAIN - 1)).toBe(false);
    expect(shouldAsk(later, 12 + FILLS_BEFORE_ASKING_AGAIN)).toBe(true);
  });

  it("never asks again after two dismissals, a rating, or Don't ask again", () => {
    expect(shouldAsk({ dismissals: 2, dismissedAtFills: 0, done: false }, 10_000)).toBe(false);
    expect(shouldAsk({ ...fresh, done: true }, 10_000)).toBe(false);
  });

  it("treats damaged stored state as fresh", () => {
    expect(migrateReviewPrompt({ dismissals: "x", dismissedAtFills: -1, done: "yes" })).toEqual(fresh);
  });
});

describe("rating note on the page", () => {
  it("appears in its own corner element and removes itself if ignored", async () => {
    const { vi } = await import("vitest");
    const { showReviewNote, REVIEW_HOST_ID } = await import("../src/content/reviewNote");
    vi.useFakeTimers();
    const choose = vi.fn();
    showReviewNote(choose);
    expect(document.getElementById(REVIEW_HOST_ID)).not.toBeNull();
    expect(document.getElementById("smart-autofill-toast")).toBeNull();
    vi.advanceTimersByTime(15_000);
    expect(document.getElementById(REVIEW_HOST_ID)).toBeNull();
    expect(choose).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
