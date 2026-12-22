import { CloudOff, Hourglass, type LucideIcon } from "lucide-react";
import { storeFailure } from "@/api/store";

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
