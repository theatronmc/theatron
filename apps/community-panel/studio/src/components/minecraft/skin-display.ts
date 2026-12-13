export type SkinAnimation = "idle" | "walk" | "run" | "fly" | "none";

export interface SkinDisplay {
  /** The hat / jacket / sleeve overlay drawn on top of the base skin. */
  outerLayer: boolean;
  /** The back slot: a cape, the elytra, or nothing. Mutually exclusive by the model's own rules. */
  back: "none" | "cape" | "elytra";
  ears: boolean;
  rotate: boolean;
  animation: SkinAnimation;
}

export const DEFAULT_DISPLAY: SkinDisplay = {
  outerLayer: true,
  back: "none",
  ears: false,
  rotate: true,
  animation: "idle",
};
