package com.apeyron.theatron.plugin.module;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.Capability;
import com.apeyron.theatron.api.CapabilityRegistry;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

final class CapabilityRegistryLifecycleTest {
    private static final Capability<Runnable> CAPABILITY =
        new Capability<>("test:lifecycle", Runnable.class);

    @Test
    void consumerLoadedFirstObservesAvailabilityAndRevocation() {
        CapabilityRegistry registry = new CapabilityRegistryImpl();
        List<String> transitions = new ArrayList<>();

        var subscription = registry.watch(
            CAPABILITY,
            ignored -> transitions.add("available"),
            () -> transitions.add("unavailable"));

        var provider = registry.provide(CAPABILITY, () -> {});
        provider.close();
        provider.close();

        assertEquals(List.of("available", "unavailable"), transitions);
        assertTrue(registry.find(CAPABILITY).isEmpty());
        subscription.close();
    }

    @Test
    void providerLoadedFirstIsDeliveredImmediatelyAndCanBeReplaced() {
        CapabilityRegistry registry = new CapabilityRegistryImpl();
        var first = registry.provide(CAPABILITY, () -> {});
        List<String> transitions = new ArrayList<>();

        var subscription = registry.watch(
            CAPABILITY,
            ignored -> transitions.add("available"),
            () -> transitions.add("unavailable"));

        first.close();
        registry.provide(CAPABILITY, () -> {});

        assertEquals(List.of("available", "unavailable", "available"), transitions);
        subscription.close();
    }

    @Test
    void closedSubscriptionReceivesNoLaterTransitions() {
        CapabilityRegistry registry = new CapabilityRegistryImpl();
        List<String> transitions = new ArrayList<>();
        var subscription = registry.watch(
            CAPABILITY,
            ignored -> transitions.add("available"),
            () -> transitions.add("unavailable"));

        subscription.close();
        var provider = registry.provide(CAPABILITY, () -> {});
        provider.close();

        assertTrue(transitions.isEmpty());
    }

    @Test
    void globalShutdownRevokesProvidersWithoutRunningConsumerCallbacks() {
        CapabilityRegistryImpl registry = new CapabilityRegistryImpl();
        List<String> transitions = new ArrayList<>();
        var subscription = registry.watch(
            CAPABILITY,
            ignored -> transitions.add("available"),
            () -> transitions.add("unavailable"));
        var provider = registry.provide(CAPABILITY, () -> {});

        registry.beginShutdown();
        provider.close();

        assertEquals(List.of("available"), transitions);
        assertTrue(registry.find(CAPABILITY).isEmpty());
        subscription.close();
    }
}
