import {
  Coins,
  Crown,
  Gift,
  Hand,
  KeyRound,
  Package,
  Puzzle,
  Shirt,
  Sparkles,
  Sword,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { ProductKind } from "@apeyron-engineering/store-contract";
import { cn } from "@/components/ui/utils";

/** The icon every product kind wears: on the type filter, and as the artwork of last resort. */
export const KIND_ICONS: Record<ProductKind, LucideIcon> = {
  plan: Crown,
  bundle: Package,
  entitlement: KeyRound,
  extension: Puzzle,
  skin: Shirt,
  gesture_pack: Hand,
  item: Sword,
  flow: Workflow,
  wallet_topup: Coins,
  ai_topup: Sparkles,
  gift: Gift,
};

export function KindGlyph({ kind, className }: Readonly<{ kind: ProductKind; className?: string }>) {
  const Icon = KIND_ICONS[kind];
  return <Icon aria-hidden className={cn("text-primary size-6", className)} />;
}
