package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.ui.PromptInput;
import com.destroystokyo.paper.event.player.PlayerJumpEvent;
import io.papermc.paper.event.player.PrePlayerAttackEntityEvent;
import org.bukkit.Bukkit;
import org.bukkit.NamespacedKey;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeModifier;
import org.bukkit.entity.Player;
import org.bukkit.event.Cancellable;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.Action;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.inventory.EquipmentSlot;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.IntSupplier;
import java.util.function.Predicate;

/**
 * The Prompt controls every renderer shares (Sprint 197.4). A hotbar step moves the selection and is
 * cancelled when it did. The confirm gesture follows the viewer's client, read once per capture:
 * <ul>
 *   <li>a client that honours jump strength ({@code JUMP_STRENGTH}, every Java client) confirms with a
 *   jump, cancelled at HIGHEST, with jump strength nearly removed while the controls are held — the
 *   chat dialogue's controls, unchanged;</li>
 *   <li>any other client (Bedrock) would really jump, so it confirms with a left click or a tap: a
 *   main-hand click into the air, or a hit on any entity. The hit is cancelled before it lands, so the
 *   speaker takes no hit and fires nothing. A block click never confirms (digging swings every tick),
 *   and one such confirm counts once per tick (one tap can arrive as a click and a hit).</li>
 * </ul>
 * Main thread.
 */
final class PromptInputRouter implements PromptInput, Listener {
    private final JumpConfirmationControl jumpControl;
    private final Predicate<Player> honoursJumpStrength;
    private final IntSupplier currentTick;
    private final Map<UUID, Holder> captured = new ConcurrentHashMap<>();

    /** One capture. Compared by identity: a stale registration never removes its successor. */
    private static final class Holder {
        private final Controls controls;
        private final boolean jumps;
        private int clickedAt = -1;

        private Holder(Controls controls, boolean jumps) {
            this.controls = controls;
            this.jumps = jumps;
        }
    }

    PromptInputRouter(Predicate<Player> honoursJumpStrength) {
        this(new BukkitJumpConfirmationControl(), honoursJumpStrength, Bukkit::getCurrentTick);
    }

    /** Every viewer honours jump strength: the chat dialogue's controls. */
    PromptInputRouter(JumpConfirmationControl jumpControl) {
        this(jumpControl, viewer -> true, () -> 0);
    }

    PromptInputRouter(JumpConfirmationControl jumpControl, Predicate<Player> honoursJumpStrength, IntSupplier currentTick) {
        this.jumpControl = jumpControl;
        this.honoursJumpStrength = honoursJumpStrength;
        this.currentTick = currentTick;
    }

    @Override
    public Registration capture(Player viewer, Controls controls) {
        Holder holder = new Holder(controls, honoursJumpStrength.test(viewer));
        Holder previous = captured.put(viewer.getUniqueId(), holder);
        boolean suppressed = previous != null && previous.jumps;
        if (holder.jumps && !suppressed) jumpControl.suppress(viewer);
        if (!holder.jumps && suppressed) jumpControl.restore(viewer);
        return () -> {
            if (captured.remove(viewer.getUniqueId(), holder) && holder.jumps) jumpControl.restore(viewer);
        };
    }

    /**
     * Whether the viewer confirms with a jump, as its current capture reads it, so a hint names the
     * gesture that really confirms; a viewer without a capture is read as a capture would read it.
     */
    boolean confirmsByJump(Player viewer) {
        Holder holder = captured.get(viewer.getUniqueId());
        return holder != null ? holder.jumps : honoursJumpStrength.test(viewer);
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onJump(PlayerJumpEvent event) {
        Holder holder = captured.get(event.getPlayer().getUniqueId());
        if (holder == null || !holder.jumps) return;
        event.setCancelled(true);
        holder.controls.confirm();
    }

    /** Paper fires an empty hand's air click already cancelled, so cancelled events count too. */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onLeftClickAir(PlayerInteractEvent event) {
        if (event.getAction() != Action.LEFT_CLICK_AIR || event.getHand() != EquipmentSlot.HAND) return;
        clicked(event.getPlayer(), event);
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onAttack(PrePlayerAttackEntityEvent event) {
        clicked(event.getPlayer(), event);
    }

    private void clicked(Player player, Cancellable event) {
        Holder holder = captured.get(player.getUniqueId());
        if (holder == null || holder.jumps) return;
        event.setCancelled(true);
        int tick = currentTick.getAsInt();
        if (holder.clickedAt == tick) return;
        holder.clickedAt = tick;
        holder.controls.confirm();
    }

    @EventHandler
    public void onHotbar(PlayerItemHeldEvent event) {
        int delta = event.getNewSlot() - event.getPreviousSlot();
        if (delta > 4) delta -= 9;
        if (delta < -4) delta += 9;
        Holder holder = captured.get(event.getPlayer().getUniqueId());
        if (holder == null || !holder.controls.move(Integer.signum(delta))) return;
        event.setCancelled(true);
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        Holder gone = captured.remove(event.getPlayer().getUniqueId());
        if (gone != null && gone.jumps) jumpControl.restore(event.getPlayer());
    }
}

interface JumpConfirmationControl {
    void suppress(Player player);
    void restore(Player player);
}

final class BukkitJumpConfirmationControl implements JumpConfirmationControl {
    private static final NamespacedKey KEY = new NamespacedKey("theatron", "jump_confirmation");

    @Override
    public void suppress(Player player) {
        var jump = player.getAttribute(Attribute.JUMP_STRENGTH);
        if (jump == null) return;
        jump.removeModifier(KEY);
        jump.addModifier(modifier());
    }

    @Override
    public void restore(Player player) {
        var jump = player.getAttribute(Attribute.JUMP_STRENGTH);
        if (jump != null) jump.removeModifier(KEY);
    }

    static AttributeModifier modifier() {
        return new AttributeModifier(KEY, -0.999, AttributeModifier.Operation.MULTIPLY_SCALAR_1);
    }
}
