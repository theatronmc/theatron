package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import com.apeyron.theatron.api.paper.PlayerRenderCapture;
import com.destroystokyo.paper.ClientOption;
import java.util.EnumSet;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;

/**
 * Captures an online player as a Gesture Target (ADR-0112), through the same capture the NPC
 * render targets use. Main thread only; tests replace it. A player keeps generation 1: death and
 * quit leave nothing to capture, which ends the session, and a teleport or world change re-anchors it.
 */
@FunctionalInterface
interface PlayerTargets {
    Optional<RenderTarget> capture(UUID playerId);

    static PlayerTargets bukkit() {
        return playerId -> {
            Player player = Bukkit.getPlayer(playerId);
            if (player == null || !player.isOnline() || !player.isValid()) return Optional.empty();
            var location = player.getLocation();
            var world = location.getWorld();
            if (world == null) return Optional.empty();
            return Optional.of(new RenderTarget(new RenderTarget.Player(playerId), player.getEntityId(), playerId,
                new RenderTarget.WorldIdentity(world.getUID(), world.getKey().toString()),
                new RenderTarget.Transform(location.getX(), location.getY(), location.getZ(), location.getYaw(), location.getPitch()),
                // A player's body faces where they look, as BetterModel's player mode does: the
                // server's body yaw trails the look by up to 50° and turned the avatar sideways.
                new RenderTarget.BodyOrientation(location.getYaw(), location.getYaw(), location.getPitch()),
                PlayerRenderCapture.metadata(player, skinLayers(player)), PlayerRenderCapture.equipment(player),
                1, PlayerRenderCapture.skin(player)));
        };
    }

    private static Set<RenderTarget.SkinLayer> skinLayers(Player player) {
        var parts = player.getClientOption(ClientOption.SKIN_PARTS);
        EnumSet<RenderTarget.SkinLayer> visible = EnumSet.noneOf(RenderTarget.SkinLayer.class);
        if (parts.hasCapeEnabled()) visible.add(RenderTarget.SkinLayer.CAPE);
        if (parts.hasHatsEnabled()) visible.add(RenderTarget.SkinLayer.HAT);
        if (parts.hasJacketEnabled()) visible.add(RenderTarget.SkinLayer.JACKET);
        if (parts.hasLeftPantsEnabled()) visible.add(RenderTarget.SkinLayer.LEFT_PANTS);
        if (parts.hasLeftSleeveEnabled()) visible.add(RenderTarget.SkinLayer.LEFT_SLEEVE);
        if (parts.hasRightPantsEnabled()) visible.add(RenderTarget.SkinLayer.RIGHT_PANTS);
        if (parts.hasRightSleeveEnabled()) visible.add(RenderTarget.SkinLayer.RIGHT_SLEEVE);
        return visible;
    }
}
