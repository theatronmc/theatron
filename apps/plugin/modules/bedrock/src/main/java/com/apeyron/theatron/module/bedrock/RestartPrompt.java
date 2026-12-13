package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.chat.ChatPresentation;
import net.kyori.adventure.text.Component;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * The restart prompt (ADR-0147 §8, ADR-0152 §3): one entry per thing waiting for the next restart, to
 * the console, and to ops as it appears and when they join while it waits. Firmer for a staged Set
 * that admits Bedrock versions the running one does not, because updated Bedrock players are refused
 * until the restart. No panel involvement and no automatic restart.
 */
final class RestartPrompt {
    private RestartPrompt() {}

    /** Bedrock versions the staged Set accepts that the running Geyser does not. */
    static List<String> newVersions(BedrockSection staged, Collection<String> running) {
        return staged.bedrockVersions().stream().filter(version -> !running.contains(version)).toList();
    }

    /** The entries of {@code next} that {@code previous} did not have: what ops have not been told. */
    static List<BedrockState.Pending> appeared(BedrockState previous, BedrockState next) {
        List<BedrockState.Pending> before = previous == null ? List.of() : previous.pending();
        return next.pending().stream().filter(entry -> !before.contains(entry)).toList();
    }

    static List<Component> messages(BedrockState.Pending pending, Collection<String> runningVersions) {
        return switch (pending) {
            case BedrockState.StagedSet set -> setMessages(set.set(), runningVersions);
            case BedrockState.NewItems items -> List.of(
                ChatPresentation.warning("New Custom Items for Bedrock players"),
                ChatPresentation.secondary("Restart the server when convenient: until then Bedrock players see them "
                    + "as their base item."));
        };
    }

    /** One console line. */
    static String consoleLine(BedrockState.Pending pending, Collection<String> runningVersions) {
        return switch (pending) {
            case BedrockState.StagedSet set -> setLine(set.set(), runningVersions);
            case BedrockState.NewItems items -> "[Theatron] Bedrock Support: new Custom Items wait for a restart; "
                + "until then Bedrock players see them as their base item.";
        };
    }

    private static List<Component> setMessages(BedrockSection staged, Collection<String> runningVersions) {
        List<String> added = newVersions(staged, runningVersions);
        List<Component> messages = new ArrayList<>();
        if (added.isEmpty()) {
            messages.add(ChatPresentation.warning("Bedrock Support update staged"));
            messages.add(ChatPresentation.secondary("Restart the server when convenient to apply it."));
        } else {
            messages.add(ChatPresentation.error("Restart required for Bedrock players"));
            messages.add(ChatPresentation.listItem(ChatPresentation.Tone.WARNING,
                "New Bedrock versions", String.join(", ", added)));
            messages.add(ChatPresentation.secondary(
                "Bedrock players on these versions cannot join until the server restarts."));
        }
        return List.copyOf(messages);
    }

    private static String setLine(BedrockSection staged, Collection<String> runningVersions) {
        List<String> added = newVersions(staged, runningVersions);
        return added.isEmpty()
            ? "[Theatron] Bedrock Support: Set " + staged.setId() + " is staged. Restart the server to apply it."
            : "[Theatron] Bedrock Support: RESTART REQUIRED. Set " + staged.setId() + " admits Bedrock "
                + String.join(", ", added) + "; players on those versions cannot join until the server restarts.";
    }
}
