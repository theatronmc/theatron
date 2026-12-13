package com.apeyron.theatron.module.world;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The operator view measures only what the jobs report: per-tick counts, handler time and the length of each run. */
class WorldBlockOperationsStatusTest {
    private static BlockOperationJobs.TickReport tick(long tick, int jobs, int mutations, int inspected, long nanos) {
        return new BlockOperationJobs.TickReport(tick, jobs, mutations, inspected, nanos);
    }

    private static List<String> text(WorldBlockOperationsStatus status) {
        return status.lines().stream().map(line -> line.label() + " " + line.value()).toList();
    }

    @Test void anIdleServerReportsNoMeasurementAndNoJob() {
        assertEquals(List.of("Ticks measured 0 (last 256 kept)", "Runs finished 0", "Running no job"),
            text(new WorldBlockOperationsStatus()));
    }

    @Test void aRunEndsWithTheTickThatLeavesNoJobAndItsTicksAreTheCompletionTime() {
        var status = new WorldBlockOperationsStatus();
        status.accept(tick(1, 1, 32, 32, 1_200_000));
        status.accept(tick(2, 1, 32, 40, 2_100_000));
        var running = text(status);
        assertTrue(running.contains("Running 2 tick(s), 64 change(s), 72 inspected, max 2.100 ms so far"), running.toString());
        assertTrue(running.contains("Runs finished 0"), running.toString());

        status.accept(tick(3, 0, 8, 9, 300_000));
        var lines = text(status);
        assertTrue(lines.contains("Ticks measured 3 (last 256 kept)"), lines.toString());
        assertTrue(lines.contains("Changes per tick max 32, mean 24.0"), lines.toString());
        assertTrue(lines.contains("Inspected per tick max 40"), lines.toString());
        assertTrue(lines.contains("Handler time p95 2.100 ms, max 2.100 ms"), lines.toString());
        assertTrue(lines.contains("Runs finished 1"), lines.toString());
        assertTrue(lines.contains("Last run 3 tick(s), 72 change(s), 81 inspected, max 2.100 ms"), lines.toString());
        assertTrue(lines.contains("Running no job"), lines.toString());
    }

    @Test void itKeepsABoundedWindowAndNearestRankPercentiles() {
        var status = new WorldBlockOperationsStatus();
        for (int index = 1; index <= 300; index++) status.accept(tick(index, index % 10 == 0 ? 0 : 1, 1, 1, index * 1_000L));
        var lines = text(status);
        assertTrue(lines.contains("Ticks measured 256 (last 256 kept)"), lines.toString());
        // The kept window holds ticks 45..300: the 95th percentile of 256 values is the 244th, tick 288.
        assertTrue(lines.contains("Handler time p95 0.288 ms, max 0.300 ms"), lines.toString());
        assertTrue(lines.contains("Runs finished 30"), lines.toString());
        assertEquals(0, WorldBlockOperationsStatus.percentile(new long[0], 95));
        assertEquals(5, WorldBlockOperationsStatus.percentile(new long[] {1, 2, 3, 4, 5}, 95));
        assertEquals(1, WorldBlockOperationsStatus.percentile(new long[] {1, 2, 3, 4, 5}, 1));
    }
}
