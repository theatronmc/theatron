import {
  BookOpen,
  Crown,
  Flag,
  Folder,
  House,
  Map as MapIcon,
  MapPin,
  ScrollText,
  Shield,
  Square,
  Swords,
  Trophy,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { ChapterIcon, ReservedChapter } from "@apeyron-engineering/shared-types";
import { type CSSProperties } from "react";
import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";

export type BookState = NonNullable<ReturnType<FlowBookAuthoringSession["getState"]>["book"]>;

export const chapterStyle = (color: string) => ({ "--chapter": color }) as CSSProperties;

export const CHAPTER_ICON_COMPONENTS: Record<ChapterIcon, LucideIcon> = {
  folder: Folder,
  book: BookOpen,
  scroll: ScrollText,
  swords: Swords,
  map: MapIcon,
  flag: Flag,
  trophy: Trophy,
  crown: Crown,
  house: House,
  shield: Shield,
};

export const RESERVED_ICONS: Record<ReservedChapter, LucideIcon> = { npcs: UserRound, regions: Square, points: MapPin };
