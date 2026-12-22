/**
 * DOMException names a browser raises when it refuses an operation the page is
 * allowed to attempt: storage disabled or full, clipboard or pointer capture
 * denied, an element that is already gone. Anything else is a bug in our code.
 */
const BROWSER_REFUSALS: ReadonlySet<string> = new Set([
  "SecurityError",
  "QuotaExceededError",
  "NotAllowedError",
  "InvalidStateError",
  "NotFoundError",
]);

function rethrowUnlessRefusal(error: unknown): false {
  if (error instanceof DOMException && BROWSER_REFUSALS.has(error.name)) return false;
  throw error;
}

/**
 * Runs one browser call and ignores the browser refusing it. Returns whether the
 * call went through. Any other error, such as a TypeError from our own code,
 * propagates. Wrap only the browser call, never the code around it.
 *
 * @public
 */
export function ignoreBrowserRefusal(browserCall: () => void): boolean {
  try {
    browserCall();
    return true;
  } catch (error) {
    return rethrowUnlessRefusal(error);
  }
}

/**
 * Async form of {@link ignoreBrowserRefusal}, for calls such as the clipboard.
 *
 * @public
 */
export async function ignoreBrowserRefusalAsync(browserCall: () => Promise<void>): Promise<boolean> {
  try {
    await browserCall();
    return true;
  } catch (error) {
    return rethrowUnlessRefusal(error);
  }
}
