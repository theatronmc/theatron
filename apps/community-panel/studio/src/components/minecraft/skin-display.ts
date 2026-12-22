export type SkinAnimation = "idle" | "walk" | "run" | "fly" | "none";

export interface SkinDisplay {
  outerLayer: boolean;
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
