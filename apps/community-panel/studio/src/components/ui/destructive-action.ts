/**
 * How a destructive action looks when it is NOT the confirm button of its own dialog.
 *
 * A destructive control never takes the primary position and never wears the solid red fill outside
 * a ConfirmDialog (that fill is the last click, after the consequences have been read). Outside it,
 * use the filled, quiet `Button variant="destructive-soft"`: surfaces part by fill, so a control
 * reads as a button by its background, not by a border. In an overflow menu it is an item in the
 * destructive text colour. The two class lists below are the older outline and ghost spellings,
 * kept for the places that still use them; new code takes `destructive-soft`.
 */
export const destructiveOutline =
  "border-destructive/50 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text";
export const destructiveGhost =
  "text-destructive-text hover:bg-destructive/10 hover:text-destructive-text";
