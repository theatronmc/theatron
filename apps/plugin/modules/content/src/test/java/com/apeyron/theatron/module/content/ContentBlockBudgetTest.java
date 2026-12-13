package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.world.WorldBlockOperationsContract;
import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import org.junit.jupiter.api.Test;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Sprint 134 Ticket 14: Content's one per-tick budget on its own, driven by a scripted clock and scripted ticks, so every
 * assertion is deterministic: the ceiling (32 changes, the 2 ms target, the first unit of a tick always running), the fixed
 * round-robin order, no starvation, work handed back running at once only while nothing else waits, event work waiting for a
 * later tick, and a harness that runs a task in the window that caused it starting the next one. The systems' own lanes are
 * proven through the real runtime in {@code ContentBlockMaxLoadTest}.
 */
final class ContentBlockBudgetTest {
    private static final Logger LOGGER = Logger.getLogger("content-block-budget-test");

    private final AtomicLong clock = new AtomicLong();
    private final AtomicInteger tick = new AtomicInteger();
    private final Scheduled main = new Scheduled();
    private final List<ContentBlockBudget.Kind> served = new ArrayList<>();
    private final ContentBlockBudget budget = new ContentBlockBudget(main, LOGGER);

    {
        budget.useClock(clock::get);
        budget.useTicks(tick::get);
    }

    // ---- The ceiling.

    @Test
    void aTickRunsAtMostThirtyTwoChangesAndItsFirstUnitAlwaysRuns() {
        Queue work = add(ContentBlockBudget.Kind.RECONCILIATION, true, 0, 1);
        work.fill(100);
        budget.offer(work);
        assertEquals(32, work.done, "the change ceiling ends the tick");
        List<Integer> perTick = new ArrayList<>();
        while (work.pending()) perTick.add(nextTick(work));
        assertEquals(List.of(32, 32, 4), perTick);
        assertTrue(budget.reports().stream().allMatch(report -> report.changes() <= WorldBlockOperationsContract.MUTATIONS_PER_TICK));
    }

    @Test
    void noUnitStartsOnceTheTimeTargetIsSpentSoATickEndsWithinOneUnitOfIt() {
        // 0.3 ms a unit: after six units 1.8 ms are spent, a seventh starts under the target and ends at 2.1 ms; no eighth.
        Queue work = add(ContentBlockBudget.Kind.STATES, true, 300_000, 1);
        work.fill(20);
        budget.offer(work);
        assertEquals(7, work.done);
        assertEquals(2_100_000L, budget.reports().get(0).elapsedNanos());
        assertEquals(List.of(7, 6), List.of(nextTick(work), nextTick(work)));
        // A unit longer than the whole target still runs, alone, as the first of its tick: work progresses however slow.
        Queue slow = add(ContentBlockBudget.Kind.PLACEMENTS, true, 5_000_000, 1);
        slow.fill(3);
        List<Integer> perTick = new ArrayList<>();
        while (slow.pending()) perTick.add(nextTick(slow));
        assertEquals(List.of(1, 1, 1), perTick);
    }

    @Test
    void aUnitThatWouldPassTheCeilingWaitsForTheNextTick() {
        // Light retirement weighs its instance's listed cells: five units of six make 30 changes, a sixth would make 36.
        Queue lights = add(ContentBlockBudget.Kind.LIGHTS, true, 0, 6);
        lights.fill(12);
        budget.offer(lights);
        assertEquals(5, lights.done);
        assertEquals(30, budget.reports().get(0).changes());
        assertEquals(List.of(5, 2), List.of(nextTick(lights), nextTick(lights)));
    }

    // ---- Order and fairness.

    @Test
    void lanesAreServedRoundRobinInTheFixedOrderFromTheLaneAfterTheOneServedLast() {
        Map<ContentBlockBudget.Kind, Queue> lanes = allLanes(700_000);
        lanes.values().forEach(queue -> queue.fill(4));
        budget.wake();
        List<List<ContentBlockBudget.Kind>> ticks = new ArrayList<>();
        for (int index = 0; index < 4; index++) {
            served.clear();
            advance();
            ticks.add(List.copyOf(served));
        }
        // 0.7 ms a unit: three a tick. The order is Kind's, cyclic, and each tick starts after the lane served last. Furniture's
        // commits and removals, then its reconciliation, are the eighth and ninth lanes; seat mounts the tenth; storage views the
        // eleventh.
        assertEquals(11, ContentBlockBudget.Kind.values().length);
        assertEquals(List.of(
            List.of(ContentBlockBudget.Kind.BREAKS, ContentBlockBudget.Kind.FORCES, ContentBlockBudget.Kind.SUPPORT),
            List.of(ContentBlockBudget.Kind.STATES, ContentBlockBudget.Kind.PLACEMENTS, ContentBlockBudget.Kind.LIGHTS),
            List.of(ContentBlockBudget.Kind.RECONCILIATION, ContentBlockBudget.Kind.FURNITURE,
                ContentBlockBudget.Kind.FURNITURE_RECONCILIATION),
            List.of(ContentBlockBudget.Kind.SEATS, ContentBlockBudget.Kind.STORAGE, ContentBlockBudget.Kind.BREAKS)), ticks);
    }

    @Test
    void noLaneStarvesEvenWhenEachTickFitsOnlyOneUnit() {
        Map<ContentBlockBudget.Kind, Queue> lanes = allLanes(5_000_000);
        lanes.values().forEach(queue -> queue.fill(10));
        budget.wake();
        int kinds = ContentBlockBudget.Kind.values().length;
        for (int round = 0; round < 10; round++) {
            served.clear();
            for (int index = 0; index < kinds; index++) advance();
            // Every lane with work is served within as many ticks as there are lanes.
            assertEquals(List.of(ContentBlockBudget.Kind.values()), served, "round " + round);
        }
        assertTrue(lanes.values().stream().noneMatch(Queue::pending));
        advance();
        assertFalse(main.armed(), "the tick task stops once nothing is queued");
    }

    @Test
    void workHandedBackRunsAtOnceOnlyWhileNoLaneHasWorkReadyAndWaiting() {
        Queue states = add(ContentBlockBudget.Kind.STATES, true, 0, 1);
        Queue breaks = add(ContentBlockBudget.Kind.BREAKS, false, 0, 1);
        states.fill(1);
        budget.offer(states);
        assertEquals(1, states.done, "uncontended: at once");

        // A break queued by an event is ready only from a later tick's tick task: it holds nothing up before that.
        breaks.fill(1);
        states.fill(1);
        budget.offer(states);
        assertEquals(2, states.done);
        tick.incrementAndGet();
        states.fill(1);
        budget.offer(states);
        assertEquals(3, states.done, "the tick task has not run yet in this tick");
        assertEquals(0, breaks.done, "an event's work waits for a later tick's tick task");

        // That tick's budget is spent before its tick task runs: the break it finds ready stays waiting, first in the rotation.
        states.fill(40);
        budget.offer(states);
        assertEquals(3 + 31, states.done);
        main.runScheduled();
        assertEquals(0, breaks.done, "no room left this tick");

        // The next tick: the break is ready and waiting, so a commit handed back waits for the rotation, which has the whole tick.
        tick.incrementAndGet();
        states.fill(1);
        budget.offer(states);
        assertEquals(34, states.done, "contended: it waits for its turn");
        served.clear();
        main.runScheduled();
        assertEquals(1, breaks.done);
        assertEquals(ContentBlockBudget.Kind.BREAKS, served.get(0), "the waiting break first");
        assertEquals(44, states.done, "the rest of the commits after it, in the same tick");
    }

    // ---- Ticks.

    @Test
    void aTaskRunInTheWindowThatScheduledItStartsTheNextSoEventWorkIsNeverStuck() {
        // Bukkit's tick never moves here, as in a harness that only runs scheduled tasks.
        Queue forces = add(ContentBlockBudget.Kind.FORCES, false, 0, 1);
        forces.fill(40);
        budget.wake();
        long first = budget.window();
        assertEquals(0, forces.done);
        main.runScheduled();
        assertTrue(budget.window() > first, "a later window");
        assertEquals(32, forces.done);
        main.runScheduled();
        assertEquals(40, forces.done);
        // On Paper a task or a result always runs in a later tick: nothing is opened for it then.
        tick.incrementAndGet();
        long now = budget.window();
        budget.caused(now - 1);
        assertEquals(now, budget.window());
        budget.caused(now);
        assertEquals(now + 1, budget.window(), "a result handled in the window that asked for it belongs to the next");
    }

    @Test
    void closedItRunsNothingAndSchedulesNothing() {
        Queue work = add(ContentBlockBudget.Kind.SUPPORT, false, 0, 1);
        work.fill(3);
        budget.wake();
        budget.close();
        main.runScheduled();
        budget.offer(work);
        assertEquals(0, work.done);
        assertFalse(main.armed());
    }

    // ---- The operator view.

    @Test
    void blocksStatusSummarisesTheKeptTicksWholeAndPerLaneWithNearestRankPercentiles() {
        assertEquals(List.of("Budget ticks 0 with work (last 64 kept)"), text(ContentBlockStatusCommand.budget(budget.reports())));
        // 0.3 ms a unit: states run 7, 7 and 6 units in three ticks; one 5 ms placement then runs alone in a fourth.
        Queue states = add(ContentBlockBudget.Kind.STATES, true, 300_000, 1);
        states.fill(20);
        budget.offer(states);
        nextTick(states);
        nextTick(states);
        Queue slow = add(ContentBlockBudget.Kind.PLACEMENTS, true, 5_000_000, 1);
        slow.fill(1);
        nextTick(slow);
        assertEquals(List.of(
            "Budget ticks 4 with work (last 64 kept)",
            "Budget per tick 4 tick(s), 21 unit(s), 21 change(s), max 7/tick, p95 5.000 ms, max 5.000 ms",
            "Budget states 3 tick(s), 20 unit(s), 20 change(s), max 7/tick, p95 2.100 ms, max 2.100 ms",
            "Budget placements 1 tick(s), 1 unit(s), 1 change(s), max 1/tick, p95 5.000 ms, max 5.000 ms"),
            text(ContentBlockStatusCommand.budget(budget.reports())));
    }

    private static List<String> text(List<ContentBlockStatusCommand.Line> lines) {
        return lines.stream().map(line -> line.label() + " " + line.value()).toList();
    }

    // ---- Fixtures.

    private Map<ContentBlockBudget.Kind, Queue> allLanes(long cost) {
        Map<ContentBlockBudget.Kind, Queue> lanes = new EnumMap<>(ContentBlockBudget.Kind.class);
        // Added in reverse: the order served is Kind's, never the order added.
        List<ContentBlockBudget.Kind> kinds = new ArrayList<>(List.of(ContentBlockBudget.Kind.values()));
        Collections.reverse(kinds);
        for (ContentBlockBudget.Kind kind : kinds) lanes.put(kind, add(kind, false, cost, 1));
        return lanes;
    }

    private Queue add(ContentBlockBudget.Kind kind, boolean immediate, long cost, int weight) {
        Queue queue = new Queue(kind, immediate, cost, weight);
        budget.add(queue);
        return queue;
    }

    /** One server tick: Bukkit's tick moves on and the scheduled tick task runs. Returns the units {@code lane} ran in it. */
    private int nextTick(Queue lane) {
        int before = lane.done;
        advance();
        return lane.done - before;
    }

    private void advance() {
        tick.incrementAndGet();
        main.runScheduled();
    }

    /** A lane of numbered units, each stamped with the window it was queued in; each costs {@code cost} of clock time. */
    private final class Queue extends ContentBlockBudget.Lane {
        final ArrayDeque<Long> items = new ArrayDeque<>();
        final boolean immediate;
        final long cost;
        final int weight;
        int done;

        Queue(ContentBlockBudget.Kind kind, boolean immediate, long cost, int weight) {
            super(kind);
            this.immediate = immediate;
            this.cost = cost;
            this.weight = weight;
        }

        void fill(int count) {
            long window = budget.window();
            for (int index = 0; index < count; index++) items.add(window);
            budget.wake();
        }

        @Override boolean ready(long window) { return !items.isEmpty() && (immediate || items.peek() < window); }

        @Override boolean pending() { return !items.isEmpty(); }

        @Override int weight(long window) { return weight; }

        @Override int run(long window) {
            items.poll();
            clock.addAndGet(cost);
            served.add(kind);
            done++;
            return weight;
        }
    }

    /** Later work waits here until the test lets a tick pass. */
    private static final class Scheduled implements MainThread {
        private final List<Runnable> tasks = new ArrayList<>();

        @Override public void execute(Runnable task) { task.run(); }

        @Override public Registration later(long delayTicks, Runnable task) {
            tasks.add(task);
            return () -> tasks.remove(task);
        }

        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }

        boolean armed() { return !tasks.isEmpty(); }

        void runScheduled() {
            List<Runnable> due = List.copyOf(tasks);
            tasks.clear();
            due.forEach(Runnable::run);
        }
    }
}
