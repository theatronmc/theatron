package com.apeyron.theatron.module.content;

import java.util.UUID;
import org.bukkit.Location;
import org.bukkit.entity.Entity;
import org.mockbukkit.mockbukkit.ServerMock;
import org.mockbukkit.mockbukkit.entity.PlayerMock;
import org.mockbukkit.mockbukkit.entity.ZombieMock;

/**
 * Paper raises the attributed damage event inside {@code damage(amount, source)} and applies it only
 * when the event survives; MockBukkit's own call subtracts health and raises nothing. World's
 * confirmed damage needs the Paper behaviour, so graph tests damage these entities instead.
 */
final class PaperDamage {
    private PaperDamage() {}

    static Zombie zombie(ServerMock server, Location location) {
        var zombie = new Zombie(server);
        zombie.setLocation(location);
        server.registerEntity(zombie);
        return zombie;
    }

    static final class Zombie extends ZombieMock {
        private boolean simulating;
        Zombie(ServerMock server) { super(server, UUID.randomUUID()); }
        @Override public void damage(double amount, Entity source) {
            if (simulating) { super.damage(amount, source); return; }
            simulating = true;
            try { simulateDamage(amount, source); } finally { simulating = false; }
        }
    }

    static class Player extends PlayerMock {
        private boolean simulating;
        Player(ServerMock server, String name) { super(server, name); }
        @Override public void damage(double amount, Entity source) {
            if (simulating) { super.damage(amount, source); return; }
            simulating = true;
            try { simulateDamage(amount, source); } finally { simulating = false; }
        }
    }
}
