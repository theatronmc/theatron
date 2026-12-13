package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.Supplier;

/**
 * Read-only operator surface for furniture, beside the block and backpack ones: the journal, and how many instances are cached,
 * pending, suspended, reconciling, conflicted, quarantined or in failing chunks, with the first of each. It clears nothing: a
 * conflicted instance closes when a player removes what is left of it, and quarantined evidence stays for an explicit decision.
 */
final class ContentFurnitureStatusCommand {
    private static final String PERMISSION = "theatron.command.furniture";
    private static final int LISTED = 10;
    static final String CONFLICT_POLICY = "A conflicted furniture instance is inert: never respawned or rebuilt, and nothing drops"
        + " for it. A player's removal of what is left of it (its own entities and barriers) closes its record, with no drop.";
    static final String QUARANTINE_POLICY = "An operation interrupted between its record and the world is kept as found, guarded"
        + " and inert, with its evidence in furniture/quarantine: never replayed, and nothing a player does changes it.";
    static final String SUSPENSION_POLICY = "Furniture whose entities are not loaded is suspended: no removal, interaction, seat or"
        + " storage until its entities load again and match its record. Nothing is ever spawned for it.";
    static final String CRASH_POLICY = "Chunk blocks, chunk entities and furniture records are saved separately. After a crash an"
        + " instance they disagree on is conflicted or quarantined with what the world held, and never repaired by replay.";
    static final String STORAGE_POLICY = "Furniture whose container holds anything is not removed, by a player or an explosion, and"
        + " nothing is ever dropped from it; an open container is closed and saved first. A container open at a crash is"
        + " quarantined with its last saved contents, and one that stopped saving keeps its contents in memory: both keep their"
        + " furniture until an operator decides (see backpacks status).";
    static final String RETIREMENT_POLICY = "Furniture whose Item a landed publication no longer places as furniture is retired:"
        + " kept whole with its entities, barriers, container and state, guarded and inert (no placement, interaction, seat,"
        + " storage or removal). That publication puts its sitters down and closes its container, saved; a later one that makes"
        + " its Item furniture again resumes it in the state it kept. Nothing is converted, reset or dropped. Entities of retired"
        + " version 1 display furniture are nobody's: left where they are, inert.";

    private final Supplier<ContentFurnitureRuntime.Report> report;

    ContentFurnitureStatusCommand(Supplier<ContentFurnitureRuntime.Report> report) {
        this.report = Objects.requireNonNull(report, "furniture report");
    }

    record Line(String label, String value) {}

    LiteralArgumentBuilder<CommandSourceStack> command() {
        var status = Commands.literal("status").executes(context -> {
            var sender = context.getSource().getSender();
            sender.sendMessage(ChatPresentation.info("Furniture"));
            for (Line line : render(report.get())) sender.sendMessage(ChatPresentation.detail(line.label(), line.value()));
            return Command.SINGLE_SUCCESS;
        });
        return Commands.literal("furniture")
            .requires(source -> source.getSender().hasPermission(PERMISSION))
            .then(status);
    }

    static List<Line> render(ContentFurnitureRuntime.Report report) {
        var health = report.health();
        List<Line> lines = new ArrayList<>();
        lines.add(new Line("Journal", health.state()));
        lines.add(new Line("Cached instances", health.cached() + " of " + ContentFurnitureRuntime.MAX_CACHED_INSTANCES));
        lines.add(new Line("Pending operations", health.pending() + " (" + report.sharedPending() + " of "
            + ContentFurnitureRuntime.MAX_PENDING_OPERATIONS + " shared with custom blocks)"));
        lines.add(new Line("Reconciling", report.reconciling() + " instance(s) queued"));
        if (!report.ticks().isEmpty()) {
            var last = report.ticks().get(report.ticks().size() - 1);
            lines.add(new Line("Last reconciliation tick", last.instances() + " instance(s) in "
                + String.format(Locale.ROOT, "%.3f", last.elapsedNanos() / 1_000_000.0) + " ms"));
        }
        lines.add(new Line("Suspended", String.valueOf(health.suspended())));
        listed(lines, report.suspended());
        lines.add(new Line("Conflicted", String.valueOf(health.conflicted())));
        listed(lines, report.conflicted());
        lines.add(new Line("Retired", String.valueOf(health.retired())));
        listed(lines, report.retired());
        lines.add(new Line("Waiting for a landed publication", String.valueOf(report.waiting())));
        lines.add(new Line("Quarantined (interrupted)", String.valueOf(health.interrupted())));
        listed(lines, report.interrupted());
        lines.add(new Line("Unreadable chunks", String.valueOf(health.quarantined())));
        listed(lines, report.quarantined());
        lines.add(new Line("Failing chunks", String.valueOf(health.failing())));
        listed(lines, report.failing());
        lines.add(new Line("Storage", report.storageOpen() + " open, " + report.storageReserved() + " waiting for their marker"));
        lines.add(new Line("Storage kept back", String.valueOf(report.storageKept().size())));
        listed(lines, report.storageKept());
        lines.add(new Line("Conflict policy", CONFLICT_POLICY));
        lines.add(new Line("Storage policy", STORAGE_POLICY));
        lines.add(new Line("Retirement policy", RETIREMENT_POLICY));
        lines.add(new Line("Quarantine policy", QUARANTINE_POLICY));
        lines.add(new Line("Suspension policy", SUSPENSION_POLICY));
        lines.add(new Line("Crash policy", CRASH_POLICY));
        return lines;
    }

    private static void listed(List<Line> lines, Map<String, String> entries) {
        entries.entrySet().stream().limit(LISTED).forEach(entry -> lines.add(new Line("  " + entry.getKey(), entry.getValue())));
        if (entries.size() > LISTED) lines.add(new Line("  …", (entries.size() - LISTED) + " more"));
    }
}
