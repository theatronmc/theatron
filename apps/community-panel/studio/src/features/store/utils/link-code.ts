const PREFIX = "theatron.store.link-code.";

export function keepLinkCode(linkId: string, code: string): boolean {
  try {
    sessionStorage.setItem(PREFIX + linkId, code);
    return true;
  } catch {
    return false;
  }
}

export function takeLinkCode(linkId: string): string | null {
  try {
    const code = sessionStorage.getItem(PREFIX + linkId);
    sessionStorage.removeItem(PREFIX + linkId);
    return code;
  } catch {
    return null;
  }
}

export function forgetLinkCodes() {
  try {
    const keys = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index));
    for (const key of keys) if (key?.startsWith(PREFIX)) sessionStorage.removeItem(key);
  } catch {
    // Storage can be unavailable (private window, blocked storage).
  }
}
