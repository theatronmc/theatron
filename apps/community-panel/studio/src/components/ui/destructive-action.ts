/**
 * How a destructive action looks when it is NOT the confirm button of its own dialog.
 *
 * A destructive control never takes the primary position and never wears the solid red fill outside
 * a ConfirmDialog (that fill is the last click, after the consequences have been read): in a footer or
 * a panel it is a quiet outline or a ghost in the destructive text colour, or an item in an overflow
 * menu. Both are meant for `Button` with `variant="outline"` / `variant="ghost"`.
 */
export const destructiveOutline =
  "border-destructive/50 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text";
export const destructiveGhost =
  "text-destructive-text hover:bg-destructive/10 hover:text-destructive-text";
