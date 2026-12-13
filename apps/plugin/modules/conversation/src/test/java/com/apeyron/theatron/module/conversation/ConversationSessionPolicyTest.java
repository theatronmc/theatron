package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.conversation.ConversationAnchor;
import com.apeyron.theatron.api.ui.PromptAnswers;
import com.apeyron.theatron.api.ui.PromptHandle;
import com.apeyron.theatron.api.ui.PromptView;
import com.apeyron.theatron.api.ui.Ui;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.entity.EntityDamageEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.*;

/** The session policy and the Prompt answers, whatever renderer draws the line (ADR-0151). */
final class ConversationSessionPolicyTest {
    private final UUID worldId = UUID.randomUUID();
    private final World world = world(worldId);
    private final long[] now = {0};
    private final FakeUi ui = new FakeUi();
    private final ConversationRuntime runtime = new ConversationRuntime(Logger.getAnonymousLogger(), () -> null,
        () -> null, Runnable::run, () -> now[0]);
    private final List<Component> messages = new ArrayList<>();
    private final double[] playerX = {0};
    private final Player player = player(UUID.randomUUID());
    private final int[] completed = {0};
    private final int[] failed = {0};

    ConversationSessionPolicyTest() {
        runtime.bindUi(ui);
        runtime.replaceAll(List.of(new ConversationDefinition("chat", "chat", "Ada", "root", Map.of(
            "root", new ConversationDefinition.Node("root", "message", "Ciao"),
            "next", new ConversationDefinition.Node("next", "message", "Come stai?"),
            "yes", new ConversationDefinition.Node("yes", "reply", "Bene"),
            "no", new ConversationDefinition.Node("no", "reply", "Male")),
            Map.of("root", List.of("next"), "next", List.of("yes", "no")))));
    }

    private void open() {
        assertTrue(runtime.openAndThen(player, "chat", "Ada", anchor("npc_ada", 0), () -> completed[0]++, () -> failed[0]++));
    }

    @Test
    void walkingAwayEndsTheSessionWithTheWarningWhateverTheRenderer() {
        open();
        runtime.enforcePolicy(id -> player);
        assertEquals(0, ui.closes);

        playerX[0] = 7;
        runtime.enforcePolicy(id -> player);

        assertEquals(1, ui.closes);
        assertEquals(1, failed[0]);
        assertEquals("⚠ Conversation ended: you moved too far away.", plain(messages.getLast()));
        assertFalse(runtime.choose(player, ConversationRuntime.CONTINUE_TOKEN));
    }

    @Test
    void aLineLeftUnansweredForTwoMinutesTimesOutAndEachLineRestartsTheClock() {
        open();
        now[0] = ConversationRuntime.INACTIVITY_TIMEOUT_NANOS - 1;
        ui.answers.getLast().onContinue();
        now[0] += ConversationRuntime.INACTIVITY_TIMEOUT_NANOS - 1;
        runtime.enforcePolicy(id -> player);
        assertEquals(0, failed[0]);

        now[0] += 1;
        runtime.enforcePolicy(id -> player);

        assertEquals(1, failed[0]);
        assertEquals("⚠ Conversation ended due to inactivity.", plain(messages.getLast()));
    }

    @Test
    void everyInterruptionEndsTheSessionThroughTheListener() throws Exception {
        var policy = new ConversationSessionPolicy(runtime);
        open();
        policy.onTeleport(new PlayerTeleportEvent(player, new Location(world, 0, 0, 0), new Location(world, 1, 0, 0)));
        assertEquals(1, failed[0]);
        open();
        policy.onWorldChange(new PlayerChangedWorldEvent(player, world));
        assertEquals(2, failed[0]);
        open();
        runtime.interrupt(player);
        assertEquals(3, failed[0]);
        assertEquals(3, ui.closes);
        assertTrue(messages.isEmpty());

        EventHandler damage = ConversationSessionPolicy.class.getMethod("onDamage", EntityDamageEvent.class)
            .getAnnotation(EventHandler.class);
        assertEquals(EventPriority.MONITOR, damage.priority());
        assertFalse(damage.ignoreCancelled());
        assertNotNull(ConversationSessionPolicy.class.getMethod("onDeath", PlayerDeathEvent.class).getAnnotation(EventHandler.class));
        assertEquals(EventPriority.MONITOR, ConversationSessionPolicy.class.getMethod("onQuit", PlayerQuitEvent.class)
            .getAnnotation(EventHandler.class).priority());
    }

    @Test
    void answersMapToTheLinesTokensAndAStaleLineAnswersNothing() {
        open();
        PromptAnswers first = ui.answers.getLast();
        assertEquals("Continue", ui.views.getLast().continueLabel());
        first.onContinue();
        PromptView choices = ui.views.getLast();
        assertEquals(List.of("yes", "no"), choices.choices().stream().map(PromptView.Choice::id).toList());
        assertNull(choices.continueLabel());
        assertEquals("npc_ada", choices.anchor().id());
        assertEquals(64, choices.anchor().position().orElseThrow().y());
        assertTrue(choices.hints().revealGradually());

        first.onContinue();
        first.onClosed(PromptAnswers.Reason.REPLACED);
        assertEquals(2, ui.views.size());
        assertEquals(0, failed[0]);

        ui.answers.getLast().onChoose(1);
        assertEquals(1, completed[0]);
        assertEquals(1, ui.closes);
    }

    @Test
    void interactAdvancesOnlyALineAwaitingAContinue() {
        open();
        assertFalse(runtime.interact(player, "npc_other"));
        assertTrue(runtime.interact(player, "npc_ada"));
        assertEquals(2, ui.views.size());

        assertTrue(runtime.interact(player, "npc_ada"));
        assertEquals(2, ui.views.size());
        assertEquals(0, completed[0]);
    }

    @Test
    void aRendererThatHandlesTheInteractionIsNotAdvancedTwice() {
        ui.interacts = true;
        open();

        assertTrue(runtime.interact(player, "npc_ada"));

        assertEquals(1, ui.views.size());
        assertEquals(1, ui.interactions);
    }

    @Test
    void anUnavailableRendererReAsksTheSameLineAndADismissalEndsTheSessionQuietly() {
        open();
        ui.answers.getLast().onClosed(PromptAnswers.Reason.RENDERER_UNAVAILABLE);
        assertEquals(2, ui.views.size());
        assertEquals(ui.views.getFirst(), ui.views.getLast());
        assertEquals(0, failed[0]);

        ui.answers.getLast().onClosed(PromptAnswers.Reason.DISMISSED);

        assertEquals(1, failed[0]);
        assertTrue(messages.isEmpty());
        assertFalse(runtime.interact(player, "npc_ada"));
    }

    @Test
    void despawnEndsAnchoredSessionsAndLosingTheUiEndsThemAll() {
        open();
        runtime.clearByAnchor("npc_ada");
        assertEquals(1, failed[0]);
        assertEquals(1, ui.closes);

        open();
        runtime.unbindUi(ui);
        assertEquals(2, failed[0]);
        assertEquals(2, ui.closes);
        assertFalse(runtime.open(player, "chat", "Ada", anchor("npc_ada", 0)));
        assertEquals("✖ The Conversation module is unavailable.", plain(messages.getLast()));
    }

    private static String plain(Component component) {
        return PlainTextComponentSerializer.plainText().serialize(component);
    }

    private ConversationAnchor anchor(String id, double x) {
        return new ConversationAnchor() {
            @Override public String id() { return id; }
            @Override public Optional<Position> position() { return Optional.of(new Position(worldId, x, 64, 0)); }
        };
    }

    private Player player(UUID id) {
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUniqueId" -> id;
                case "getName" -> "Steve";
                case "isOnline" -> true;
                case "getLocation" -> new Location(world, playerX[0], 64, 0);
                case "getWorld" -> world;
                case "sendMessage" -> {
                    if (args != null && args.length > 0 && args[0] instanceof Component component) messages.add(component);
                    yield null;
                }
                default -> null;
            });
    }

    private static World world(UUID id) {
        return (World) Proxy.newProxyInstance(World.class.getClassLoader(), new Class<?>[] { World.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUID" -> id;
                default -> null;
            });
    }

    private static final class FakeUi implements Ui {
        private final List<PromptView> views = new ArrayList<>();
        private final List<PromptAnswers> answers = new ArrayList<>();
        private boolean interacts;
        private int interactions;
        private int closes;

        @Override public PromptHandle prompt(Player viewer, PromptView view, PromptAnswers answers) {
            views.add(view);
            this.answers.add(answers);
            return new PromptHandle() {
                @Override public void update(PromptView next) {}
                @Override public void close() { closes++; }
                @Override public boolean interact() {
                    if (interacts) interactions++;
                    return interacts;
                }
            };
        }
    }
}
