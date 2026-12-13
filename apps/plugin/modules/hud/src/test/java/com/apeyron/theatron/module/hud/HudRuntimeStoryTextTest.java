package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.story.StoryText;
import com.apeyron.theatron.api.story.StoryValues;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

final class HudRuntimeStoryTextTest {
    private ServerMock server;
    private final Map<UUID, Long> coins = new HashMap<>();
    private final String[] pot = {"12.5"};
    private final StoryValues story = new StoryValues() {
        @Override public Optional<ValueSnapshot> valueFor(UUID player, String key) {
            return switch (key) {
                case "story:coins" -> Optional.ofNullable(coins.get(player)).map(value -> new ValueSnapshot(new IntegerValue(value), 0));
                case "story:pot" -> Optional.of(new ValueSnapshot(new DecimalValue(pot[0]), 0));
                case "story:rank" -> Optional.of(new ValueSnapshot(new EnumValue("<red>boss"), 0));
                default -> Optional.empty();
            };
        }
        @Override public Value externalValue(UUID player, String key) { throw new IllegalStateException("offline"); }
    };

    @BeforeEach void start() { server = MockBukkit.mock(); }
    @AfterEach void stop() { MockBukkit.unmock(); }

    @Test
    void rendersEachViewersOwnPlayerValueTheSharedServerValueAndEscapesValues() {
        PlayerMock ada = server.addPlayer("Ada"), bea = server.addPlayer("Bea");
        coins.put(ada.getUniqueId(), 3L); coins.put(bea.getUniqueId(), 7L);
        try (var runtime = new HudRuntime(new IdleMainThread(), 10, () -> plan(HudPlan.Display.ACTIONBAR), ignored -> true, () -> story)) {
            runtime.refreshAll();
            assertEquals("Ada 3 12.5 <red>boss 0", plain(ada.nextActionBar()));
            assertEquals("Bea 7 12.5 <red>boss 0", plain(bea.nextActionBar()));
        }
    }

    @Test
    void parsesAndSendsOnlyWhenTheSubstitutedTextChanged() {
        PlayerMock ada = server.addPlayer("Ada");
        coins.put(ada.getUniqueId(), 3L);
        HudPlan plan = plan(HudPlan.Display.ACTIONBAR);
        try (var runtime = new HudRuntime(new IdleMainThread(), 10, () -> plan, ignored -> true, () -> story)) {
            runtime.refreshAll();
            assertEquals("Ada 3 12.5 <red>boss 0", plain(ada.nextActionBar()));
            runtime.refreshAll();
            runtime.refreshAll();
            assertEquals(1, runtime.parses, "unchanged text must not be parsed again");
            assertNull(ada.nextActionBar(), "unchanged text must not be sent again");

            pot[0] = "13";
            runtime.refreshAll();
            assertEquals(2, runtime.parses);
            assertEquals("Ada 3 13 <red>boss 0", plain(ada.nextActionBar()));

            // An unchanged action bar is re-sent before it fades on the client, still without a parse.
            for (long tick = 10; tick < HudRuntime.ACTIONBAR_KEEPALIVE_TICKS; tick += 10) {
                runtime.refreshAll();
                assertNull(ada.nextActionBar());
            }
            runtime.refreshAll();
            assertEquals("Ada 3 13 <red>boss 0", plain(ada.nextActionBar()));
            assertEquals(2, runtime.parses);
        }
    }

    @Test
    void bossBarTitleIsReparsedOnlyWhenAValueChanges() {
        PlayerMock ada = server.addPlayer("Ada");
        coins.put(ada.getUniqueId(), 3L);
        HudPlan plan = plan(HudPlan.Display.BOSSBAR);
        try (var runtime = new HudRuntime(new IdleMainThread(), 10, () -> plan, ignored -> true, () -> story)) {
            runtime.refreshAll();
            var bar = ada.activeBossBars().iterator().next();
            Component first = bar.name();
            runtime.refreshAll();
            runtime.refreshPlayer(ada.getUniqueId());
            assertEquals(1, runtime.parses);
            assertEquals(first, bar.name());

            coins.put(ada.getUniqueId(), 4L);
            runtime.refreshAll();
            assertEquals(2, runtime.parses);
            assertEquals("Ada 4 12.5 <red>boss 0", plain(bar.name()));
        }
    }

    @Test
    void readsAnExternalValueOnItsCadenceNotOnEveryHudTick() {
        PlayerMock ada = server.addPlayer("Ada");
        coins.put(ada.getUniqueId(), 3L);
        HudPlan plan = plan(HudPlan.Display.ACTIONBAR);
        try (var runtime = new HudRuntime(new IdleMainThread(), 2, () -> plan, ignored -> true, () -> story)) {
            for (int tick = 0; tick < 50; tick++) runtime.refreshAll(); // 100 server ticks
            // One read per 20 ticks instead of one per HUD tick (50).
            assertEquals(100 / HudRuntime.EXTERNAL_REFRESH_TICKS, runtime.externalLookups);
        }
    }

    @Test
    void capsExternalReadsPerHudTickAcrossViewers() {
        for (int index = 0; index < HudRuntime.EXTERNAL_READS_PER_REFRESH + 4; index++) server.addPlayer("P" + index);
        HudPlan plan = plan(HudPlan.Display.ACTIONBAR);
        try (var runtime = new HudRuntime(new IdleMainThread(), 2, () -> plan, ignored -> true, () -> story)) {
            runtime.refreshAll();
            assertEquals(HudRuntime.EXTERNAL_READS_PER_REFRESH, runtime.externalLookups);
            runtime.refreshAll();
            assertEquals(HudRuntime.EXTERNAL_READS_PER_REFRESH + 4, runtime.externalLookups, "the rest read on the next HUD tick");
        }
    }

    private static HudPlan plan(HudPlan.Display display) {
        var text = new StoryText(List.of(new StoryText.ContextRef("player"), new StoryText.Literal(" "),
            new StoryText.VariableRef("story:coins"), new StoryText.Literal(" "), new StoryText.VariableRef("story:pot"),
            new StoryText.Literal(" "), new StoryText.VariableRef("story:rank"), new StoryText.Literal(" "),
            new StoryText.ExternalRef("papi:missing"), new StoryText.VariableRef("story:unknown")));
        var layout = new HudPlan.Layout("layout", display, "unused", List.of(), text);
        var definition = new HudPlan.Definition("hud", "presentation", "font", Map.of(), Map.of(layout.key(), layout));
        return new HudPlan("1".repeat(64), Map.of("hud", definition));
    }

    private static String plain(Component component) {
        return component == null ? null : PlainTextComponentSerializer.plainText().serialize(component);
    }

    private static final class IdleMainThread implements MainThread {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { return () -> {}; }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
    }
}
