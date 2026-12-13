import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "./utils";

export type RangeSliderProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
>;

/** Shared platform range control. Labels and numeric inputs stay with owning field. */
export const RangeSlider = forwardRef<HTMLInputElement, RangeSliderProps>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      type="range"
      className={cn(
        "h-2 min-w-0 w-full cursor-pointer appearance-none rounded-full bg-primary/20 accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50",
        "[&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary",
        "[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary",
        className,
      )}
      {...props}
    />
  ),
);
RangeSlider.displayName = "RangeSlider";
