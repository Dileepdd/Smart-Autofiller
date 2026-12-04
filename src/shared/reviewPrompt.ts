/**
 * A one-off, optional request to rate the extension, shown in the popup after enough fills.
 * Everything stays in chrome.storage.local: no network, nothing about the pages filled.
 * Store policy: the request offers nothing in return and is easy to dismiss for good.
 */

const KEY = "smartAutofillReviewPrompt";
export const FILLS_BEFORE_ASKING = 10;
/** "Later" asks once more after this many further fills, then never again. */
export const FILLS_BEFORE_ASKING_AGAIN = 40;
const MAX_ASKS = 2;

/** Background to page: show the note. Page to background: what the person chose. */
export const REVIEW_NOTE_MESSAGE = "SMART_AUTOFILL_REVIEW_NOTE";
export const REVIEW_CHOICE_MESSAGE = "SMART_AUTOFILL_REVIEW_CHOICE";
export type ReviewChoice = "rate" | "later" | "never";

export const CHROME_REVIEW_URL = "https://chromewebstore.google.com/detail/kjhlbiidpgjdpljihgncjkaoeooodmfp/reviews";

export interface ReviewPromptState {
  /** Times it was set aside: "Later" in the popup, or shown on the page at all. */
  dismissals: number;
  /** Fill count when it was last dismissed. */
  dismissedAtFills: number;
  /** Rated, or chose never to be asked: the banner never shows again. */
  done: boolean;
}

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

export function migrateReviewPrompt(stored: unknown): ReviewPromptState {
  const value = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  return { dismissals: count(value.dismissals), dismissedAtFills: count(value.dismissedAtFills), done: value.done === true };
}

/** Pure, so it is easy to test. */
export function shouldAsk(state: ReviewPromptState, fills: number): boolean {
  if (state.done || state.dismissals >= MAX_ASKS) return false;
  if (state.dismissals === 0) return fills >= FILLS_BEFORE_ASKING;
  return fills - state.dismissedAtFills >= FILLS_BEFORE_ASKING_AGAIN;
}

export async function getReviewPrompt(): Promise<ReviewPromptState> {
  return migrateReviewPrompt((await chrome.storage.local.get(KEY))[KEY]);
}

const save = (state: ReviewPromptState): Promise<void> => chrome.storage.local.set({ [KEY]: state });

export const dismissReviewPrompt = async (fills: number): Promise<void> => {
  const state = await getReviewPrompt();
  await save({ ...state, dismissals: state.dismissals + 1, dismissedAtFills: fills });
};

export const finishReviewPrompt = async (): Promise<void> => save({ ...(await getReviewPrompt()), done: true });

/** Only the Chrome Web Store listing is known; other browsers never see the banner. */
export const reviewUrl = (): string | undefined =>
  chrome.runtime.getURL("").startsWith("chrome-extension://") && !/Edg\/|OPR\//.test(navigator.userAgent) ? CHROME_REVIEW_URL : undefined;
