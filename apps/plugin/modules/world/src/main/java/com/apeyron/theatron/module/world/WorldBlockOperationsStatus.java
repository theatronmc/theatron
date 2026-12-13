package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.chat.ChatPresentation;
import com.mojang.brigadier.Command;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import io.papermc.paper.command.brigadier.Commands;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;

/**
 * Read-only operator view of World's shared block-operation budget, built only from the jobs' own tick reports: changes and
 * inspections per tick, handler time, and how long each run of the tick task lasted. A run starts with the first tick that has
 * work and ends with the tick that leaves no job, so a job running alone completes in its run's ticks. Server thread only; it
 * never changes a job.
 */
final class WorldBlockOperationsStatus implements Consumer<BlockOperationJobs.TickReport> {
    private static final String PERMISSION = "theatron.command.block-operations";
    static final int RETAINED_TICKS = 256;
    static final int RETAINED_RUNS = 16;

    record Run(int ticks, int mutations, int inspected, long maxNanos) {
        Run add(BlockOperationJobs.TickReport report) {
            return new Run(ticks + 1, mutations + report.mutations(), inspected + report.inspected(),
                Math.max(maxNanos, report.elapsedNanos()));
        }
    }

    record Line(String label, String value) {}

    private final ArrayDeque<BlockOperationJobs.TickReport> ticks = new ArrayDeque<>();
    private final ArrayDeque<Run> runs = new ArrayDeque<>();
    private Run running;
    private long finished;

    @Override
    public void accept(BlockOperationJobs.TickReport report) {
        ticks.addLast(report);
        while (ticks.size() > RETAINED_TICKS) ticks.removeFirst();
        Run run = (running == null ? new Run(0, 0, 0, 0) : running).add(report);
        if (report.jobs() > 0) {
            running = run;
            return;
        }
        running = null;
        finished++;
        runs.addLast(run);
        while (runs.size() > RETAINED_RUNS) runs.removeFirst();
    }

    List<Line> lines() { return render(List.copyOf(ticks), List.copyOf(runs), running, finished); }

    LiteralArgumentBuilder<CommandSourceStack> command() {
        var status = Commands.literal("status").executes(context -> {
            var sender = context.getSource().getSender();
            sender.sendMessage(ChatPresentation.info("Block operations"));
            for (Line line : lines()) sender.sendMessage(ChatPresentation.detail(line.label(), line.value()));
            return Command.SINGLE_SUCCESS;
        });
        return Commands.literal("block-operations")
            .requires(source -> source.getSender().hasPermission(PERMISSION))
            .then(status);
    }

    static List<Line> render(List<BlockOperationJobs.TickReport> ticks, List<Run> runs, Run running, long finished) {
        List<Line> lines = new ArrayList<>();
        lines.add(new Line("Ticks measured", ticks.size() + " (last " + RETAINED_TICKS + " kept)"));
        if (!ticks.isEmpty()) {
            long[] nanos = ticks.stream().mapToLong(BlockOperationJobs.TickReport::elapsedNanos).sorted().toArray();
            int maxChanges = ticks.stream().mapToInt(BlockOperationJobs.TickReport::mutations).max().orElse(0);
            double meanChanges = ticks.stream().mapToInt(BlockOperationJobs.TickReport::mutations).average().orElse(0);
            int maxInspected = ticks.stream().mapToInt(BlockOperationJobs.TickReport::inspected).max().orElse(0);
            lines.add(new Line("Changes per tick", "max " + maxChanges + ", mean " + String.format(Locale.ROOT, "%.1f", meanChanges)));
            lines.add(new Line("Inspected per tick", "max " + maxInspected));
            lines.add(new Line("Handler time", "p95 " + millis(percentile(nanos, 95)) + " ms, max "
                + millis(nanos[nanos.length - 1]) + " ms"));
        }
        lines.add(new Line("Runs finished", String.valueOf(finished)));
        if (!runs.isEmpty()) lines.add(new Line("Last run", describe(runs.get(runs.size() - 1))));
        lines.add(new Line("Running", running == null ? "no job" : describe(running) + " so far"));
        return lines;
    }

    /** Nearest-rank percentile of sorted values. */
    static long percentile(long[] sorted, int percent) {
        if (sorted.length == 0) return 0;
        int rank = (int) Math.ceil(percent / 100.0 * sorted.length);
        return sorted[Math.max(0, Math.min(sorted.length, rank) - 1)];
    }

    private static String describe(Run run) {
        return run.ticks() + " tick(s), " + run.mutations() + " change(s), " + run.inspected() + " inspected, max "
            + millis(run.maxNanos()) + " ms";
    }

    private static String millis(long nanos) { return String.format(Locale.ROOT, "%.3f", nanos / 1_000_000.0); }
}
