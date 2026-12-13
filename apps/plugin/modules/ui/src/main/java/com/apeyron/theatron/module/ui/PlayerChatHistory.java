package com.apeyron.theatron.module.ui;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;

final class PlayerChatHistory {
    static final String NO_INDEX_MARKER = "no-index";

    private static final int LIMIT = 100;
    private static final int RECENT_LIMIT = 12;
    private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();

    private final Deque<Component> messages = new ArrayDeque<>();

    synchronized void remember(Component message) {
        messages.addLast(message);
        while (messages.size() > LIMIT) messages.removeFirst();
    }

    synchronized List<Component> all() {
        return List.copyOf(messages);
    }

    synchronized List<Component> recent() {
        List<Component> snapshot = all();
        return List.copyOf(snapshot.subList(Math.max(0, snapshot.size() - RECENT_LIMIT), snapshot.size()));
    }

    synchronized Component composeActive(Component dialogue) {
        List<Component> visibleHistory = recent();
        Component output = Component.text(NO_INDEX_MARKER)
            .append(Component.text("\n".repeat(LIMIT - visibleHistory.size())));
        for (Component message : visibleHistory) {
            output = output.append(Component.text(PLAIN.serialize(message), NamedTextColor.DARK_GRAY)).appendNewline();
        }
        return output.append(Component.text("\n".repeat(3))).append(dialogue);
    }

    synchronized Component composeRestore() {
        Component output = Component.text("\n".repeat(LIMIT - Math.min(messages.size(), RECENT_LIMIT)));
        int index = 0;
        for (Component message : messages) {
            if (index++ > 0) output = output.appendNewline();
            output = output.append(message);
        }
        return output;
    }
}
