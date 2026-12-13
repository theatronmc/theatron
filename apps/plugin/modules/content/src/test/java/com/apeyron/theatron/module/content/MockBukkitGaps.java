package com.apeyron.theatron.module.content;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Assumptions;

/**
 * Known defects of the MockBukkit build a lane pins in {@code targets.json} ({@code mockBukkitGaps}),
 * handed in by the build as {@code theatron.mockBukkitGaps}. A test that needs a behaviour the lane's
 * test double gets wrong is skipped on that lane only, by name, so the skip is visible in the lane's
 * report and in the matrix diff; the same test still runs on every lane whose double is sound, and
 * the runtime itself is proven on a real Paper server by the release rehearsal (Sprint 178, ADR-0134).
 *
 * <ul>
 *   <li>{@code item-serialization}: {@code ItemStack.serialize()} throws "Not implemented"
 *       (MockBukkit 4.55–4.93, the builds bound to Paper 1.21.6–1.21.8).</li>
 *   <li>{@code door-half-names}: a door's {@code half} serialises as {@code bottom}/{@code top} instead
 *       of Paper's {@code lower}/{@code upper}, so a placed door never matches its profile (same builds).</li>
 * </ul>
 */
final class MockBukkitGaps {
    private MockBukkitGaps() {}

    static final String ITEM_SERIALIZATION = "item-serialization";
    static final String DOOR_HALF_NAMES = "door-half-names";

    private static final Set<String> GAPS = Arrays.stream(System.getProperty("theatron.mockBukkitGaps", "").split(","))
        .map(String::trim).filter(gap -> !gap.isEmpty()).collect(Collectors.toUnmodifiableSet());

    static boolean has(String gap) { return GAPS.contains(gap); }

    /** {@code @DisabledIf} targets: one per documented gap. */
    static boolean itemSerialization() { return has(ITEM_SERIALIZATION); }
    static boolean doorHalfNames() { return has(DOOR_HALF_NAMES); }

    /** For dynamic tests: skips this case when the lane's double cannot represent it. */
    static void assumeSound(String gap) {
        Assumptions.assumeFalse(has(gap), () -> "MockBukkit gap on " + System.getProperty("theatron.target") + ": " + gap);
    }
}
