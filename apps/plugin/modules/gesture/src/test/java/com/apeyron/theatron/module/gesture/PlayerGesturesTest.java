package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.GestureHandle;
import com.apeyron.theatron.api.gesture.GestureIds;
import com.apeyron.theatron.api.gesture.GestureOutcome;
import com.apeyron.theatron.api.gesture.GestureRequest;
import com.apeyron.theatron.api.gesture.RenderTarget;
import com.apeyron.theatron.api.gesture.ViewPolicy;
import com.apeyron.theatron.module.gesture.CompiledGestureRuntimeTest.Fixture;
import com.apeyron.theatron.module.gesture.PlayerGestures.Reply;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.suggestion.Suggestion;
import com.mojang.brigadier.suggestion.SuggestionsBuilder;
import com.mojang.brigadier.tree.CommandNode;
import io.papermc.paper.command.brigadier.CommandSourceStack;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import org.bukkit.GameMode;
import org.bukkit.command.CommandSender;
import org.bukkit.configuration.MemoryConfiguration;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerGameModeChangeEvent;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Player Gesture rules (ADR-0112), driven through the coordinator and its command over the real
 * compiled runtime and the fakes of {@link CompiledGestureRuntimeTest}.
 */
final class PlayerGesturesTest {
    private static final String BUSY = "Troppi gesti in corso, riprova tra poco.";
    private static final List<String> EMOTES = List.of("backflip", "celebrate", "clap", "dab", "death", "floss", "moonwalk", "no", "point",
            "shrug", "six_seven", "take_l", "wave", "yes");
    private final UUID carol = UUID.randomUUID(), dave = UUID.randomUUID();

    @Test void offersEveryClipButTalkAndRefusesAnUnknownClip() throws Exception {
        var f = new Fixture(); f.ready(); var gestures = gestures(f); performer(f, carol);
        assertEquals(EMOTES, PlayerGestures.offered(f.assets.clips().keySet()));
        assertEquals(new Reply(false, "Gesto sconosciuto: talk."), gestures.play(carol, false, "talk"));
        assertEquals(new Reply(false, "Gesto sconosciuto: cartwheel."), gestures.play(carol, false, "cartwheel"));
        f.step(50);
        assertTrue(f.transport.active.isEmpty());
        assertEquals(Map.of(CompiledGestureRuntime.Refusal.UNKNOWN_GESTURE, 1L), f.runtime.refusals(), "Talk never reaches the runtime");
        assertEquals(new Reply(true, ""), gestures.play(carol, false, "floss"), "a refusal starts no cooldown");
    }

    @Test void refusesAndCountsEmotesWhileThePublicationFrozeThemOff() throws Exception {
        var f = new Fixture(); f.ready(); var gestures = gestures(f); performer(f, carol);
        var a = f.assets;
        f.runtime.publish(new GestureAssets(a.deploymentId(), a.packHash(), a.packId(), a.clips(), a.skinIndex(), false));
        assertEquals(Set.of(), f.runtime.emoteClips(), "the command suggests no clip while emotes are off");
        assertEquals(new Reply(false, "Le emote non sono attive su questo server."), gestures.play(carol, false, "floss"));
        f.step(50);
        assertTrue(f.transport.active.isEmpty());
        assertEquals(Map.of(CompiledGestureRuntime.Refusal.PLAYER_EMOTES_DISABLED, 1L), f.runtime.refusals());
        f.runtime.publish(a);
        assertEquals(a.clips().keySet(), f.runtime.emoteClips());
        assertEquals(new Reply(true, ""), gestures.play(carol, false, "floss"), "a publication that allows them takes effect at once");
    }

    @Test void aSecondGestureReplacesTheFirstWithACrossfadeAndStopEndsIt() throws Exception {
        var f = new Fixture(); f.ready(); var gestures = gestures(f); performer(f, carol);
        assertTrue(gestures.play(carol, false, "wave").accepted());
        f.step(50);
        assertEquals(Set.of(f.alice, carol), f.transport.viewersOf(carol), "the trackers with the pack and the performer see it");
        f.step(2950);
        int spawns = f.transport.spawns;
        assertTrue(gestures.play(carol, false, "backflip").accepted());
        f.step(50);
        assertEquals(1, f.runtime.metrics().playerSessions(), "the new Gesture replaced the running one");
        assertEquals(spawns, f.transport.spawns, "and took its projections over");
        var fresh = new Fixture(); fresh.ready(); performer(fresh, carol);
        gestures(fresh).play(carol, false, "backflip"); fresh.step(50);
        assertFalse(Arrays.equals(fresh.transport.lastPose, f.transport.lastPose), "it blends in from the running Gesture's pose");
        assertEquals(new Reply(true, "Gesto interrotto."), gestures.stop(carol));
        f.step(250);
        assertEquals(0, f.runtime.metrics().playerSessions()); assertTrue(f.transport.active.isEmpty());
        assertEquals(new Reply(false, "Nessun gesto in corso."), gestures.stop(carol));
    }

    @Test void theCooldownRefusesAndReportsTheRemainingTime() throws Exception {
        var f = new Fixture(); f.ready(); var gestures = gestures(f); performer(f, carol); performer(f, dave);
        assertTrue(gestures.play(carol, false, "wave").accepted());
        f.step(1000);
        assertEquals(new Reply(false, "Aspetta ancora 2 s."), gestures.play(carol, false, "floss"));
        assertTrue(gestures.play(dave, false, "floss").accepted(), "the cooldown is per player");
        assertTrue(gestures.stop(carol).accepted());
        f.step(1500);
        assertEquals(new Reply(false, "Aspetta ancora 1 s."), gestures.play(carol, false, "floss"),
            "measured from the last start: neither a refusal nor stop restarts it");
        f.step(500);
        assertTrue(gestures.play(carol, false, "floss").accepted());
    }

    @Test void spectatorsAreRefusedAndSwitchingToSpectatorEndsIt() throws Exception {
        var f = new Fixture(); f.ready(); var gestures = gestures(f); performer(f, carol);
        assertEquals(new Reply(false, "Non puoi fare gesti da spettatore."), gestures.play(carol, true, "wave"));
        f.step(50);
        assertTrue(f.transport.active.isEmpty());
        assertTrue(gestures.play(carol, false, "wave").accepted());
        f.step(50);
        gestures.gameMode(gameModeChange(carol, GameMode.CREATIVE)); f.step(250);
        assertEquals(1, f.runtime.metrics().playerSessions(), "any other game mode keeps it playing");
        gestures.gameMode(gameModeChange(carol, GameMode.SPECTATOR)); f.step(250);
        assertEquals(0, f.runtime.metrics().playerSessions());
        assertTrue(f.transport.viewersOf(carol).isEmpty());
    }

    @Test void teleportsAndWorldChangesReAnchorThePlayerGestureWhileDeathOrQuitEndIt() throws Exception {
        var f = new Fixture(); f.ready(); f.runtime.packStatus(f.assets.packId(), f.bob, true);
        var gestures = gestures(f); performer(f, carol);
        f.audience.trackers.remove(f.bob);
        assertTrue(gestures.play(carol, false, "wave").accepted());
        f.step(50);
        assertEquals(Set.of(f.alice, carol), f.transport.viewersOf(carol));
        var own = ownProjection(f);
        var start = f.players.get(carol);
        f.players.put(carol, moved(start, start.world(), 2)); f.step(50);
        assertEquals(Set.of(f.alice, carol), f.transport.viewersOf(carol), "walking keeps every projection");
        f.players.put(carol, moved(start, start.world(), 500));
        f.audience.trackers.clear(); f.audience.trackers.add(f.bob); f.step(50);
        assertEquals(Set.of(f.bob, carol), f.transport.viewersOf(carol), "Alice stopped tracking the teleported performer, Bob started");
        assertEquals(own, ownProjection(f), "the performer's own projection rides along a teleport in the same world");
        var nether = new RenderTarget.WorldIdentity(UUID.randomUUID(), "minecraft:the_nether");
        f.players.put(carol, moved(start, nether, 0)); f.audience.worlds.put(carol, nether);
        f.audience.trackers.clear(); f.audience.trackers.add(f.alice); f.step(50);
        assertEquals(1, f.runtime.metrics().playerSessions(), "a world change keeps the Gesture");
        assertEquals(Set.of(f.alice, carol), f.transport.viewersOf(carol));
        assertNotEquals(own, ownProjection(f), "the performer's projection is spawned again in the new world");
        f.players.remove(carol); f.step(50);
        assertEquals(0, f.runtime.metrics().playerSessions(), "death or quit leave nothing to capture");
        assertTrue(f.transport.viewersOf(carol).isEmpty());
    }

    @Test void aFullPlayerBudgetRefusesPlayerGesturesWhileNpcGesturesAreStillAdmitted() throws Exception {
        var f = new Fixture(); f.ready(); var gestures = gestures(f);
        var npcGestures = new ArrayList<GestureHandle>();
        for (int i = 0; i < 32; i++) {
            var outcome = f.runtime.request(npcGesture(f));
            assertEquals(GestureOutcome.Status.STARTED, outcome.status());
            npcGestures.add(outcome.handle());
        }
        assertEquals(GestureOutcome.Status.REFUSED_CAPACITY, f.runtime.request(npcGesture(f)).status(), "the NPC budget is full");
        for (int i = 0; i < 8; i++) {
            UUID performer = UUID.randomUUID();
            f.player(performer);
            assertTrue(gestures.play(performer, false, "floss").accepted(), "a full NPC budget never refuses a Player Gesture");
        }
        performer(f, carol);
        assertEquals(new Reply(false, BUSY), gestures.play(carol, false, "floss"), "the Player budget is full");
        npcGestures.getFirst().close();
        assertEquals(GestureOutcome.Status.STARTED, f.runtime.request(npcGesture(f)).status(),
            "a full Player budget never refuses an NPC Gesture");
        assertEquals(new CompiledGestureRuntime.Metrics(32, 0, 8, 0, 0, 0, 0, 0), f.runtime.metrics());
    }

    @Test void theModuleConfigTunesThePlayerBudgetAndTheCooldownApartFromTheNpcOnes() throws Exception {
        var config = new MemoryConfiguration();
        config.set("max-player-sessions", 1);
        config.set("max-player-projections", 2);
        config.set("emote-cooldown-ms", 0);
        var f = new Fixture(config); f.ready(); f.runtime.packStatus(f.assets.packId(), f.bob, true);
        f.audience.trackers.remove(f.bob);
        var gestures = gestures(f); performer(f, carol); performer(f, dave);
        var npc = f.runtime.request(new GestureRequest(GestureIds.TALK, f.target, ViewPolicy.TRACKING, Set.of())).handle();
        assertTrue(gestures.play(carol, false, "wave").accepted());
        assertTrue(gestures.play(carol, false, "floss").accepted(), "no cooldown, and a replacement needs no free slot");
        assertEquals(new Reply(false, BUSY), gestures.play(dave, false, "wave"), "one Player Gesture at a time");
        f.step(50);
        assertEquals(Set.of(f.alice, carol), f.transport.viewersOf(carol));
        f.audience.trackers.add(f.bob); f.step(50);
        assertEquals(0, f.runtime.metrics().playerSessions(), "a third viewer exceeds the two Player projections");
        assertFalse(npc.terminal());
        assertEquals(Set.of(f.alice, f.bob), f.transport.viewersOf(f.target.subject().id()), "the NPC budget is untouched");
    }

    @Test void theEmoteCommandOffersStopAndEveryClipButTalkOnlyToPermittedPlayers() throws Exception {
        var f = new Fixture(); f.ready(); var gestures = gestures(f); performer(f, carol);
        var node = GestureEmoteCommand.command(gestures, () -> f.assets.clips().keySet()).build();
        assertEquals("emote", node.getName());
        assertEquals(Set.of("stop", "clip"), node.getChildren().stream().map(CommandNode::getName).collect(Collectors.toSet()));
        assertEquals(EMOTES, suggestions(node, ""));
        assertEquals(List.of("take_l"), suggestions(node, "t"));
        assertTrue(node.canUse(source(sender(CommandSender.class, true))));
        assertFalse(node.canUse(source(sender(CommandSender.class, false))), "a denied player does not see the node");

        var dispatcher = new CommandDispatcher<CommandSourceStack>();
        dispatcher.getRoot().addChild(node);
        var console = sender(CommandSender.class, true);
        assertEquals(0, dispatcher.execute("emote floss", source(console)));
        Mockito.verify(console).sendMessage(Component.text("This command is available in game.", NamedTextColor.RED));
        var player = sender(Player.class, true);
        Mockito.when(player.getUniqueId()).thenReturn(carol);
        Mockito.when(player.getGameMode()).thenReturn(GameMode.SURVIVAL);
        assertEquals(1, dispatcher.execute("emote floss", source(player)));
        assertEquals(1, f.runtime.metrics().playerSessions());
        assertEquals(1, dispatcher.execute("emote stop", source(player)), "stop is a literal, never a clip");
        Mockito.verify(player).sendMessage(Component.text("Gesto interrotto.", NamedTextColor.GREEN));
    }

    private static PlayerGestures gestures(Fixture f) {
        return new PlayerGestures(f.runtime, f.runtime::admitsPlayerEmotes, f.targets, f.time::get, f.runtime.limits().emoteCooldownMs());
    }

    /** A capturable player with the pack loaded; the fixture's trackers track every target. */
    private static void performer(Fixture f, UUID id) {
        f.player(id);
        f.runtime.packStatus(f.assets.packId(), id, true);
    }

    /** An NPC Gesture on a private audience of its own, admitted beside every other one. */
    private static GestureRequest npcGesture(Fixture f) {
        return new GestureRequest(GestureIds.TALK, f.target, ViewPolicy.PRIVATE, Set.of(UUID.randomUUID()));
    }

    private ProjectionKey ownProjection(Fixture f) {
        return f.transport.active.stream().filter(key -> key.subjectId().equals(carol) && key.viewerId().equals(carol))
            .findFirst().orElseThrow();
    }

    private static RenderTarget moved(RenderTarget target, RenderTarget.WorldIdentity world, double x) {
        return new RenderTarget(target.subject(), target.entityNetworkId(), target.entityId(), world,
            new RenderTarget.Transform(x, target.anchor().y(), target.anchor().z(), 0, 0), target.bodyOrientation(),
            target.metadata(), target.equipment(), target.generation(), target.skin());
    }

    private static PlayerGameModeChangeEvent gameModeChange(UUID playerId, GameMode mode) {
        var player = Mockito.mock(Player.class);
        Mockito.when(player.getUniqueId()).thenReturn(playerId);
        var event = Mockito.mock(PlayerGameModeChangeEvent.class);
        Mockito.when(event.getPlayer()).thenReturn(player);
        Mockito.when(event.getNewGameMode()).thenReturn(mode);
        return event;
    }

    private static List<String> suggestions(CommandNode<CommandSourceStack> emote, String typed) throws Exception {
        return emote.getChild("clip").listSuggestions(null, new SuggestionsBuilder("emote " + typed, 6)).join()
            .getList().stream().map(Suggestion::getText).toList();
    }

    private static CommandSourceStack source(CommandSender sender) {
        var source = Mockito.mock(CommandSourceStack.class);
        Mockito.when(source.getSender()).thenReturn(sender);
        return source;
    }

    private static <T extends CommandSender> T sender(Class<T> type, boolean permitted) {
        T sender = Mockito.mock(type);
        Mockito.when(sender.hasPermission(GestureEmoteCommand.PERMISSION)).thenReturn(permitted);
        return sender;
    }
}
