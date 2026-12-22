/** A ref callback that focuses its element when it mounts. Its identity is stable, so a re-render does not refocus. */
export function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}
