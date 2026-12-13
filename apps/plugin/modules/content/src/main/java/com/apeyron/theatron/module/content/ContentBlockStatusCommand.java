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
 * Read-only operator surface for custom blocks, like the backpack one: whether the journal works, and how many records are cached,
 * pending, still to reconcile, conflicted, quarantined or in failing chunks, with the first of each. It deliberately clears
 * nothing: a conflicted block closes its own record when a player breaks it or places into it, and quarantined evidence stays
 * until an explicit recovery decision.
 */
final class ContentBlockStatusCommand {
    private static final String PERMISSION = "theatron.command.blocks";
    private static final int LISTED = 10;
    static final String CONFLICT_POLICY = "A conflicted custom block is inert: never rebuilt, nothing dropped for it. Breaking"
        + " it, or placing a block into it, works as for its native block and closes its record.";
    static final String CRASH_POLICY = "Chunk data and custom block records are saved separately. After a crash an operation"
        + " caught between them is quarantined with what the world held, and never replayed.";
    static final String UNREADABLE_POLICY = "A chunk whose journal file cannot be read keeps it as evidence and is never"
        + " written; only its blocks of an active custom block backing material stay guarded, every other block there is vanilla.";
    static final String RETIREMENT_POLICY = "A custom block the published plan no longer places stays as placed and guarded, with"
        + " no custom behaviour and no custom drops. Breaking it, or placing a block into it, works as for its native block and"
        + " closes its record; publishing its definition again resumes it.";

    private final Supplier<ContentBlockRuntime.Report> report;
    private final Supplier<List<ContentBlockBudget.TickReport>> budget;

    ContentBlockStatusCommand(Supplier<ContentBlockRuntime.Report> report, Supplier<List<ContentBlockBudget.TickReport>> budget) {
        this.report = Objects.requireNonNull(report, "custom block report");
        this.budget = Objects.requireNonNull(budget, "custom block budget");
    }

    record Line(String label, String value) {}

    LiteralArgumentBuilder<CommandSourceStack> command() {
        var status = Commands.literal("status").executes(context -> {
            var sender = context.getSource().getSender();
            sender.sendMessage(ChatPresentation.info("Custom blocks"));
            for (Line line : render(report.get(), budget.get())) sender.sendMessage(ChatPresentation.detail(line.label(), line.value()));
            return Command.SINGLE_SUCCESS;
        });
        return Commands.literal("blocks")
            .requires(source -> source.getSender().hasPermission(PERMISSION))
            .then(status);
    }

    static List<Line> render(ContentBlockRuntime.Report report) { return render(report, List.of()); }

    static List<Line> render(ContentBlockRuntime.Report report, List<ContentBlockBudget.TickReport> budget) {
        var health = report.health();
        List<Line> lines = new ArrayList<>();
        lines.add(new Line("Journal", health.state()));
        lines.add(new Line("Cached records", String.valueOf(health.cached())));
        lines.add(new Line("Pending operations", String.valueOf(health.pending())));
        lines.add(new Line("Reconciling", report.reconciling() + " instance(s) queued, " + report.waiting()
            + " waiting for a plan that places them"));
        if (!report.ticks().isEmpty()) {
            var last = report.ticks().get(report.ticks().size() - 1);
            lines.add(new Line("Last reconciliation tick", last.instances() + " instance(s) in "
                + String.format(Locale.ROOT, "%.3f", last.elapsedNanos() / 1_000_000.0) + " ms"));
        }
        lines.addAll(budget(budget));
        lines.add(new Line("Conflicted", String.valueOf(health.conflicted())));
        listed(lines, report.conflicted());
        lines.add(new Line("Retired", String.valueOf(health.retired())));
        listed(lines, report.retired());
        lines.add(new Line("Quarantined chunks", String.valueOf(report.quarantined().size())));
        listed(lines, report.quarantined());
        lines.add(new Line("Interrupted records", String.valueOf(report.interrupted().size())));
        listed(lines, report.interrupted());
        lines.add(new Line("Failing chunks", String.valueOf(health.failing())));
        listed(lines, report.failing());
        lines.add(new Line("Conflict policy", CONFLICT_POLICY));
        lines.add(new Line("Retirement policy", RETIREMENT_POLICY));
        lines.add(new Line("Crash policy", CRASH_POLICY));
        lines.add(new Line("Unreadable chunk policy", UNREADABLE_POLICY));
        return lines;
    }

    /** The budget's kept ticks with work, whole and per lane: units, changes, and the p95 and max of the measured time. */
    static List<Line> budget(List<ContentBlockBudget.TickReport> ticks) {
        List<Line> lines = new ArrayList<>();
        lines.add(new Line("Budget ticks", ticks.size() + " with work (last " + ContentBlockBudget.REPORTED_TICKS + " kept)"));
        if (ticks.isEmpty()) return lines;
        lines.add(new Line("Budget per tick", summary(ticks.stream()
            .map(tick -> new ContentBlockBudget.Usage(tick.units(), tick.changes(), tick.elapsedNanos())).toList())));
        for (ContentBlockBudget.Kind kind : ContentBlockBudget.Kind.values()) {
            List<ContentBlockBudget.Usage> used = ticks.stream().map(tick -> tick.lane(kind)).filter(usage -> usage.units() > 0).toList();
            if (!used.isEmpty()) lines.add(new Line("Budget " + kind.name().toLowerCase(Locale.ROOT), summary(used)));
        }
        return lines;
    }

    private static String summary(List<ContentBlockBudget.Usage> ticks) {
        long[] nanos = ticks.stream().mapToLong(ContentBlockBudget.Usage::nanos).sorted().toArray();
        // Nearest rank.
        long p95 = nanos[Math.max(1, (int) Math.ceil(0.95 * nanos.length)) - 1];
        return ticks.size() + " tick(s), " + ticks.stream().mapToInt(ContentBlockBudget.Usage::units).sum() + " unit(s), "
            + ticks.stream().mapToInt(ContentBlockBudget.Usage::changes).sum() + " change(s), max "
            + ticks.stream().mapToInt(ContentBlockBudget.Usage::changes).max().orElse(0) + "/tick, p95 " + millis(p95)
            + " ms, max " + millis(nanos[nanos.length - 1]) + " ms";
    }

    private static String millis(long nanos) { return String.format(Locale.ROOT, "%.3f", nanos / 1_000_000.0); }

    private static void listed(List<Line> lines, Map<String, String> entries) {
        entries.entrySet().stream().limit(LISTED).forEach(entry -> lines.add(new Line("  " + entry.getKey(), entry.getValue())));
        if (entries.size() > LISTED) lines.add(new Line("  …", (entries.size() - LISTED) + " more"));
    }
}
