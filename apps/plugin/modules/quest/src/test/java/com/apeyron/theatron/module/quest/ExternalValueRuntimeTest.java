package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.story.ExternalValueResolver;
import com.apeyron.theatron.api.story.StoryState;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

final class ExternalValueRuntimeTest {
    @TempDir Path temporaryDirectory;

    @Test
    void parsesBooleanAndNumericInputsAndUsesDeclaredPlayerContext() {
        UUID player = UUID.randomUUID();
        AtomicReference<UUID> context = new AtomicReference<>();
        AtomicReference<String> raw = new AtomicReference<>("TRUE");
        ExternalValueRuntime runtime = new ExternalValueRuntime(() -> true, Logger.getAnonymousLogger(), (id, token) -> {
            context.set(id);
            return raw.get();
        });
        runtime.activate(Map.of(
            "story:flag", new ExternalValueRuntime.Definition("story:flag", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%apeyronhalloween_active%"),
            "story:runners", new ExternalValueRuntime.Definition("story:runners", StoryValues.ValueType.INTEGER, StoryValues.Scope.SERVER, "%apeyronhalloween_active_runners%"),
            "story:ratio", new ExternalValueRuntime.Definition("story:ratio", StoryValues.ValueType.DECIMAL, StoryValues.Scope.PLAYER, "%ratio%")
        ));
        assertEquals(new StoryValues.BooleanValue(true), runtime.resolve(player, "story:flag").value());
        assertEquals(player, context.get());
        raw.set("false");
        assertEquals(new StoryValues.BooleanValue(false), runtime.resolve(player, "story:flag").value());
        for (String invalid : new String[]{"1", "0", "yes", "no", "", "%apeyronhalloween_active%"}) {
            raw.set(invalid);
            assertFalse(runtime.resolve(player, "story:flag").available());
        }
        raw.set("12");
        assertEquals(new StoryValues.IntegerValue(12), runtime.resolve(player, "story:runners").value());
        assertNull(context.get());
        raw.set("12.5");
        assertEquals(ExternalValueResolver.Failure.INVALID_VALUE, runtime.resolve(player, "story:runners").failure());
        assertEquals(new StoryValues.DecimalValue("12.5"), runtime.resolve(player, "story:ratio").value());
        assertEquals(player, context.get());
        raw.set("12,5");
        assertEquals(ExternalValueResolver.Failure.INVALID_VALUE, runtime.resolve(player, "story:ratio").failure());
    }

    @Test
    void rejectsOversizedProviderNumbersBeforeExpansionOrLossOfPrecision() {
        AtomicReference<String> raw = new AtomicReference<>("1e1000000000");
        ExternalValueRuntime runtime = runtime(() -> true, raw, 0);
        runtime.activate(Map.of(
            "story:decimal", new ExternalValueRuntime.Definition("story:decimal", StoryValues.ValueType.DECIMAL, StoryValues.Scope.PLAYER, "%decimal%"),
            "story:integer", new ExternalValueRuntime.Definition("story:integer", StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER, "%integer%")));
        for (String value : new String[]{"1e1000000000", "1000000000000000000", "0.000000001", "1".repeat(4096)}) {
            raw.set(value);
            assertEquals(ExternalValueResolver.Failure.INVALID_VALUE, runtime.resolve(UUID.randomUUID(), "story:decimal").failure());
        }
        for (var valid : Map.of("1.25e2", "125", "1e-8", "0.00000001", "0e999999999", "0").entrySet()) {
            raw.set(valid.getKey());
            assertEquals(new StoryValues.DecimalValue(valid.getValue()), runtime.resolve(UUID.randomUUID(), "story:decimal").value());
        }
        raw.set("9007199254740992");
        assertEquals(ExternalValueResolver.Failure.INVALID_VALUE, runtime.resolve(UUID.randomUUID(), "story:integer").failure());
    }

    @Test
    void substitutesTypedDefaultsWhenPapiIsUnavailableOrInvalid() throws Exception {
        AtomicReference<String> raw = new AtomicReference<>("invalid");
        ExternalValueRuntime runtime = new ExternalValueRuntime(() -> false, Logger.getAnonymousLogger(), (id, token) -> raw.get());
        runtime.activate(Map.of(
            "story:flag", new ExternalValueRuntime.Definition("story:flag", StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER, "%flag%"),
            "story:count", new ExternalValueRuntime.Definition("story:count", StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER, "%count%"),
            "story:ratio", new ExternalValueRuntime.Definition("story:ratio", StoryValues.ValueType.DECIMAL, StoryValues.Scope.PLAYER, "%ratio%")
        ));
        StoryStateRuntime story = new StoryStateRuntime(temporaryDirectory.resolve("defaults.sqlite"), Runnable::run, () -> false);
        story.externalValues(runtime);
        UUID player = UUID.randomUUID();
        assertEquals(new StoryValues.BooleanValue(false), story.externalValue(player, "story:flag"));
        assertEquals(new StoryValues.IntegerValue(0), story.externalValue(player, "story:count"));
        assertEquals(new StoryValues.DecimalValue("0"), story.externalValue(player, "story:ratio"));
        story.close();
    }
    @Test
    void distinguishesProviderBindingTokenAndTypedValueFailures() {
        UUID player = UUID.randomUUID();
        AtomicReference<String> raw = new AtomicReference<>("125.50");
        ExternalValueRuntime runtime = runtime(() -> true, raw, 0);
        runtime.activate(Map.of("economy:balance", new ExternalValueRuntime.Definition(
            "economy:balance", StoryValues.ValueType.DECIMAL, StoryValues.Scope.PLAYER, "%vault_eco_balance%")));

        assertEquals(new StoryValues.DecimalValue("125.5"), runtime.resolve(player, "economy:balance").value());
        raw.set("%vault_eco_balance%");
        assertEquals(ExternalValueResolver.Failure.UNRESOLVED_TOKEN, runtime.resolve(UUID.randomUUID(), "economy:balance").failure());
        raw.set("not-a-number");
        assertEquals(ExternalValueResolver.Failure.INVALID_VALUE, runtime.resolve(UUID.randomUUID(), "economy:balance").failure());

        ExternalValueRuntime absent = runtime(() -> false, raw, 0);
        absent.activate(runtime.definitions());
        assertEquals(ExternalValueResolver.Failure.UNAVAILABLE_PROVIDER, absent.resolve(player, "economy:balance").failure());
        ExternalValueRuntime disabled = new ExternalValueRuntime(() -> true, Logger.getAnonymousLogger(), (id, token) -> raw.get());
        assertEquals(ExternalValueResolver.Failure.DISABLED_BINDING, disabled.resolve(player, "economy:balance").failure());
    }

    @Test
    void opensCircuitAfterThreeSlowSynchronousReads() {
        AtomicReference<String> raw = new AtomicReference<>("1");
        ExternalValueRuntime runtime = runtime(() -> true, raw, 6);
        runtime.activate(Map.of("economy:balance", new ExternalValueRuntime.Definition(
            "economy:balance", StoryValues.ValueType.INTEGER, StoryValues.Scope.PLAYER, "%vault_eco_balance%")));
        for (int index = 0; index < 3; index++) assertTrue(runtime.resolve(UUID.randomUUID(), "economy:balance").available());
        assertEquals(ExternalValueResolver.Failure.CIRCUIT_OPEN,
            runtime.resolve(UUID.randomUUID(), "economy:balance").failure());
    }

    private static ExternalValueRuntime runtime(java.util.function.BooleanSupplier available,
                                                AtomicReference<String> raw, long delayMs) {
        return new ExternalValueRuntime(available, Logger.getAnonymousLogger(),
            (id, token) -> { if (delayMs > 0) try { Thread.sleep(delayMs); } catch (InterruptedException error) { Thread.currentThread().interrupt(); } return raw.get(); });
    }
}
