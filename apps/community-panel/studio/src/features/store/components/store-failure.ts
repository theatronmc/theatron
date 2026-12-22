import { CloudOff, Hourglass, type LucideIcon } from "lucide-react";
import { storeFailure } from "@/api/store";

/**
 * How a failed read from the store shows, said once for the shelf and the purchase page. A store
 * out of reach or refusing too many requests is the store's state, not a fault here: `warning`,
 * with its own glyph. Anything else may be this engine's fault: `error`, with the tone's glyph.
 */
export function storeFailureState(error: unknown): { tone: "warning" | "error"; icon?: LucideIcon } {
  switch (storeFailure(error)) {
    case "STORE_UNAVAILABLE":
      return { tone: "warning", icon: CloudOff };
    case "RATE_LIMITED":
      return { tone: "warning", icon: Hourglass };
    default:
      return { tone: "error" };
  }
}
