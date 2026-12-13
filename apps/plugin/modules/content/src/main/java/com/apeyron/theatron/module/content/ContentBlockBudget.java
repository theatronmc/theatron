package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import org.bukkit.Bukkit;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.IntSupplier;
import java.util.function.LongSupplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * The one per-tick budget of Content's scheduled custom-block work. Server thread only. Every piece of work that runs after the
 * event or write that caused it draws from it, one instance at a time, in a fixed cyclic order of {@link Kind lanes}; work inside a
 * Paper event never waits for it. In one tick no unit starts once {@link WorldBlockOperationsContract#MUTATIONS_PER_TICK} changes
 * were made or {@link #TICK_BUDGET_NANOS} of unit time passed, nor one that would cross the ceiling; the first unit of a tick
 * always runs. Work a journal result hands back runs where it arrives while there is room and no lane waits; work an event queued
 * waits for a later tick's task, which serves the ready lanes round-robin, so no lane starves. When a harness runs a task in the
 * window that caused it, the next window begins ({@link #caused}); on Paper that never happens.
 */
final class ContentBlockBudget {
    /** World's measured target per tick; World's own {@code BlockOperationJobs.TICK_BUDGET_NANOS} is module-internal. */
    static final long TICK_BUDGET_NANOS = 2_000_000L;
    static final int REPORTED_TICKS = 64;

    /** The lanes, in the fixed order the tick task serves them. */
    enum Kind {
        BREAKS,
        FORCES,
        SUPPORT,
        STATES,
        PLACEMENTS,
        LIGHTS,
        RECONCILIATION,
        /** Furniture placement commits and removals ({@link ContentFurnitureRuntime}). */
        FURNITURE,
        /** Loaded-chunk comparison of furniture records with the world ({@link ContentFurnitureReconciliation}). */
        FURNITURE_RECONCILIATION,
        /** Players mounting the furniture seats reserved for them, or put down from seats an event released
         * ({@link ContentFurnitureSeats}). */
        SEATS,
        /** Furniture containers' views opening once their sessions are durably marked, or closing once an event ended them
         * ({@link ContentFurnitureStorage}). */
        STORAGE
    }

    record Usage(int units, int changes, long nanos) {}

    /** One tick's work (a window: a Bukkit tick, see {@link #caused}), as tests and the status view measure it. */
    record TickReport(long window, int tick, int units, int changes, long elapsedNanos, Map<Kind, Usage> lanes) {
        TickReport {
            EnumMap<Kind, Usage> copy = new EnumMap<>(Kind.class);
            copy.putAll(lanes);
            lanes = Collections.unmodifiableMap(copy);
        }

        Usage lane(Kind kind) { return lanes.getOrDefault(kind, new Usage(0, 0, 0)); }
    }

    abstract static class Lane {
        final Kind kind;

        Lane(Kind kind) { this.kind = Objects.requireNonNull(kind, "kind"); }

        /** Whether a unit may run now: at once for a journal result's work, from a later tick's task for an event's. */
        abstract boolean ready(long due);

        abstract boolean pending();

        /** The most changes the next unit may make, for the ceiling; called right after {@link #ready} answered true. */
        int weight(long due) { return 1; }

        abstract int run(long due);

        void settle() {}
    }

    private final MainThread main;
    private final Logger logger;
    private final List<Lane> lanes = new ArrayList<>();
    private final ArrayDeque<TickReport> history = new ArrayDeque<>();
    private final EnumMap<Kind, long[]> usage = new EnumMap<>(Kind.class);
    /** How the runtime groups one run's journal writes: the tick task's, or one run a journal result handed back. */
    interface Batches {
        void batch(Runnable work, boolean tick);
    }

    private LongSupplier clock = System::nanoTime;
    private IntSupplier ticks = Bukkit::getCurrentTick;
    private Batches batches = (work, tick) -> work.run();
    private long window;
    private int windowTick;
    private boolean opened;
    /** The window the latest tick task started in: work an event queued before it is ready. */
    private long served;
    private int units;
    private int changes;
    private long spent;
    private int cursor;
    private Registration next;
    private long nextCause;
    private boolean drawing;
    private boolean closed;

    ContentBlockBudget(MainThread main, Logger logger) {
        this.main = Objects.requireNonNull(main, "main thread");
        this.logger = Objects.requireNonNull(logger, "logger");
    }

    void add(Lane lane) {
        for (Lane added : lanes) if (added.kind == lane.kind) throw new IllegalStateException("one lane per kind: " + lane.kind);
        lanes.add(lane);
        lanes.sort((left, right) -> left.kind.compareTo(right.kind));
    }

    /** Test seam: the clock the time target reads. */
    void useClock(LongSupplier clock) { this.clock = Objects.requireNonNull(clock, "clock"); }

    /** Test seam: the tick number a window is keyed to. */
    void useTicks(IntSupplier ticks) { this.ticks = Objects.requireNonNull(ticks, "ticks"); }

    void useBatches(Batches batches) { this.batches = Objects.requireNonNull(batches, "batches"); }

    /** The current window (tick), opening the next one when Bukkit's tick moved on. Monotonic. */
    long window() {
        int tick = ticks.getAsInt();
        if (!opened || tick != windowTick) open(tick);
        return window;
    }

    /** Work caused in window {@code cause} runs now; in that same window (a harness), the next window begins. */
    void caused(long cause) {
        if (window() == cause) open(windowTick);
    }

    /** Work a journal result made runnable runs at once while no lane waits and the tick has room; the rest waits. */
    void offer(Lane lane) {
        if (closed) return;
        if (!drawing) {
            window();
            if (!contended(lane) && lane.ready(served) && room(lane.weight(served))) {
                batches.batch(() -> {
                    while (lane.ready(served) && room(lane.weight(served))) draw(lane);
                }, false);
                settle(lane);
            }
        }
        wakeIfPending();
    }

    void wake() {
        if (closed || next != null) return;
        nextCause = window();
        try {
            next = main.later(1, this::tick);
        } catch (RuntimeException rejected) {
            logger.log(Level.WARNING, "Custom block work could not be scheduled on the server thread", rejected);
        }
    }

    List<TickReport> reports() {
        List<TickReport> all = new ArrayList<>(history);
        if (units > 0) all.add(report());
        return List.copyOf(all);
    }

    /** Stops: no tick task runs again and nothing more is drawn; every system's close deals with what it queued. */
    void close() {
        closed = true;
        if (next != null) next.close();
        next = null;
    }

    boolean closed() { return closed; }

    private void tick() {
        next = null;
        if (closed) return;
        caused(nextCause);
        served = window();
        Set<Lane> ran = new LinkedHashSet<>();
        try {
            // One batch: every change the units make, and whatever earlier ticks put off, is written once per chunk at its end.
            batches.batch(() -> serve(ran), true);
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "Custom block journal snapshots of this tick could not be queued", failure);
        }
        ran.forEach(this::settle);
        wakeIfPending();
    }

    private void serve(Set<Lane> ran) {
        int idle = 0;
        while (!lanes.isEmpty() && idle < lanes.size()) {
            Lane lane = lanes.get(cursor);
            if (!lane.ready(served)) {
                cursor = (cursor + 1) % lanes.size();
                idle++;
                continue;
            }
            // The lane that found no room goes first next tick.
            if (!room(lane.weight(served))) break;
            draw(lane);
            ran.add(lane);
            cursor = (cursor + 1) % lanes.size();
            idle = 0;
        }
    }

    private void settle(Lane lane) {
        try {
            lane.settle();
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "Custom block " + lane.kind.name().toLowerCase(Locale.ROOT) + " diagnostics failed", failure);
        }
    }

    private boolean contended(Lane lane) {
        for (Lane other : lanes) if (other != lane && other.ready(served)) return true;
        return false;
    }

    /** The first unit of a tick always runs; no unit starts past the change ceiling or once the time target is spent. */
    private boolean room(int weight) {
        return units == 0 || changes + Math.max(0, weight) <= WorldBlockOperationsContract.MUTATIONS_PER_TICK
            && changes < WorldBlockOperationsContract.MUTATIONS_PER_TICK
            && spent < TICK_BUDGET_NANOS;
    }

    private void draw(Lane lane) {
        long start = clock.getAsLong();
        int made = 0;
        drawing = true;
        try {
            made = Math.max(0, lane.run(served));
        } catch (RuntimeException failure) {
            logger.log(Level.WARNING, "A unit of custom block " + lane.kind.name().toLowerCase(Locale.ROOT) + " work failed", failure);
        } finally {
            drawing = false;
            long elapsed = Math.max(0, clock.getAsLong() - start);
            units++;
            changes += made;
            spent += elapsed;
            long[] share = usage.computeIfAbsent(lane.kind, ignored -> new long[3]);
            share[0]++;
            share[1] += made;
            share[2] += elapsed;
        }
    }

    private void wakeIfPending() {
        for (Lane lane : lanes) {
            if (lane.pending()) {
                wake();
                return;
            }
        }
    }

    private void open(int tick) {
        if (units > 0) {
            history.addLast(report());
            while (history.size() > REPORTED_TICKS) history.removeFirst();
        }
        window++;
        windowTick = tick;
        opened = true;
        units = 0;
        changes = 0;
        spent = 0;
        usage.clear();
    }

    private TickReport report() {
        Map<Kind, Usage> lanes = new EnumMap<>(Kind.class);
        usage.forEach((kind, share) -> lanes.put(kind, new Usage((int) share[0], (int) share[1], share[2])));
        return new TickReport(window, windowTick, units, changes, spent, lanes);
    }
}
