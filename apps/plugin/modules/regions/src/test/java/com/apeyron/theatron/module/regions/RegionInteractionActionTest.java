package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import org.bukkit.Material;
import org.bukkit.event.block.Action;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class RegionInteractionActionTest {
    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void genericItemUseInEmptyAirIsNotMechanismUse() {
        assertEquals(java.util.List.of(),
            RegionListener.interactionActions(Action.RIGHT_CLICK_AIR, null, false));
        assertEquals(java.util.List.of(),
            RegionListener.interactionActions(Action.LEFT_CLICK_BLOCK, Material.LEVER, false));
    }

    @Test
    void placingABlockIsNotMechanismUse() {
        assertEquals(java.util.List.of(),
            RegionListener.interactionActions(Action.RIGHT_CLICK_BLOCK, Material.OAK_PLANKS, false));
        assertEquals(java.util.List.of(),
            RegionListener.interactionActions(Action.RIGHT_CLICK_BLOCK, Material.OAK_DOOR, true));
        assertEquals(java.util.List.of(RegionPolicy.StateRule.USE),
            RegionListener.interactionActions(Action.RIGHT_CLICK_BLOCK, Material.OAK_DOOR, false));
    }

    @Test
    void respawnAnchorsComposeMechanismUseWithTheirSpecializedRule() {
        assertEquals(java.util.List.of(RegionPolicy.StateRule.USE),
            RegionListener.interactionActions(Action.RIGHT_CLICK_BLOCK, Material.LEVER, false));
        assertEquals(java.util.List.of(
                RegionPolicy.StateRule.USE, RegionPolicy.StateRule.RESPAWN_ANCHORS),
            RegionListener.interactionActions(Action.RIGHT_CLICK_BLOCK, Material.RESPAWN_ANCHOR, false));
    }

    @Test
    void providerOutageDiagnosticsAreBoundedPerRegionAndAction() {
        RegionListener listener = new RegionListener(null,
            (actor, action, target, scope) -> RegionAuthorization.Result.allow(
                RegionAuthorization.Reason.UNRESTRICTED, null),
            java.util.logging.Logger.getLogger("test"));

        assertEquals(true, listener.shouldLogProviderWarning("backstage", RegionPolicy.StateRule.USE, 1_000));
        assertEquals(false, listener.shouldLogProviderWarning("backstage", RegionPolicy.StateRule.USE, 1_001));
        assertEquals(true, listener.shouldLogProviderWarning("backstage", RegionPolicy.StateRule.BUILD, 1_001));
        assertEquals(true, listener.shouldLogProviderWarning("backstage", RegionPolicy.StateRule.USE, 31_000));
    }

    @Test
    void inheritedCitizensStyleNpcRightClickRemainsAllowed() {
        var world = MockBukkit.getMock().addSimpleWorld("npc-world");
        var player = MockBukkit.getMock().addPlayer("Citizen");
        var npc = world.spawn(new org.bukkit.Location(world, 4, 64, 4), org.bukkit.entity.Villager.class);
        RegionAuthorization authorization = new RegionAuthorizationService(
            (target, action) -> java.util.List.of(),
            () -> ignored -> com.apeyron.theatron.api.permission.PermissionRoleResolver.Result.available(
                java.util.Set.of()),
            (actor, action, target, scope) -> true);
        RegionListener listener = new RegionListener(null, authorization,
            java.util.logging.Logger.getLogger("test"));
        var event = new org.bukkit.event.player.PlayerInteractEntityEvent(player, npc);

        listener.onEntityInteract(event);

        assertEquals(false, event.isCancelled());
    }
}
