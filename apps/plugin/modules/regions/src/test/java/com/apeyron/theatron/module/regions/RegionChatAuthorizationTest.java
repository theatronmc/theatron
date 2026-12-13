package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import io.papermc.paper.chat.ChatRenderer;
import io.papermc.paper.event.player.ChatEvent;
import net.kyori.adventure.audience.Audience;
import net.kyori.adventure.text.Component;
import org.bukkit.Location;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.HashSet;
import java.util.Set;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

final class RegionChatAuthorizationTest {
    @BeforeEach void startServer() { MockBukkit.mock(); }
    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void cancelsSendingAndStopsBeforeEvaluatingViewers() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var sender = MockBukkit.getMock().addPlayer("Guest");
        var recipient = MockBukkit.getMock().addPlayer("Moderator");
        sender.teleport(new Location(world, 2, 64, 2));
        recipient.teleport(new Location(world, 20, 64, 20));
        ChatEvent event = event(sender, recipient);
        RegionListener listener = new RegionListener(null, (actor, action, target, scope) -> {
            if (action != RegionPolicy.StateRule.SEND_CHAT) {
                throw new AssertionError("receive must not be evaluated after send denial");
            }
            return RegionAuthorization.Result.deny(
                RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "quiet-zone");
        }, Logger.getLogger("test"));

        listener.onChat(event);

        assertTrue(event.isCancelled());
    }

    @Test
    void removesOnlyRecipientsDeniedAtTheirOwnLocation() {
        var world = MockBukkit.getMock().addSimpleWorld("world");
        var sender = MockBukkit.getMock().addPlayer("Speaker");
        var allowed = MockBukkit.getMock().addPlayer("Moderator");
        var denied = MockBukkit.getMock().addPlayer("Guest");
        sender.teleport(new Location(world, 2, 64, 2));
        allowed.teleport(new Location(world, 10, 64, 10));
        denied.teleport(new Location(world, 30, 64, 30));
        ChatEvent event = event(sender, allowed, denied);
        RegionListener listener = new RegionListener(null, (actor, action, target, scope) -> {
            if (action == RegionPolicy.StateRule.SEND_CHAT) {
                return RegionAuthorization.Result.allow(
                    RegionAuthorization.Reason.UNRESTRICTED, null);
            }
            return target.x() == 30
                ? RegionAuthorization.Result.deny(
                    RegionAuthorization.Reason.ROLE_NOT_ALLOWED, "quiet-zone")
                : RegionAuthorization.Result.allow(
                    RegionAuthorization.Reason.ROLE_ALLOWED, "staff-zone");
        }, Logger.getLogger("test"));

        listener.onChat(event);

        assertFalse(event.isCancelled());
        assertTrue(event.viewers().contains(allowed));
        assertFalse(event.viewers().contains(denied));
    }

    private static ChatEvent event(
        org.bukkit.entity.Player sender,
        org.bukkit.entity.Player... viewers
    ) {
        Set<Audience> audiences = new HashSet<>(Set.of(viewers));
        return new ChatEvent(sender, audiences, ChatRenderer.defaultRenderer(),
            Component.text("ciao"), Component.text("ciao"), null);
    }
}
