package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Kind;
import com.apeyron.theatron.api.flow.BlockEventsExtensionContract.Occurrence;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

final class BlockEventsExtensionRuntimeTest {
    private final Logger logger = Logger.getLogger("block-events-test");
    private final com.apeyron.theatron.api.world.BlockPosition position = new com.apeyron.theatron.api.world.BlockPosition(UUID.randomUUID(), -1, 70, 2);
    private final Occurrence broken = new Occurrence(Kind.BREAK, UUID.randomUUID(), "minecraft:stone", position);

    @Test void subscriptionsAreIndependentFilteredAndIdempotentlyCancellable() {
        try (var runtime = new BlockEventsExtensionRuntime(() -> true, logger)) {
            List<Occurrence> received = new ArrayList<>();
            Consumer<Occurrence> callback = received::add;
            var first = runtime.subscribe(Kind.BREAK, callback);
            var second = runtime.subscribe(Kind.BREAK, callback);
            runtime.subscribe(Kind.PLACE, callback);
            runtime.emit(broken);
            assertEquals(List.of(broken, broken), received);
            first.close(); first.close();
            runtime.emit(broken);
            assertEquals(3, received.size());
            second.close();
            var placed = new Occurrence(Kind.PLACE, UUID.randomUUID(), "minecraft:dirt", position);
            runtime.emit(placed);
            assertEquals(placed, received.getLast());
            assertEquals(4, received.size());
        }
    }

    @Test void callbackCancellationAndNewSubscriptionsTakeEffectAtDefinedBoundaries() {
        try (var runtime = new BlockEventsExtensionRuntime(() -> true, logger)) {
            List<String> received = new ArrayList<>();
            Registration[] later = new Registration[1];
            AtomicBoolean once = new AtomicBoolean();
            runtime.subscribe(Kind.BREAK, event -> {
                received.add("first");
                later[0].close();
                if (once.compareAndSet(false, true)) runtime.subscribe(Kind.BREAK, next -> received.add("new"));
            });
            later[0] = runtime.subscribe(Kind.BREAK, event -> received.add("cancelled"));
            runtime.emit(broken);
            assertEquals(List.of("first"), received);
            runtime.emit(broken);
            assertEquals(List.of("first", "first", "new"), received);
        }
    }

    @Test void aFailingCallbackDoesNotPreventAnotherAndCloseDuringDeliveryStopsRemainingCallbacks() {
        var runtime = new BlockEventsExtensionRuntime(() -> true, logger);
        List<String> received = new ArrayList<>();
        runtime.subscribe(Kind.BREAK, event -> { throw new IllegalStateException("fixture failure"); });
        runtime.subscribe(Kind.BREAK, event -> { received.add("close"); runtime.close(); });
        runtime.subscribe(Kind.BREAK, event -> received.add("must not run"));
        runtime.emit(broken);
        runtime.emit(broken);
        assertEquals(List.of("close"), received);
        assertThrows(IllegalStateException.class, () -> runtime.subscribe(Kind.BREAK, event -> {}));
        runtime.close();
    }

    @Test void threadAndBudgetChecksFailBeforeAcquiringSubscriptions() {
        var onThread = new AtomicBoolean(false);
        try (var runtime = new BlockEventsExtensionRuntime(onThread::get, logger)) {
            assertThrows(IllegalStateException.class, () -> runtime.subscribe(Kind.BREAK, event -> {}));
            assertThrows(IllegalStateException.class, () -> runtime.emit(broken));
            onThread.set(true);
            var registration = runtime.subscribe(Kind.BREAK, event -> {});
            onThread.set(false);
            assertThrows(IllegalStateException.class, registration::close);
            onThread.set(true);
            registration.close();
            List<Registration> registrations = new ArrayList<>();
            for (int i = 0; i < BlockEventsExtensionRuntime.MAX_SUBSCRIPTIONS; i++) registrations.add(runtime.subscribe(Kind.BREAK, event -> {}));
            assertThrows(IllegalStateException.class, () -> runtime.subscribe(Kind.PLACE, event -> {}));
            registrations.getFirst().close();
            assertDoesNotThrow(() -> runtime.subscribe(Kind.PLACE, event -> {}));
            registrations.forEach(Registration::close);
        }
    }

    @Test void eventValuesRequirePlayerKindAndBoundedNamespacedBlockIdentity() {
        assertThrows(NullPointerException.class, () -> new Occurrence(null, UUID.randomUUID(), "minecraft:stone", position));
        assertThrows(NullPointerException.class, () -> new Occurrence(Kind.BREAK, null, "minecraft:stone", position));
        for (String invalid : List.of("", "stone", "Minecraft:stone", "minecraft:stone ", "minecraft:" + "x".repeat(256))) {
            assertThrows(IllegalArgumentException.class, () -> new Occurrence(Kind.BREAK, UUID.randomUUID(), invalid, position));
        }
    }
}
