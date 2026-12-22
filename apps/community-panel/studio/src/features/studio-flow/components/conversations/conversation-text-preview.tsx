import type { CSSProperties } from "react";
import { conversationTextPlainText, type ConversationText } from "@apeyron-engineering/shared-types";
import {
  conversationTextPresentation,
  type ConversationTextPresentationInlinePart,
} from "./conversation-text-presentation";
import { conversationPlaceholderRuns } from "./conversation-placeholders";

export function ConversationPlaceholderText({ text }: { text: string }) {
  return (
    <>
      {conversationPlaceholderRuns(text).map((run, index) =>
        run.placeholder ? (
          <span key={index} data-placeholder="" className="rounded-xs bg-primary/15 px-1 font-semibold text-primary">
            {run.text}
          </span>
        ) : (
          run.text
        ),
      )}
    </>
  );
}

export function ConversationTextPreview({ text, fallback }: { text: ConversationText; fallback: string }) {
  const parts = conversationTextPresentation(text);
  if (conversationTextPlainText(text).trim().length === 0) return <>{fallback}</>;
  return (
    <>
      {parts.map((part, index) => {
        if ("list" in part) {
          const previous = parts[index - 1];
          const next = parts[index + 1];
          return (
            <span key={index}>
              {previous && !("lineBreak" in previous) ? <br /> : null}
              {part.items.map((item, itemIndex) => (
                <span key={itemIndex}>
                  {itemIndex > 0 ? <br /> : null}
                  {part.listType === "ordered" ? `${itemIndex + 1}. ` : "• "}
                  {renderInlineParts(item)}
                </span>
              ))}
              {next && !("lineBreak" in next) ? <br /> : null}
            </span>
          );
        }
        if ("lineBreak" in part) return <br key={index} />;
        return renderInlinePart(part, index);
      })}
    </>
  );
}

function renderInlineParts(parts: ConversationTextPresentationInlinePart[]) {
  return parts.map((part, index) => ("lineBreak" in part ? <br key={index} /> : renderInlinePart(part, index)));
}

function renderInlinePart(part: Exclude<ConversationTextPresentationInlinePart, { lineBreak: true }>, key: number) {
  const decorations = [part.underline ? "underline" : "", part.strikethrough ? "line-through" : ""]
    .filter(Boolean)
    .join(" ");
  const style: CSSProperties = {
    color: part.color,
    fontWeight: part.bold ? 700 : undefined,
    fontStyle: part.italic ? "italic" : undefined,
    textDecoration: decorations || undefined,
  };
  if (part.paint?.kind === "rainbow") {
    const colors = ["#FF5555", "#FFAA00", "#FFFF55", "#55FF55", "#55FFFF", "#5555FF", "#FF55FF"];
    style.backgroundImage = `linear-gradient(90deg,${colors.join(",")})`;
    style.backgroundClip = "text";
    style.WebkitBackgroundClip = "text";
    style.color = "transparent";
  }
  return (
    <span key={key} style={style}>
      <ConversationPlaceholderText text={part.text} />
    </span>
  );
}
