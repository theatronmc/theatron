/**
 * A store link's one-time code, kept in this tab's `sessionStorage` between the store's return
 * address and the Store page. A signed-out administrator goes through sign-in on the way, which
 * never carries the code in its address; this is how the code survives it. Kept per link, removed
 * when read and whenever the link reaches a final state.
 */
const PREFIX = "theatron.store.link-code.";

/** Keeps the code for `linkId`; false when this browser cannot keep it (storage off or full). */
export function keepLinkCode(linkId: string, code: string): boolean {
  try {
    sessionStorage.setItem(PREFIX + linkId, code);
    return true;
  } catch {
    return false;
  }
}

/** The code kept for `linkId`, removed as it is read; null when none was kept. */
export function takeLinkCode(linkId: string): string | null {
  try {
    const code = sessionStorage.getItem(PREFIX + linkId);
    sessionStorage.removeItem(PREFIX + linkId);
    return code;
  } catch {
    return null;
  }
}

/** Forgets every kept code: the link was finished, ended or disconnected. */
export function forgetLinkCodes() {
  try {
    const keys = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index));
    for (const key of keys) if (key?.startsWith(PREFIX)) sessionStorage.removeItem(key);
  } catch {
    // Nothing kept, or nothing to clear.
  }
}
