package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.player.PlayerEffectsContract;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.PlayerInventory;
import org.junit.jupiter.api.*;
import org.mockbukkit.mockbukkit.MockBukkit;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

final class PlayerEffectsRuntimeTest {
    @BeforeAll static void start() { MockBukkit.mock(); }
    @AfterAll static void stop() { MockBukkit.unmock(); }

    @Test void formattedActionBarInterpretsMarkupWhileExistingActionBarStaysLiteral() {
        UUID id = UUID.randomUUID();
        Player player = mock(Player.class);
        when(player.isOnline()).thenReturn(true);
        var runtime = new PlayerEffectsRuntime(requested -> requested.equals(id) ? player : null,
            () -> null, () -> true, () -> null);
        String text = "<gold>Charged</gold>";
        try {
            assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(
                new PlayerEffectsContract.ActionBar(id, text)).getCompletion().toCompletableFuture().join());
            assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(
                new PlayerEffectsContract.FormattedActionBar(id, text)).getCompletion().toCompletableFuture().join());
            var delivery = inOrder(player);
            delivery.verify(player).sendActionBar(net.kyori.adventure.text.Component.text(text));
            delivery.verify(player).sendActionBar(net.kyori.adventure.text.Component.text(
                "Charged", net.kyori.adventure.text.format.NamedTextColor.GOLD));
            assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(
                new PlayerEffectsContract.ActionBar(id, "§6Charged")).getCompletion().toCompletableFuture().join());
            verify(player).sendActionBar(net.kyori.adventure.text.Component.text("§6Charged"));
        } finally { runtime.close(); }
    }

    @Test void formattedActionBarRejectsInvalidTextAndRespectsLifecycleGuards() {
        UUID id = UUID.randomUUID();
        Player player = mock(Player.class);
        when(player.isOnline()).thenReturn(false);
        var serverThread = new AtomicBoolean(true);
        var runtime = new PlayerEffectsRuntime(ignored -> player, () -> null, serverThread::get, () -> null);
        var request = new PlayerEffectsContract.FormattedActionBar(id, "<gold>Charged</gold>");
        try {
            assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.FormattedActionBar(id, null));
            assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.FormattedActionBar(id, "x".repeat(4097)));
            assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(request).getCompletion().toCompletableFuture().join());
            when(player.isOnline()).thenReturn(true);
            serverThread.set(false);
            assertThrows(IllegalStateException.class, () -> runtime.submit(request));
            serverThread.set(true);
            runtime.close();
            assertThrows(IllegalStateException.class, () -> runtime.submit(request));
            verify(player, never()).sendActionBar(any(net.kyori.adventure.text.Component.class));
        } finally { runtime.close(); }
    }

    @Test void soundMapsEveryCanonicalCategoryAndRejectsNull() {
        UUID id = UUID.randomUUID();
        Player player = mock(Player.class);
        when(player.isOnline()).thenReturn(true);
        var location = new Location(mock(World.class), 4, 70, 6);
        when(player.getLocation()).thenReturn(location);
        var categories = Map.of(
            PlayerEffectsContract.SoundCategory.MASTER, org.bukkit.SoundCategory.MASTER,
            PlayerEffectsContract.SoundCategory.MUSIC, org.bukkit.SoundCategory.MUSIC,
            PlayerEffectsContract.SoundCategory.RECORDS, org.bukkit.SoundCategory.RECORDS,
            PlayerEffectsContract.SoundCategory.WEATHER, org.bukkit.SoundCategory.WEATHER,
            PlayerEffectsContract.SoundCategory.BLOCKS, org.bukkit.SoundCategory.BLOCKS,
            PlayerEffectsContract.SoundCategory.HOSTILE, org.bukkit.SoundCategory.HOSTILE,
            PlayerEffectsContract.SoundCategory.NEUTRAL, org.bukkit.SoundCategory.NEUTRAL,
            PlayerEffectsContract.SoundCategory.PLAYERS, org.bukkit.SoundCategory.PLAYERS,
            PlayerEffectsContract.SoundCategory.AMBIENT, org.bukkit.SoundCategory.AMBIENT,
            PlayerEffectsContract.SoundCategory.VOICE, org.bukkit.SoundCategory.VOICE);
        var runtime = new PlayerEffectsRuntime(ignored -> player, () -> null, () -> true, () -> null);
        try {
            assertEquals(categories.keySet(), java.util.Set.of(PlayerEffectsContract.SoundCategory.values()));
            for (var category : categories.entrySet()) {
                assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Sound(
                    id, "theatron:items.charged", 1, 1, category.getKey())).getCompletion().toCompletableFuture().join());
                verify(player).playSound(location, "theatron:items.charged", category.getValue(), 1, 1);
            }
            assertThrows(NullPointerException.class, () -> new PlayerEffectsContract.Sound(id, "theatron:items.charged", 1, 1, null));
        } finally { runtime.close(); }
    }

    @Test void formattedMessagesPreserveMarkupAndRespectPlayerAndLifetimeGuards() {
        UUID id = UUID.randomUUID();
        Player player = mock(Player.class);
        when(player.isOnline()).thenReturn(true);
        var serverThread = new AtomicBoolean(true);
        var runtime = new PlayerEffectsRuntime(requested -> requested.equals(id) ? player : null,
            () -> null, serverThread::get, () -> null);
        var request = new PlayerEffectsContract.FormattedMessage(id, "<gold>Charged</gold>");
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(request).getCompletion().toCompletableFuture().join());
        verify(player).sendMessage(net.kyori.adventure.text.Component.text("Charged", net.kyori.adventure.text.format.NamedTextColor.GOLD));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.FormattedMessage(id, "x".repeat(4097)));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.FormattedMessage(id, null));
        when(player.isOnline()).thenReturn(false);
        assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(request).getCompletion().toCompletableFuture().join());
        verify(player, times(1)).sendMessage(any(net.kyori.adventure.text.Component.class));
        serverThread.set(false);
        assertThrows(IllegalStateException.class, () -> runtime.submit(request));
        serverThread.set(true);
        runtime.close();
        assertThrows(IllegalStateException.class, () -> runtime.submit(request));
    }

    @Test void soundUsesExplicitCategoryAndDefaultsExistingRequestsToMaster() {
        UUID id = UUID.randomUUID();
        Player player = mock(Player.class);
        when(player.isOnline()).thenReturn(true);
        var location = new Location(MockBukkit.getMock().addSimpleWorld("categorized-sound"), 4, 70, 6);
        when(player.getLocation()).thenReturn(location);
        var runtime = new PlayerEffectsRuntime(requested -> requested.equals(id) ? player : null,
            () -> null, () -> true, () -> null);
        try {
            assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Sound(
                id, "theatron:items.charged", .75f, .5f, PlayerEffectsContract.SoundCategory.MUSIC))
                .getCompletion().toCompletableFuture().join());
            assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Sound(
                id, "theatron:items.charged", .75f, .5f)).getCompletion().toCompletableFuture().join());
            verify(player).playSound(location, "theatron:items.charged", org.bukkit.SoundCategory.MUSIC, .75f, .5f);
            verify(player).playSound(location, "theatron:items.charged", org.bukkit.SoundCategory.MASTER, .75f, .5f);
            verify(player, never()).playSound(any(Location.class), anyString(), anyFloat(), anyFloat());
        } finally { runtime.close(); }
    }

    @Test void soundPreservesCustomKeysAndTheLegacyPitchRange() {
        UUID id = UUID.randomUUID();
        Player player = mock(Player.class);
        when(player.isOnline()).thenReturn(true);
        var location = new Location(MockBukkit.getMock().addSimpleWorld("custom-sound"), 4, 70, 6);
        when(player.getLocation()).thenReturn(location);
        var runtime = new PlayerEffectsRuntime(ignored -> player, () -> null, () -> true, () -> null);
        for (float pitch : new float[] {0, .25f, 2}) {
            var request = new PlayerEffectsContract.Sound(id, "theatron:items.charged", .75f, pitch);
            assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(request).getCompletion().toCompletableFuture().join());
            verify(player).playSound(location, "theatron:items.charged", org.bukkit.SoundCategory.MASTER, .75f, pitch);
        }
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Sound(id, "theatron:items.charged", 1, -.01f));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Sound(id, "theatron:items.charged", 1, Float.NaN));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Sound(id, "theatron:items.charged", 1, 2.01f));
        runtime.close();
    }

    @Test void itemOverflowAndExperienceUseTheAttributedPlayerAndValidateBeforeSubmission() {
        UUID id = UUID.randomUUID();
        Player player = mock(Player.class); PlayerInventory inventory = mock(PlayerInventory.class);
        World world = mock(World.class); Location location = new Location(world, 1, 65, 2);
        when(player.isOnline()).thenReturn(true); when(player.getInventory()).thenReturn(inventory);
        when(player.getWorld()).thenReturn(world); when(player.getLocation()).thenReturn(location);
        ItemStack overflow = new ItemStack(Material.DIAMOND, 2);
        when(inventory.addItem(any(ItemStack.class))).thenReturn(new java.util.HashMap<>(Map.of(0, overflow)));
        var activeThread = new AtomicBoolean(true);
        var runtime = new PlayerEffectsRuntime(requested -> requested.equals(id) ? player : null, () -> null, activeThread::get, () -> null);
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Item(id, "minecraft:diamond", 5)).getCompletion().toCompletableFuture().join());
        var delivered = org.mockito.ArgumentCaptor.forClass(ItemStack.class);
        verify(inventory).addItem(delivered.capture()); assertEquals(5, delivered.getValue().getAmount());
        assertEquals(Material.DIAMOND, delivered.getValue().getType()); verify(world).dropItemNaturally(location, overflow);
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Experience(id, PlayerEffectsContract.ExperienceMode.POINTS, 7)).getCompletion().toCompletableFuture().join());
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Experience(id, PlayerEffectsContract.ExperienceMode.LEVELS, 3)).getCompletion().toCompletableFuture().join());
        verify(player).giveExp(7); verify(player).giveExpLevels(3);
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Experience(id, PlayerEffectsContract.ExperienceMode.LEVELS, 101));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Item(id, "minecraft:diamond", 65));
        assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(new PlayerEffectsContract.Item(UUID.randomUUID(), "minecraft:diamond", 1)).getCompletion().toCompletableFuture().join());
        activeThread.set(false); assertThrows(IllegalStateException.class, () -> runtime.submit(new PlayerEffectsContract.Item(id, "minecraft:diamond", 1)));
        activeThread.set(true); runtime.close(); assertThrows(IllegalStateException.class, () -> runtime.submit(new PlayerEffectsContract.Item(id, "minecraft:diamond", 1)));
    }

    @Test void potionAndSoundPreserveSettingsAndRejectUnknownPotionKeys() {
        UUID id = UUID.randomUUID(); Player player = mock(Player.class);
        when(player.isOnline()).thenReturn(true); when(player.addPotionEffect(any())).thenReturn(true);
        when(player.getLocation()).thenReturn(new Location(mock(World.class), 0, 65, 0));
        var runtime = new PlayerEffectsRuntime(ignored -> player, () -> null, () -> true, () -> null);
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Potion(id, "minecraft:speed", 30, 2, false)).getCompletion().toCompletableFuture().join());
        var potion = org.mockito.ArgumentCaptor.forClass(org.bukkit.potion.PotionEffect.class);
        verify(player).addPotionEffect(potion.capture()); assertEquals(600, potion.getValue().getDuration());
        assertEquals(2, potion.getValue().getAmplifier()); assertFalse(potion.getValue().hasParticles());
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.Sound(id, "minecraft:entity.player.levelup", .5f, 1.5f)).getCompletion().toCompletableFuture().join());
        verify(player).playSound(player.getLocation(), "minecraft:entity.player.levelup", org.bukkit.SoundCategory.MASTER, .5f, 1.5f);
        assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(new PlayerEffectsContract.Potion(id, "minecraft:missing", 1, 0, true)).getCompletion().toCompletableFuture().join());
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Sound(id, "minecraft:entity.player.levelup", Float.NaN, 1));
        runtime.close();
    }
    @Test void commandsRetainTheirSenderAndConsoleCommandsCanRunWhileThePlayerIsOffline() {
        var senders = new java.util.ArrayList<org.bukkit.command.CommandSender>();
        org.bukkit.Bukkit.getCommandMap().register("theatron-test", new org.bukkit.command.Command("extension-effect-test") {
            @Override public boolean execute(org.bukkit.command.CommandSender sender, String label, String[] args) {
                senders.add(sender); assertArrayEquals(new String[] {"hello"}, args); return true;
            }
        });
        var player = MockBukkit.getMock().addPlayer();
        UUID id = player.getUniqueId();
        var online = new AtomicBoolean(false);
        var runtime = new PlayerEffectsRuntime(requested -> online.get() && requested.equals(id) ? player : null, () -> null, () -> true, () -> null);
        var console = new PlayerEffectsContract.Command(null, "/extension-effect-test hello", true);
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(console).getCompletion().toCompletableFuture().join());
        assertSame(org.bukkit.Bukkit.getConsoleSender(), senders.getFirst());
        var personal = new PlayerEffectsContract.Command(id, "extension-effect-test hello", false);
        assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(personal).getCompletion().toCompletableFuture().join());
        online.set(true);
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(personal).getCompletion().toCompletableFuture().join());
        assertSame(player, senders.getLast()); assertEquals(2, senders.size());
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.Command(id, "say first\nsay second", true));
        runtime.close();
    }

    @Test void mapTeleportUsesAuthoredHeightOrGroundAndRefusesAmbiguousDestinations() {
        var world = MockBukkit.getMock().addSimpleWorld("extension-teleport");
        world.getBlockAt(4, 80, 6).setType(Material.STONE);
        Player player = mock(Player.class); when(player.isOnline()).thenReturn(true); when(player.teleport(any(Location.class))).thenReturn(true);
        var points = mock(com.apeyron.theatron.api.world.WorldPointRuntime.class);
        var explicit = new com.apeyron.theatron.api.world.WorldPoint("point:town", "poi", "Town", world.getName(), 4, 6, 70, null);
        var surface = new com.apeyron.theatron.api.world.WorldPoint("point:town", "poi", "Town", world.getName(), 4, 6, null, null);
        var runtime = new PlayerEffectsRuntime(ignored -> player, () -> null, () -> true, () -> points);
        var request = new PlayerEffectsContract.TeleportPoint(UUID.randomUUID(), new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:world-point", "point:town"));
        when(points.snapshot()).thenReturn(java.util.List.of(explicit));
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(request).getCompletion().toCompletableFuture().join());
        verify(player).teleport(new Location(world, 4.5, 70, 6.5));
        when(points.snapshot()).thenReturn(java.util.List.of(surface));
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(request).getCompletion().toCompletableFuture().join());
        verify(player).teleport(new Location(world, 4.5, 81, 6.5));
        when(points.snapshot()).thenReturn(java.util.List.of(explicit, surface));
        assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(request).getCompletion().toCompletableFuture().join());
        when(points.snapshot()).thenReturn(java.util.List.of());
        assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(request).getCompletion().toCompletableFuture().join());
        verify(player, times(2)).teleport(any(Location.class)); runtime.close();
    }

    @Test void capturedLocationTeleportPreservesCoordinatesAndOrientationAndRejectsMissingWorlds() {
        var world = MockBukkit.getMock().addSimpleWorld("captured-origin");
        Player player = mock(Player.class); when(player.isOnline()).thenReturn(true); when(player.teleport(any(Location.class))).thenReturn(true);
        var location = new com.apeyron.theatron.api.world.WorldLocation(world.getUID(), -12.123456789123, 70.25, 9.75, 123.25f, -42.5f);
        assertEquals(location, com.apeyron.theatron.api.world.WorldLocation.fromJson(location.toJson()));
        var runtime = new PlayerEffectsRuntime(ignored -> player, () -> null, () -> true, () -> null);
        UUID id = UUID.randomUUID();
        assertEquals(PlayerEffectsContract.Result.APPLIED, runtime.submit(new PlayerEffectsContract.TeleportLocation(id, location)).getCompletion().toCompletableFuture().join());
        verify(player).teleport(new Location(world, location.x(), location.y(), location.z(), location.yaw(), location.pitch()));
        assertEquals(PlayerEffectsContract.Result.REJECTED, runtime.submit(new PlayerEffectsContract.TeleportLocation(id,
            new com.apeyron.theatron.api.world.WorldLocation(UUID.randomUUID(), 0, 65, 0, 0, 0))).getCompletion().toCompletableFuture().join());
        var malformed = location.toJson(); malformed.addProperty("x", "NaN");
        assertThrows(IllegalArgumentException.class, () -> com.apeyron.theatron.api.world.WorldLocation.fromJson(malformed));
        assertThrows(IllegalArgumentException.class, () -> new PlayerEffectsContract.TeleportLocation(id,
            new com.apeyron.theatron.api.world.WorldLocation(world.getUID(), 1e30, 65, 0, 0, 0)));
        verify(player, times(1)).teleport(any(Location.class)); runtime.close();
    }

}
