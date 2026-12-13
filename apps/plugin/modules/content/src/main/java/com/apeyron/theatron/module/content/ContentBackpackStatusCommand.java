package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * Read-only operator surface for backpack storage: whether it works, which writes are failing and
 * which containers are quarantined. Deliberately offers no way to clear a quarantine — that is a future
 * explicit recovery decision, never an automatic or one-command merge.
 */
final class ContentBackpackStatusCommand {
    private static final String PERMISSION = "theatron.command.backpacks";
    private static final int LISTED = 10;
    static final String CRASH_POLICY = "Backpack contents and player inventories are saved separately. "
        + "After an abrupt crash they can disagree; affected backpacks are quarantined, never merged or refunded.";

    private final Supplier<FileContentBackpackStateStore.Health> health;

    ContentBackpackStatusCommand(Supplier<FileContentBackpackStateStore.Health> health) {
        this.health = Objects.requireNonNull(health, "backpack health");
    }

    record Line(String label, String value) {}

    LiteralArgumentBuilder<CommandSourceStack> command() {
        var status = Commands.literal("status").executes(context -> {
            var sender = context.getSource().getSender();
            sender.sendMessage(ChatPresentation.info("Backpack storage"));
            for (Line line : render(health.get())) sender.sendMessage(ChatPresentation.detail(line.label(), line.value()));
            return Command.SINGLE_SUCCESS;
        });
        return Commands.literal("backpacks")
            .requires(source -> source.getSender().hasPermission(PERMISSION))
            .then(status);
    }

    static List<Line> render(FileContentBackpackStateStore.Health health) {
        List<Line> lines = new ArrayList<>();
        lines.add(new Line("Storage", health.state()));
        lines.add(new Line("Writes pending", String.valueOf(health.pendingWrites())));
        lines.add(new Line("Writes failing", String.valueOf(health.failing().size())));
        listed(lines, health.failing());
        lines.add(new Line("Quarantined", String.valueOf(health.quarantined().size())));
        listed(lines, health.quarantined());
        lines.add(new Line("Crash policy", CRASH_POLICY));
        return lines;
    }

    private static void listed(List<Line> lines, Map<UUID, String> entries) {
        entries.entrySet().stream().limit(LISTED)
            .forEach(entry -> lines.add(new Line("  " + entry.getKey(), entry.getValue())));
        if (entries.size() > LISTED) lines.add(new Line("  …", (entries.size() - LISTED) + " more"));
    }
}
