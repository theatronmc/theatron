package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ui.PromptInput;
import com.destroystokyo.paper.event.player.PlayerJumpEvent;
import io.papermc.paper.event.player.PrePlayerAttackEntityEvent;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** The shared Prompt controls: one mapping for the chat renderer and every client renderer. */
final class PromptInputRouterTest {
    private final Recording jump = new Recording();
    private final PromptInputRouter router = new PromptInputRouter(jump);
    private final Player player = player();
    private final List<String> inputs = new ArrayList<>();
    private final Set<UUID> bedrockIds = new HashSet<>();
    private final int[] tick = {0};
    private final PromptInputRouter clickRouter =
        new PromptInputRouter(jump, viewer -> !bedrockIds.contains(viewer.getUniqueId()), () -> tick[0]);
    private final Player bedrock = player();

    {
        bedrockIds.add(bedrock.getUniqueId());
    }

    @Test
    void aHolderGetsJumpAsConfirmAndHotbarStepsWrappedAcrossTheBar() {
        router.capture(player, controls("a", true));

        PlayerJumpEvent jumped = new PlayerJumpEvent(player, null, null);
        router.onJump(jumped);
        PlayerItemHeldEvent wrapped = new PlayerItemHeldEvent(player, 0, 8);
        router.onHotbar(wrapped);
        router.onHotbar(new PlayerItemHeldEvent(player, 3, 4));

        assertTrue(jumped.isCancelled());
        assertTrue(wrapped.isCancelled());
        assertEquals(List.of("a:confirm", "a:move-1", "a:move1"), inputs);
    }

    @Test
    void aStepNothingMovedIsNotCancelledAndNobodyHoldingMeansNoCapture() {
        router.capture(player, controls("a", false));
        PlayerItemHeldEvent step = new PlayerItemHeldEvent(player, 1, 2);
        router.onHotbar(step);
        assertFalse(step.isCancelled());

        Player other = player();
        PlayerJumpEvent free = new PlayerJumpEvent(other, null, null);
        router.onJump(free);
        assertFalse(free.isCancelled());
    }

    @Test
    void jumpIsSuppressedOnceWhileHeldEvenAcrossHoldersAndRestoredOnRelease() {
        Registration first = router.capture(player, controls("a", true));
        Registration second = router.capture(player, controls("b", true));
        first.close();
        assertEquals(1, jump.suppressed);
        assertEquals(0, jump.restored);

        router.onJump(new PlayerJumpEvent(player, null, null));
        assertEquals(List.of("b:confirm"), inputs);
        second.close();
        second.close();
        assertEquals(1, jump.restored);
    }

    @Test
    void aViewerWithoutJumpStrengthConfirmsWithAMainHandClickIntoTheAirAndJumpsFreely() {
        clickRouter.capture(bedrock, controls("a", true));
        assertEquals(0, jump.suppressed);

        PlayerJumpEvent jumped = new PlayerJumpEvent(bedrock, null, null);
        clickRouter.onJump(jumped);
        PlayerInteractEvent offHand = click(Action.LEFT_CLICK_AIR, EquipmentSlot.OFF_HAND);
        clickRouter.onLeftClickAir(offHand);
        PlayerInteractEvent block = click(Action.LEFT_CLICK_BLOCK, EquipmentSlot.HAND);
        clickRouter.onLeftClickAir(block);
        assertTrue(inputs.isEmpty(), "a jump, the off hand or a block click never confirms");
        assertFalse(jumped.isCancelled());

        PlayerInteractEvent air = click(Action.LEFT_CLICK_AIR, EquipmentSlot.HAND);
        clickRouter.onLeftClickAir(air);
        assertTrue(air.isCancelled());
        assertEquals(List.of("a:confirm"), inputs);
    }

    @Test
    void aHitIsCancelledBeforeItLandsAndOneTapCountsOncePerTick() {
        clickRouter.capture(bedrock, controls("a", true));

        PrePlayerAttackEntityEvent hit = new PrePlayerAttackEntityEvent(bedrock, null, true);
        clickRouter.onAttack(hit);
        clickRouter.onLeftClickAir(click(Action.LEFT_CLICK_AIR, EquipmentSlot.HAND));
        assertTrue(hit.isCancelled());
        assertEquals(List.of("a:confirm"), inputs);

        tick[0]++;
        clickRouter.onAttack(new PrePlayerAttackEntityEvent(bedrock, null, true));
        assertEquals(List.of("a:confirm", "a:confirm"), inputs);

        PrePlayerAttackEntityEvent free = new PrePlayerAttackEntityEvent(player, null, true);
        clickRouter.onAttack(free);
        assertFalse(free.isCancelled(), "nobody holds this viewer");
    }

    @Test
    void aJumpingViewerIgnoresClicksAndHitsAsBefore() {
        clickRouter.capture(player, controls("a", true));
        PlayerInteractEvent air = click(player, Action.LEFT_CLICK_AIR, EquipmentSlot.HAND);
        clickRouter.onLeftClickAir(air);
        PrePlayerAttackEntityEvent hit = new PrePlayerAttackEntityEvent(player, null, true);
        clickRouter.onAttack(hit);
        assertFalse(hit.isCancelled());
        assertTrue(inputs.isEmpty());
        assertEquals(1, jump.suppressed);
    }

    @Test
    void theJumpIsSuppressedOrRestoredOnceWhenTheViewerChangesClient() {
        Registration jumping = clickRouter.capture(player, controls("a", true));
        bedrockIds.add(player.getUniqueId());
        Registration clicking = clickRouter.capture(player, controls("b", true));
        assertEquals(1, jump.suppressed);
        assertEquals(1, jump.restored);
        jumping.close();
        assertEquals(1, jump.restored, "a stale registration does nothing");

        bedrockIds.remove(player.getUniqueId());
        clickRouter.capture(player, controls("c", true));
        assertEquals(2, jump.suppressed);
        clicking.close();
        assertEquals(1, jump.restored);
    }

    @Test
    void quittingRestoresTheJumpOnlyForAJumpingHolder() {
        clickRouter.capture(bedrock, controls("a", true));
        clickRouter.onQuit(new PlayerQuitEvent(bedrock, (net.kyori.adventure.text.Component) null,
            PlayerQuitEvent.QuitReason.DISCONNECTED));
        assertEquals(0, jump.restored);

        clickRouter.capture(player, controls("b", true));
        clickRouter.onQuit(new PlayerQuitEvent(player, (net.kyori.adventure.text.Component) null,
            PlayerQuitEvent.QuitReason.DISCONNECTED));
        assertEquals(1, jump.restored);
    }

    private PlayerInteractEvent click(Action action, EquipmentSlot hand) {
        return click(bedrock, action, hand);
    }

    private static PlayerInteractEvent click(Player who, Action action, EquipmentSlot hand) {
        return new PlayerInteractEvent(who, action, null, null, null, hand);
    }

    private PromptInput.Controls controls(String name, boolean moves) {
        return new PromptInput.Controls() {
            @Override public boolean move(int delta) { inputs.add(name + ":move" + delta); return moves; }
            @Override public void confirm() { inputs.add(name + ":confirm"); }
        };
    }

    private static Player player() {
        UUID id = UUID.randomUUID();
        return (Player) Proxy.newProxyInstance(Player.class.getClassLoader(), new Class<?>[] { Player.class },
            (proxy, method, args) -> switch (method.getName()) {
                case "getUniqueId" -> id;
                default -> null;
            });
    }

    private static final class Recording implements JumpConfirmationControl {
        private int suppressed;
        private int restored;

        @Override public void suppress(Player player) { suppressed++; }
        @Override public void restore(Player player) { restored++; }
    }
}
