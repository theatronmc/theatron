package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.conversation.ConversationText;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.minimessage.MiniMessage;
import net.kyori.adventure.text.minimessage.tag.resolver.TagResolver;
import net.kyori.adventure.text.minimessage.tag.standard.StandardTags;

/** Converts the portable model to a fixed Adventure component using Paper's MiniMessage. */
public final class ConversationTextRenderer {
    private static final TagResolver VISUAL_TAGS = TagResolver.resolver(
        StandardTags.color(),
        StandardTags.rainbow()
    );
    private static final MiniMessage MINI_MESSAGE = MiniMessage.builder()
        .tags(VISUAL_TAGS)
        .strict(true)
        .build();
    private static final MiniMessage ESCAPER = MiniMessage.miniMessage();

    public Component render(ConversationText text) {
        return renderSegments(text.segments());
    }

    private static Component renderSegments(java.util.List<ConversationText.Segment> segments) {
        Component rendered = Component.empty();
        for (int index = 0; index < segments.size(); index++) {
            ConversationText.Segment segment = segments.get(index);
            if (segment instanceof ConversationText.LineBreakSegment) {
                rendered = rendered.append(Component.newline());
                continue;
            }
            if (segment instanceof ConversationText.ListSegment list) {
                if (index > 0 && !(segments.get(index - 1) instanceof ConversationText.LineBreakSegment)) {
                    rendered = rendered.append(Component.newline());
                }
                rendered = rendered.append(renderList(list));
                if (index < segments.size() - 1
                    && !(segments.get(index + 1) instanceof ConversationText.LineBreakSegment)) {
                    rendered = rendered.append(Component.newline());
                }
                continue;
            }
            if (!(segment instanceof ConversationText.TextSegment text)) {
                throw new IllegalStateException("Conversation Placeholders must be resolved before rendering");
            }
            rendered = rendered.append(renderText(text));
        }
        return rendered;
    }

    private static Component renderList(ConversationText.ListSegment list) {
        Component rendered = Component.empty();
        for (int index = 0; index < list.items().size(); index++) {
            if (index > 0) rendered = rendered.append(Component.newline());
            String marker = list.kind() == ConversationText.ListKind.ORDERED ? (index + 1) + ". " : "• ";
            rendered = rendered.append(MINI_MESSAGE.deserialize("<color:#FFFFFF>" + marker + "</color>"));
            rendered = rendered.append(renderSegments(list.items().get(index)));
        }
        return rendered;
    }

    private static Component renderText(ConversationText.TextSegment segment) {
        String paint = paintTag(segment.paint());
        Component rendered = MINI_MESSAGE.deserialize(
            "<" + paint + ">" + ESCAPER.escapeTags(segment.text()) + "</" + tagName(paint) + ">"
        );
        ConversationText.Decorations decorations = segment.decorations();
        if (decorations.bold()) rendered = rendered.decorate(TextDecoration.BOLD);
        if (decorations.italic()) rendered = rendered.decorate(TextDecoration.ITALIC);
        if (decorations.underline()) rendered = rendered.decorate(TextDecoration.UNDERLINED);
        if (decorations.strikethrough()) rendered = rendered.decorate(TextDecoration.STRIKETHROUGH);
        return rendered;
    }

    private static String paintTag(ConversationText.Paint paint) {
        if (paint == null) return "color:#FFFFFF";
        return switch (paint.kind()) {
            case SOLID -> "color:" + paint.colors().getFirst();
            case RAINBOW -> "rainbow";
        };
    }

    private static String tagName(String tag) {
        int separator = tag.indexOf(':');
        return separator < 0 ? tag : tag.substring(0, separator);
    }
}
