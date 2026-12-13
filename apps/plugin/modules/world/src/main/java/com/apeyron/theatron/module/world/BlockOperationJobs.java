package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ability.AbilityOutcome;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract.Outcome;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

/**
 * The shared budget behind every World block operation: one FIFO of bulk jobs, one module-owned
 * tick task that exists only while a job does, and one ceiling per tick for all of them. Each tick
 * visits blocks oldest job first until {@link WorldBlockOperationsContract#MUTATIONS_PER_TICK} blocks
 * changed, a whole job's worth of blocks was inspected, or {@link #TICK_BUDGET_NANOS} of handler time
 * elapsed. No visit starts after the time target; the first visit of a tick always runs, so work
 * progresses however slow the server is. Oldest first bounds each job by the work admitted before it.
 */
public final class BlockOperationJobs implements AutoCloseable {
    /** Measured handler-time target per tick. The mutation count is a ceiling, not permission to exceed it. */
    public static final long TICK_BUDGET_NANOS = 2_000_000L;
    /** Blocks admitted and not yet visited, across every job: at the full rate the newest job ends within 128 ticks. */
    public static final int MAX_QUEUED_BLOCKS = 4_096;
    /** Ticks a job may run, so it ends with its own outcome inside the host's 200-tick action deadline. */
    public static final int JOB_TICK_LIMIT = 180;

    /** One tick of work, as tests and diagnostics measure it. */
    public record TickReport(long tick, int jobs, int mutations, int inspected, long elapsedNanos) {}

    private final MainThread mainThread;
    private final LongSupplier clock;
    private final Consumer<TickReport> reports;
    private final List<Job> jobs = new ArrayList<>();
    private Registration ticking;
    private long ticks;
    private boolean visiting;
    private boolean active = true;

    BlockOperationJobs(MainThread mainThread, LongSupplier clock, Consumer<TickReport> reports) {
        this.mainThread = Objects.requireNonNull(mainThread);
        this.clock = Objects.requireNonNull(clock);
        this.reports = Objects.requireNonNull(reports);
    }

    boolean busy(UUID player) { return jobs.stream().anyMatch(job -> !job.done && job.playerId.equals(player)); }
    int size() { return (int) jobs.stream().filter(job -> !job.done).count(); }
    int queuedBlocks() { return jobs.stream().filter(job -> !job.done).mapToInt(Job::remaining).sum(); }
    boolean ticking() { return ticking != null; }

    CompletableFuture<Outcome> admit(Job job) {
        if (!active) throw new IllegalStateException("Block operations are closed");
        job.admittedTick = ticks;
        jobs.add(job);
        // The first block waits for the next tick: never inside the event that admitted the job.
        if (ticking == null) ticking = mainThread.repeating(1, 1, this::tick);
        return job.completion;
    }

    /** Logout, death and world change cancel the player's job whatever it has done so far. */
    void cancel(UUID player, String reason) {
        for (var job : List.copyOf(jobs))
            if (!job.done && job.playerId.equals(player)) job.finish(job.cancelled(reason));
        settle();
    }

    void tick() {
        if (!active) return; // A task retained past close changes nothing.
        long now = ++ticks;
        long start = clock.getAsLong();
        int mutations = 0, inspected = 0;
        visiting = true;
        try {
            // Every queued job answers for its owner each tick, not only when its turn comes.
            for (var job : List.copyOf(jobs)) if (!job.done) job.interrupted(now).ifPresent(job::finish);
            work:
            for (int index = 0; index < jobs.size(); index++) {
                var job = jobs.get(index);
                // A job admitted from inside this tick's work (another chain's listener) waits for the next tick.
                if (job.admittedTick == now) continue;
                while (!job.done) {
                    if (!active || mutations + job.changesPerVisit() > WorldBlockOperationsContract.MUTATIONS_PER_TICK
                        || inspected >= WorldBlockOperationsContract.MAX_SELECTED
                        || inspected > 0 && clock.getAsLong() - start >= TICK_BUDGET_NANOS) break work;
                    inspected++;
                    try { mutations += job.visit(now); }
                    catch (RuntimeException failure) { job.finish(job.failed(failure)); }
                }
            }
        } finally {
            visiting = false;
            long elapsed = clock.getAsLong() - start;
            settle();
            reports.accept(new TickReport(now, jobs.size(), mutations, inspected, elapsed));
        }
    }

    private void settle() {
        if (visiting) return;
        jobs.removeIf(job -> job.done);
        if (jobs.isEmpty() && ticking != null) { ticking.close(); ticking = null; }
    }

    @Override public void close() {
        if (!active) return;
        active = false;
        for (var job : List.copyOf(jobs)) if (!job.done) job.finish(job.cancelled("World block operations closed"));
        jobs.clear();
        if (ticking != null) { ticking.close(); ticking = null; }
    }

    /** One bulk job owned by one player's live execution. A kind of job visits one block at a time. */
    abstract static class Job {
        final UUID playerId;
        final CompletableFuture<Outcome> completion = new CompletableFuture<>();
        long admittedTick;
        boolean done;
        int changed, denied, stale, unloaded, ineligible;

        Job(UUID playerId) { this.playerId = Objects.requireNonNull(playerId); }

        abstract int remaining();
        /** Why the job must stop before touching another block, or empty while its owner is current. */
        abstract Optional<Outcome> interrupted(long tick);
        /** Visits exactly one block and returns how many blocks it changed. It may finish the job. */
        abstract int visit(long tick);
        /** The most blocks one visit may change, so a tick never passes the ceiling. */
        int changesPerVisit() { return 1; }
        /** What a change did to a block, for the outcome's detail. */
        String verb() { return "broken"; }

        final boolean expired(long tick) { return tick - admittedTick > JOB_TICK_LIMIT; }
        final int skipped() { return denied + stale + unloaded + ineligible; }

        final void count(ProtectedBlockBreak.Result result) {
            switch (result) {
                case CHANGED -> changed++;
                case DENIED -> denied++;
                case STALE -> stale++;
                case UNLOADED -> unloaded++;
                case INELIGIBLE -> ineligible++;
            }
        }

        final void finish(Outcome outcome) {
            if (done) return;
            done = true;
            completion.complete(outcome);
        }

        /** Every block was visited. */
        final Outcome finished() {
            if (changed > 0) return new Outcome(AbilityOutcome.APPLIED, changed, skipped(), detail("finished"));
            if (denied > 0 && denied == skipped()) return new Outcome(AbilityOutcome.DENIED, 0, skipped(), detail("protection refused every block"));
            return new Outcome(AbilityOutcome.NO_ELIGIBLE_TARGET, 0, skipped(), detail("no block could be broken"));
        }

        /** The job stopped early for its own reason: partial once something changed. */
        final Outcome stopped(AbilityOutcome unchanged, String reason) {
            return new Outcome(changed > 0 ? AbilityOutcome.PARTIAL : unchanged, changed, skipped(), detail(reason));
        }

        final Outcome cancelled(String reason) { return new Outcome(AbilityOutcome.CANCELLED, changed, skipped(), detail(reason)); }

        final Outcome failed(RuntimeException failure) {
            return new Outcome(AbilityOutcome.FAILED, changed, skipped(), detail("the server failed: " + failure));
        }

        private String detail(String reason) {
            String detail = reason + ": " + changed + " " + verb() + ", " + skipped() + " skipped (" + denied + " protected, "
                + stale + " changed, " + unloaded + " unloaded, " + ineligible + " ineligible)";
            return detail.length() <= 256 ? detail : detail.substring(0, 256);
        }
    }
}
