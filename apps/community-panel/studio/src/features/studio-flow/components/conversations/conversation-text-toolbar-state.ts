import type { TextFormatType } from "lexical";
import type { ConversationTextPaint } from "@apeyron-engineering/shared-types";
import { paintFromLexicalStyle } from "./conversation-text-presentation";

export type ConversationTextToolbarState = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  paint: ConversationTextPaint | undefined;
};

export function conversationTextToolbarState(snapshot: {
  formats: TextFormatType[];
  lexicalStyle: string;
}): ConversationTextToolbarState {
  const formats = new Set(snapshot.formats);
  return {
    bold: formats.has("bold"),
    italic: formats.has("italic"),
    underline: formats.has("underline"),
    strikethrough: formats.has("strikethrough"),
    paint: paintFromLexicalStyle(snapshot.lexicalStyle),
  };
}
