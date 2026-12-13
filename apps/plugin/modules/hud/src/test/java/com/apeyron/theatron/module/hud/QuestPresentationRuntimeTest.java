package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.quest.QuestSidebarFormat;
import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import java.lang.reflect.Proxy;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import net.kyori.adventure.title.Title;
import org.bukkit.Location;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.entity.PlayerMock;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SuppressWarnings("deprecation")
final class QuestPresentationRuntimeTest {
    @BeforeAll static void startServer() { MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void repeatedProviderFailuresAreReportedAsSeparateOwnedWorkCallbacks() {
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        List<Throwable> failures = new ArrayList<>();
        QuestPresentationRuntime.WorkQueue queue =
            new QuestPresentationRuntime.WorkQueue(mainThread, failures::add);
        QuestPresentationRuntime.WorkQueue.Owner owner = new QuestPresentationRuntime.WorkQueue.Owner();
        var runtimeFailure = new IllegalStateException("PacketEvents send failed");
        var linkageFailure = new NoSuchMethodError("PacketEvents API changed");
        queue.enqueue(owner, () -> { throw runtimeFailure; });
        queue.enqueue(owner, () -> { throw linkageFailure; });
        queue.enqueue(owner, () -> { throw runtimeFailure; });

        mainThread.runAll();

        assertEquals(3, failures.size());
        assertEquals(List.of(runtimeFailure, linkageFailure, runtimeFailure), failures);
        assertTrue(!mainThread.hasNextTick());
        assertEquals(0, queue.queuedWorkItems());
        assertEquals(0, queue.retainedOwnerMetadata());
    }

    @Test
    void rendersAnActivationOnlyForTheAffectedPlayer() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        PlayerMock bystander = MockBukkit.getMock().addPlayer("Lin");
        RuntimeSource source = new RuntimeSource();
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        new QuestPresentationRuntime(source, mainThread, presentation);

        source.publish(update(affected.getUniqueId(), new QuestRuntime.Transition(
            "find-the-lantern", "La lanterna perduta", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE
        )));

        assertTrue(presentation.events.isEmpty(), "final player mutation is scheduled onto the main thread");
        mainThread.runAll();

        assertEquals(List.of(new PresentationEvent(
            affected.getUniqueId(), Component.text("Missione iniziata", NamedTextColor.GOLD),
            Component.text("La lanterna perduta"),
            Title.Times.times(Duration.ofMillis(500), Duration.ofSeconds(3), Duration.ofMillis(500)),
            true, false
        )), presentation.events);
        assertTrue(presentation.players.stream().noneMatch(player -> player.equals(bystander)));
    }

    @Test
    void rendersACompletionWithOneBoundedPlayerOnlyTotemCelebration() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RuntimeSource source = new RuntimeSource();
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        new QuestPresentationRuntime(source, mainThread, presentation);

        source.publish(update(affected.getUniqueId(), new QuestRuntime.Transition(
            "find-the-lantern", "La lanterna perduta", QuestRuntime.Status.ACTIVE, QuestRuntime.Status.COMPLETED
        )));
        mainThread.runAll();

        assertEquals(List.of(new PresentationEvent(
            affected.getUniqueId(), Component.text("Missione conclusa", NamedTextColor.GREEN),
            Component.text("La lanterna perduta"),
            Title.Times.times(Duration.ofMillis(500), Duration.ofSeconds(3), Duration.ofMillis(500)),
            true, true
        )), presentation.events);
        assertEquals(1, presentation.totemCelebrations);
    }

    @Test
    void ignoresRefreshesWithoutTransitionsAndPlayersWhoAreNoLongerOnline() {
        RuntimeSource source = new RuntimeSource();
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        new QuestPresentationRuntime(source, mainThread, presentation);

        source.publish(new QuestRuntime.ProjectionUpdate(UUID.randomUUID(), emptyProjection(), List.of()));
        source.publish(update(UUID.randomUUID(), new QuestRuntime.Transition(
            "find-the-lantern", "La lanterna perduta", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE
        )));
        mainThread.runAll();

        assertTrue(presentation.events.isEmpty());
    }

    @Test
    void discardsAQueuedTransitionAfterTheRuntimeCloses() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(source, mainThread, presentation);

        source.publish(update(affected.getUniqueId(), new QuestRuntime.Transition(
            "find-the-lantern", "La lanterna perduta", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE
        )));
        runtime.close();
        mainThread.runAll();

        assertTrue(presentation.events.isEmpty(), "a closed or replaced provider cannot render stale lifecycle output");
    }

    @Test
    void rendersOnlyInactiveToActiveAndAnyTransitionIntoCompleted() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RuntimeSource source = new RuntimeSource();
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        new QuestPresentationRuntime(source, mainThread, presentation);

        source.publish(new QuestRuntime.ProjectionUpdate(affected.getUniqueId(), emptyProjection(), List.of(
            new QuestRuntime.Transition(
                "find-the-lantern", "La lanterna perduta", QuestRuntime.Status.ACTIVE, QuestRuntime.Status.INACTIVE),
            new QuestRuntime.Transition(
                "find-the-lantern", "La lanterna perduta", QuestRuntime.Status.COMPLETED, QuestRuntime.Status.ACTIVE),
            new QuestRuntime.Transition(
                "find-the-lantern", "La lanterna perduta", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.COMPLETED)
        )));
        mainThread.runAll();

        assertEquals(List.of(new PresentationEvent(
            affected.getUniqueId(), Component.text("Missione conclusa", NamedTextColor.GREEN),
            Component.text("La lanterna perduta"),
            Title.Times.times(Duration.ofMillis(500), Duration.ofSeconds(3), Duration.ofMillis(500)),
            true, true
        )), presentation.events);
        assertEquals(1, presentation.totemCelebrations);
    }

    @Test
    void usesTheTargetPlayersPaperApisForTitleSoundAndTotemParticles() {
        List<PlayerCall> calls = new ArrayList<>();
        Player player = (Player) Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[]{Player.class}, (proxy, method, arguments) -> {
                calls.add(new PlayerCall(method.getName(), arguments == null ? List.of() : List.of(arguments)));
                if (method.getName().equals("getLocation")) return new Location(null, 0, 0, 0);
                return null;
            });
        QuestPresentationRuntime.BukkitPlayerPresentation presentation =
            new QuestPresentationRuntime.BukkitPlayerPresentation();

        presentation.showTitle(
            player, Component.text("Missione iniziata"), Component.text("La lanterna perduta"),
            Title.Times.times(Duration.ofMillis(500), Duration.ofSeconds(3), Duration.ofMillis(500)));
        presentation.playChallengeComplete(player);
        presentation.celebrateCompletion(player);

        assertEquals(
            List.of("showTitle", "getLocation", "playSound", "getLocation", "spawnParticle"),
            calls.stream().map(PlayerCall::method).toList());
        assertEquals(List.of(Sound.UI_TOAST_CHALLENGE_COMPLETE, 1.0F, 1.0F), calls.get(2).arguments().subList(1, 4));
        assertEquals(Particle.TOTEM_OF_UNDYING, calls.get(4).arguments().getFirst());
        assertEquals(List.of(16, 0.35, 0.5, 0.35, 0.1), calls.get(4).arguments().subList(2, 7));
    }

    @Test
    void rendersOnlyTrackedActiveObjectivesInAuthoredOrderAndPreservesCompletedLines() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);

        sidebar.render(affected, projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1),
            new QuestRuntime.ObjectiveLine("second", "Ritorna da Ada", true, 1, 1)));

        assertEquals(List.of(
            "create:La lanterna perduta",
            "display",
            "line:theatron_quest_line_0:Trova la lanterna 0/1:15",
            "line:theatron_quest_line_1:✓ Ritorna da Ada:14"
        ), transport.eventsFor(affected));
    }

    @Test
    void truncatesSidebarToTheFirstFifteenRuntimeLines() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);

        List<QuestRuntime.ObjectiveLine> objectives = new ArrayList<>();
        for (int index = 0; index < 16; index++) {
            objectives.add(new QuestRuntime.ObjectiveLine("line-" + index, "Obiettivo " + index, false, 0, 1));
        }
        sidebar.render(affected, projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE, objectives));

        List<String> lines = transport.eventsFor(affected).stream().filter(event -> event.startsWith("line:")).toList();
        assertEquals(15, lines.size());
        assertTrue(lines.stream().noneMatch(event -> event.contains("Obiettivo 14") || event.contains("Obiettivo 15")));
        assertTrue(lines.getLast().contains("… altri 2 obiettivi"));
    }

    @Test
    void keepsAnActiveQuestVisibleEvenWhenItHasNoObjectives() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);

        sidebar.render(affected, projection(7, "Fuggi dalla cripta", QuestRuntime.Status.ACTIVE));

        assertEquals(List.of("create:Fuggi dalla cripta", "display"), transport.eventsFor(affected));
    }

    @Test
    void usesACompactDefaultHierarchyForTitleActiveProgressAndCompletedObjectives() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);

        sidebar.render(affected, projection(7, "La caccia", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("kills", "Sconfiggi gli zombie", false, 3, 10, true),
            new QuestRuntime.ObjectiveLine("return", "Torna da Ada", true, 1, 1)));

        assertEquals(Component.text("La caccia", NamedTextColor.GOLD, TextDecoration.BOLD),
            transport.createdTitles.getFirst());
        assertEquals(Component.text("• ", NamedTextColor.GRAY)
                .append(Component.text("Sconfiggi gli zombie", NamedTextColor.WHITE))
                .append(Component.text(" · ", NamedTextColor.GRAY))
                .append(Component.text("3/10", NamedTextColor.GOLD)),
            transport.lines.get(0));
        assertEquals(Component.text("✓ ", NamedTextColor.GREEN)
                .append(Component.text("Torna da Ada", NamedTextColor.GRAY)),
            transport.lines.get(1));
    }

    @Test
    void rendersBlankRowsAndKeepsOverflowWithinFifteenRows() {
        PlayerMock player = MockBukkit.getMock().addPlayer("Spacing");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);
        var defaults = QuestSidebarFormat.DEFAULT;
        var format = new QuestSidebarFormat(defaults.title(), defaults.active(), defaults.completed(), defaults.progress(), 2, 1);
        var objectives = java.util.stream.IntStream.range(0, 20)
            .mapToObj(index -> new QuestRuntime.ObjectiveLine("o" + index, "Objective " + index, false, 0, 1)).toList();
        var quest = new QuestRuntime.TrackedQuest("quest:spacing", "spacing", "Spacing", QuestRuntime.Status.ACTIVE,
            Optional.empty(), objectives, 1, format);
        var projection = new QuestRuntime.PlayerProjection(Optional.of(quest), 1);
        sidebar.render(player, projection);
        assertEquals(15, transport.lines.size());
        assertEquals(Component.empty(), transport.lines.get(0));
        assertEquals(Component.empty(), transport.lines.get(1));
        assertEquals(Component.empty(), transport.lines.get(3));
        assertEquals(Component.text("… altri 14 obiettivi", NamedTextColor.GRAY), transport.lines.getLast());
        sidebar.render(player, projection);
        assertEquals(15, transport.lines.size());
    }

    @Test
    void rendersCustomSidebarStylesAndRestoresDefaultsOnANewProjection() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Style");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);
        var style = new QuestSidebarFormat.TextStyle("#55FFFF", java.util.Set.of("italic", "underline"));
        var format = new QuestSidebarFormat(style, style, style, style);
        var objectives = List.of(
            new QuestRuntime.ObjectiveLine("kills", "Sconfiggi gli zombie", false, 3, 10, true),
            new QuestRuntime.ObjectiveLine("return", "Torna da Ada", true, 1, 1));
        var quest = new QuestRuntime.TrackedQuest("quest:hunt", "hunt", "La caccia", QuestRuntime.Status.ACTIVE,
            Optional.empty(), objectives, 1, format);
        sidebar.render(affected, new QuestRuntime.PlayerProjection(Optional.of(quest), 1));
        assertEquals(Component.text("La caccia", NamedTextColor.AQUA, TextDecoration.ITALIC, TextDecoration.UNDERLINED), transport.createdTitles.getFirst());
        assertEquals(Component.text("3/10", NamedTextColor.AQUA, TextDecoration.ITALIC, TextDecoration.UNDERLINED), transport.lines.get(0).children().getLast());
        assertEquals(Component.text("Torna da Ada", NamedTextColor.AQUA, TextDecoration.ITALIC, TextDecoration.UNDERLINED), transport.lines.get(1).children().getFirst());
        sidebar.render(affected, projection(2, "La caccia", QuestRuntime.Status.ACTIVE, objectives.toArray(QuestRuntime.ObjectiveLine[]::new)));
        assertEquals(Component.text("3/10", NamedTextColor.GOLD), transport.lines.get(2).children().getLast());
    }

    @Test
    void showsTheExplicitCompletionLineOnlyForAQuestAuthoredWithoutObjectives() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);

        sidebar.render(affected, projection(7, "Fuggi dalla cripta", QuestRuntime.Status.ACTIVE,
            Optional.of("Raggiungi il rifugio prima dell'alba"), List.of()));

        assertEquals(List.of(
            "create:Fuggi dalla cripta", "display",
            "line:theatron_quest_line_0:Raggiungi il rifugio prima dell'alba:15"
        ), transport.eventsFor(affected));
        assertEquals(Component.text("• ", NamedTextColor.GRAY)
            .append(Component.text("Raggiungi il rifugio prima dell'alba", NamedTextColor.WHITE)), transport.lines.getFirst());
    }

    @Test
    void suppressesDuplicateAndContentIdenticalNewerRevisionsButRemembersTheNewRevision() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);
        QuestRuntime.PlayerProjection revisionSeven = projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1));

        sidebar.render(affected, revisionSeven);
        sidebar.render(affected, revisionSeven);
        sidebar.render(affected, projection(8, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1)));
        sidebar.render(affected, projection(8, "Titolo che non deve arrivare", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Testo che non deve arrivare", false, 0, 1)));

        assertEquals(List.of(
            "create:La lanterna perduta",
            "display",
            "line:theatron_quest_line_0:Trova la lanterna 0/1:15"
        ), transport.eventsFor(affected));
    }

    @Test
    void updatesOnlyChangedSlotsAndResetsRemovedSlots() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);
        sidebar.render(affected, projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1),
            new QuestRuntime.ObjectiveLine("second", "Parla con Ada", false, 0, 1)));
        transport.clear();

        sidebar.render(affected, projection(8, "Una nuova lanterna", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 1/1", true, 1, 1)));

        assertEquals(List.of(
            "title:Una nuova lanterna",
            "line:theatron_quest_line_0:✓ Trova la lanterna 1/1:15",
            "reset:theatron_quest_line_1"
        ), transport.eventsFor(affected));
    }

    @Test
    void clearsOnlyTheAffectedPlayersOwnedSidebarForEmptyOrInactiveProjections() {
        PlayerMock ada = MockBukkit.getMock().addPlayer("Ada");
        PlayerMock lin = MockBukkit.getMock().addPlayer("Lin");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);
        QuestRuntime.PlayerProjection active = projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1));
        sidebar.render(ada, active);
        sidebar.render(lin, active);
        transport.clear();

        sidebar.render(ada, projection(8, "La lanterna perduta", QuestRuntime.Status.COMPLETED));

        assertEquals(List.of("remove"), transport.eventsFor(ada));
        assertTrue(transport.eventsFor(lin).isEmpty());
    }

    @Test
    void discardsOfflinePlayerStateWithoutSendingPackets() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);
        sidebar.render(affected, projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1)));
        transport.clear();
        affected.disconnect();

        sidebar.render(affected, projection(8, "La lanterna perduta", QuestRuntime.Status.COMPLETED));

        assertTrue(transport.events.isEmpty());
    }

    @Test
    void schedulesSidebarRenderingForProjectionRefreshesWithoutLifecycleTransitions() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RuntimeSource source = new RuntimeSource();
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        new QuestPresentationRuntime(source, mainThread, new RecordingPresentation(), new QuestSidebar(transport));

        source.publish(new QuestRuntime.ProjectionUpdate(
            affected.getUniqueId(), projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1)), List.of()));

        assertTrue(transport.events.isEmpty(), "the player-local packet mutation waits for the main thread");
        mainThread.runAll();

        assertEquals(List.of(
            "create:La lanterna perduta",
            "display",
            "line:theatron_quest_line_0:Trova la lanterna 0/1:15"
        ), transport.eventsFor(affected));
    }

    @Test
    void reconstructsEveryOnlineCachedProjectionWithoutReplayingLifecycleEffects() {
        PlayerMock ada = MockBukkit.getMock().addPlayer("Ada");
        PlayerMock lin = MockBukkit.getMock().addPlayer("Lin");
        RuntimeSource source = new RuntimeSource();
        source.cache(ada.getUniqueId(), projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1)));
        source.cache(lin.getUniqueId(), projection(8, "Il faro", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("second", "Accendi il faro 0/1", false, 0, 1)));
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();

        new QuestPresentationRuntime(source, mainThread, presentation, new QuestSidebar(transport));

        assertTrue(transport.events.isEmpty(), "cached reconstruction waits for the main thread");
        mainThread.runAll();

        assertEquals(List.of(
            "create:La lanterna perduta", "display", "line:theatron_quest_line_0:Trova la lanterna 0/1:15"
        ), transport.eventsFor(ada));
        assertEquals(List.of(
            "create:Il faro", "display", "line:theatron_quest_line_0:Accendi il faro 0/1:15"
        ), transport.eventsFor(lin));
        assertTrue(presentation.events.isEmpty(), "cached projections never replay lifecycle presentation");
    }

    @Test
    @SuppressWarnings({"deprecation", "removal"})
    void reconstructsOnJoinOnceWithoutReplayingLifecycleEffectsWhenQuestPublishesLater() {
        PlayerMock ada = new PlayerMock(MockBukkit.getMock(), "Ada", UUID.randomUUID());
        QuestRuntime.PlayerProjection active = projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1));
        RuntimeSource source = new RuntimeSource();
        source.cache(ada.getUniqueId(), active);
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, presentation, new QuestSidebar(transport));
        mainThread.runAll();
        MockBukkit.getMock().addPlayer(ada);

        runtime.onPlayerJoin(new PlayerJoinEvent(ada, Component.empty()));
        source.publish(new QuestRuntime.ProjectionUpdate(ada.getUniqueId(), active, List.of()));
        mainThread.runAll();

        assertEquals(List.of(
            "create:La lanterna perduta", "display", "line:theatron_quest_line_0:Trova la lanterna 0/1:15"
        ), transport.eventsFor(ada), "join reconstruction and Quest's later refresh share revision suppression");
        assertTrue(presentation.events.isEmpty(), "join reconstruction never replays lifecycle presentation");
    }

    @Test
    @SuppressWarnings({"deprecation", "removal"})
    void discardsOnlyTheQuittingPlayersSidebarStateWithoutSendingToTheirDisconnectedClient() {
        PlayerMock ada = MockBukkit.getMock().addPlayer("Ada");
        PlayerMock lin = MockBukkit.getMock().addPlayer("Lin");
        RuntimeSource source = new RuntimeSource();
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, new RecordingPresentation(), new QuestSidebar(transport));
        source.publish(new QuestRuntime.ProjectionUpdate(ada.getUniqueId(), projection(7, "La lanterna perduta",
            QuestRuntime.Status.ACTIVE, new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1)), List.of()));
        source.publish(new QuestRuntime.ProjectionUpdate(lin.getUniqueId(), projection(7, "Il faro",
            QuestRuntime.Status.ACTIVE, new QuestRuntime.ObjectiveLine("second", "Accendi il faro 0/1", false, 0, 1)), List.of()));
        mainThread.runAll();
        transport.clear();

        ada.disconnect();
        runtime.onPlayerQuit(new PlayerQuitEvent(ada, Component.empty()));
        source.publish(new QuestRuntime.ProjectionUpdate(lin.getUniqueId(), projection(8, "Il faro",
            QuestRuntime.Status.ACTIVE, new QuestRuntime.ObjectiveLine("second", "Accendi il faro 1/1", true, 1, 1)), List.of()));
        mainThread.runAll();

        assertTrue(transport.eventsFor(ada).isEmpty(), "a quit never sends a cleanup packet to the disconnecting player");
        assertEquals(List.of("line:theatron_quest_line_0:✓ Accendi il faro 1/1:15"), transport.eventsFor(lin));
    }

    @Test
    void closeFencesQueuedLifecycleWorkAndClearsEveryOnlineOwnedSidebar() {
        PlayerMock ada = MockBukkit.getMock().addPlayer("Ada");
        PlayerMock lin = MockBukkit.getMock().addPlayer("Lin");
        RuntimeSource source = new RuntimeSource();
        QueuedMainThread mainThread = new QueuedMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, presentation, new QuestSidebar(transport));
        source.publish(new QuestRuntime.ProjectionUpdate(ada.getUniqueId(), projection(7, "La lanterna perduta",
            QuestRuntime.Status.ACTIVE, new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1)),
            List.of(new QuestRuntime.Transition("find-the-lantern", "La lanterna perduta",
                QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE))));
        source.publish(new QuestRuntime.ProjectionUpdate(lin.getUniqueId(), projection(7, "Il faro",
            QuestRuntime.Status.ACTIVE, new QuestRuntime.ObjectiveLine("second", "Accendi il faro 0/1", false, 0, 1)), List.of()));
        mainThread.runAll();
        transport.clear();

        source.publish(new QuestRuntime.ProjectionUpdate(ada.getUniqueId(), projection(8, "La lanterna perduta",
            QuestRuntime.Status.ACTIVE, new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 1/1", true, 1, 1)),
            List.of(new QuestRuntime.Transition("find-the-lantern", "La lanterna perduta",
                QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE))));
        runtime.close();
        mainThread.runAll();

        assertEquals(List.of("remove"), transport.eventsFor(ada));
        assertEquals(List.of("remove"), transport.eventsFor(lin));
        assertEquals(1, presentation.events.size(), "the queued lifecycle update is fenced by close");
    }

    @Test
    void replacementClearsTheRetiringSidebarBeforeReconstructingTheNewOne() {
        PlayerMock ada = MockBukkit.getMock().addPlayer("Ada");
        RuntimeSource first = new RuntimeSource();
        first.cache(ada.getUniqueId(), projection(7, "La lanterna perduta", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Trova la lanterna 0/1", false, 0, 1)));
        RuntimeSource replacement = new RuntimeSource();
        replacement.cache(ada.getUniqueId(), projection(8, "Il faro", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("second", "Accendi il faro 0/1", false, 0, 1)));
        QueuedMainThread mainThread = new QueuedMainThread();
        QuestPresentationRuntime.WorkQueue workQueue = new QuestPresentationRuntime.WorkQueue(mainThread);
        FailingSidebarTransport transport = new FailingSidebarTransport(null);
        QuestSidebar sidebar = new QuestSidebar(transport);
        QuestPresentationRuntime retiring = new QuestPresentationRuntime(
            first, mainThread, new RecordingPresentation(), sidebar, null, workQueue);
        mainThread.runAll();
        transport.clear();
        transport.failNextRemovalFor(ada.getUniqueId());

        retiring.close();
        RecordingPresentation replacementPresentation = new RecordingPresentation();
        new QuestPresentationRuntime(
            replacement, mainThread, replacementPresentation, sidebar, null, workQueue);
        mainThread.runAll();

        assertEquals(List.of(
            "remove", "create:Il faro", "display", "line:theatron_quest_line_0:Accendi il faro 0/1:15"
        ), transport.eventsFor(ada));
        assertEquals(2, transport.removeAttemptsFor(ada),
            "replacement retries the retiring unknown REMOVE before creating the fresh objective");
        assertTrue(replacementPresentation.events.isEmpty(), "replacement reconstruction never replays lifecycle effects");
    }

    @Test
    void defersMoreThanOneBatchOfCachedSidebarReconstructionAcrossTicksEvenOnTheMainThread() {
        RuntimeSource source = new RuntimeSource();
        List<PlayerMock> players = new ArrayList<>();
        for (int index = 0; index < 9; index++) {
            PlayerMock player = MockBukkit.getMock().addPlayer("batch-" + UUID.randomUUID());
            players.add(player);
            source.cache(player.getUniqueId(), projection(index + 1, "Quest " + index, QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("line-" + index, "Obiettivo " + index, false, 0, 1)));
        }
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();

        new QuestPresentationRuntime(source, mainThread, new RecordingPresentation(), new QuestSidebar(transport));

        assertTrue(transport.events.isEmpty(), "main-thread execute cannot synchronously flush cached sidebars");
        mainThread.runNextTick();
        assertTrue(transport.events.size() < players.size() * 3, "one tick drains only a bounded player batch");
        assertTrue(mainThread.hasNextTick(), "remaining players are deferred to a later tick");
        mainThread.runAll();

        for (PlayerMock player : players) {
            assertEquals(3, transport.eventsFor(player).size(), "every cached player eventually renders once");
        }
    }

    @Test
    void discoversOnlinePlayersOneAtATimeWithinTheTickWorkBudget() {
        List<UUID> players = new ArrayList<>();
        for (int index = 0; index < QuestPresentationRuntime.WORK_BATCH_SIZE + 3; index++) {
            players.add(UUID.randomUUID());
        }
        RuntimeSource source = new RuntimeSource();
        for (UUID playerId : players) source.cache(playerId, emptyProjection());
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();

        new QuestPresentationRuntime(
            source, mainThread, new RecordingPresentation(), new QuestSidebar(new RecordingSidebarTransport()));

        mainThread.runNextTick();

        assertTrue(source.cachedPlayerPageCalls > 0);
        assertTrue(source.cachedPlayerPageCalls < players.size(), "discovery does not scan all online players in one work item");
        assertTrue(source.cachedPlayerPageCalls <= QuestPresentationRuntime.WORK_BATCH_SIZE,
            "every discovered player consumes bounded queued work");
        assertEquals(1, source.largestRequestedPage);
        assertEquals(1, source.largestVisitedPage);
        mainThread.runAll();
        assertEquals(players.size() + 1, source.cachedPlayerPageCalls);
    }

    @Test
    void reconstructsRemainingCachedPlayersWhenTheRosterChangesBetweenTicks() {
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        List<PlayerMock> players = new ArrayList<>();
        for (int index = 1; index <= 9; index++) {
            UUID playerId = new UUID(0, index);
            PlayerMock player = new PlayerMock(MockBukkit.getMock(), "churn-" + index, playerId);
            MockBukkit.getMock().addPlayer(player);
            players.add(player);
            source.cache(playerId, projection(index, "Quest " + index, QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("line", "Linea " + index, false, 0, 1)));
        }
        new QuestPresentationRuntime(source, mainThread, new RecordingPresentation(), new QuestSidebar(transport));

        mainThread.runNextTick();
        players.get(4).disconnect();
        source.removeCache(players.get(4).getUniqueId());
        UUID newcomerId = new UUID(0, 10);
        PlayerMock newcomer = new PlayerMock(MockBukkit.getMock(), "churn-10", newcomerId);
        MockBukkit.getMock().addPlayer(newcomer);
        source.cache(newcomerId, projection(10, "Quest 10", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("line", "Linea 10", false, 0, 1)));
        mainThread.runAll();

        for (int index = 0; index < players.size(); index++) {
            if (index != 4) assertEquals(3, transport.eventsFor(players.get(index)).size());
        }
        assertEquals(3, transport.eventsFor(newcomer).size());
    }

    @Test
    void tombstonesCancellationBacklogInsteadOfScanningItAndCountsStaleWorkAgainstTheTickBudget() {
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        QuestPresentationRuntime.WorkQueue workQueue = new QuestPresentationRuntime.WorkQueue(mainThread);
        QuestPresentationRuntime.WorkQueue.Owner owner = new QuestPresentationRuntime.WorkQueue.Owner();
        int[] staleWorkRuns = {0};
        for (int index = 0; index < QuestPresentationRuntime.WORK_BATCH_SIZE + 3; index++) {
            workQueue.enqueue(owner, () -> staleWorkRuns[0]++);
        }
        int queuedBeforeCancellation = workQueue.queuedWorkItems();

        workQueue.cancel(owner);

        assertEquals(queuedBeforeCancellation, workQueue.queuedWorkItems(),
            "cancellation advances a generation; it does not scan and remove the backlog");
        mainThread.runNextTick();

        assertEquals(0, staleWorkRuns[0]);
        assertEquals(QuestPresentationRuntime.WORK_BATCH_SIZE, workQueue.skippedTombstones(),
            "stale queue entries consume the same bounded work budget as live entries");
        assertTrue(mainThread.hasNextTick(), "the rest of the cancelled backlog remains deferred");
        mainThread.runAll();
        assertEquals(0, workQueue.retainedOwnerMetadata(), "drained tombstones retain no retired-owner metadata");
    }

    @Test
    void retainsEveryLifecycleTransitionWhileCoalescingSupersededSidebarRefreshes() {
        PlayerMock ada = MockBukkit.getMock().addPlayer("Ada");
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        new QuestPresentationRuntime(source, mainThread, presentation, new QuestSidebar(transport));

        source.publish(new QuestRuntime.ProjectionUpdate(ada.getUniqueId(), projection(7, "Prima", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Primo 0/1", false, 0, 1)), List.of(
                new QuestRuntime.Transition("first", "Prima", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE))));
        source.publish(new QuestRuntime.ProjectionUpdate(ada.getUniqueId(), projection(8, "Seconda", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("second", "Secondo 0/1", false, 0, 1)), List.of(
                new QuestRuntime.Transition("second", "Seconda", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE))));
        mainThread.runAll();

        assertEquals(List.of(
            "create:Seconda", "display", "line:theatron_quest_line_0:Secondo 0/1:15"
        ), transport.eventsFor(ada));
        assertEquals(List.of(Component.text("Prima"), Component.text("Seconda")), presentation.events.stream()
            .map(PresentationEvent::subtitle).toList());
    }

    @Test
    @SuppressWarnings({"deprecation", "removal"})
    void dropsQueuedLifecycleEffectsWhenThePlayerDisconnectsBeforeDrain() {
        PlayerMock connected = MockBukkit.getMock().addPlayer("disconnect-" + UUID.randomUUID());
        UUID playerId = connected.getUniqueId();
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, presentation, new QuestSidebar(transport));

        source.publish(new QuestRuntime.ProjectionUpdate(playerId, projection(7, "Prima", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Primo 0/1", false, 0, 1)), List.of(
                new QuestRuntime.Transition("first", "Prima", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE))));
        source.publish(new QuestRuntime.ProjectionUpdate(playerId, projection(8, "Seconda", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("second", "Secondo 0/1", false, 0, 1)), List.of(
                new QuestRuntime.Transition("second", "Seconda", QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE))));
        connected.disconnect();
        runtime.onPlayerQuit(new PlayerQuitEvent(connected, Component.empty()));
        mainThread.runAll();
        transport.clear();

        PlayerMock reconnected = new PlayerMock(MockBukkit.getMock(), "disconnect-returned", playerId);
        MockBukkit.getMock().addPlayer(reconnected);
        QuestRuntime.PlayerProjection latest = projection(9, "Ritornata", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("latest", "Ricostruita 0/1", false, 0, 1));
        source.cache(playerId, latest);
        runtime.onPlayerJoin(new PlayerJoinEvent(reconnected, Component.empty()));
        source.publish(new QuestRuntime.ProjectionUpdate(playerId, latest, List.of()));
        mainThread.runAll();

        assertEquals(List.of(
            "create:Ritornata", "display", "line:theatron_quest_line_0:Ricostruita 0/1:15"
        ), transport.eventsFor(reconnected));
        assertTrue(presentation.events.isEmpty(), "reconnect never replays titles, sounds, or particles from stale work");
    }

    @Test
    @SuppressWarnings({"deprecation", "removal"})
    void fencesConcurrentPublicationAfterAnOfflineRenderBeforeThePlayerRejoins() throws Exception {
        UUID playerId = UUID.randomUUID();
        PlayerMock disconnected = new PlayerMock(MockBukkit.getMock(), "race-" + playerId, playerId);
        MockBukkit.getMock().addPlayer(disconnected);
        disconnected.disconnect();
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        RecordingPresentation presentation = new RecordingPresentation();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        CountDownLatch published = new CountDownLatch(1);
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, presentation, new QuestSidebar(transport), null,
            new QuestPresentationRuntime.WorkQueue(mainThread), ignored -> {
                Thread publisher = new Thread(() -> {
                    source.publish(update(playerId, new QuestRuntime.Transition("race", "Vecchia",
                        QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE)));
                    published.countDown();
                });
                publisher.start();
                try { assertTrue(published.await(2, TimeUnit.SECONDS)); }
                catch (InterruptedException failure) { throw new AssertionError(failure); }
            });
        source.publish(update(playerId, new QuestRuntime.Transition("race", "Prima",
            QuestRuntime.Status.INACTIVE, QuestRuntime.Status.ACTIVE)));

        mainThread.runNextTick();

        PlayerMock reconnected = new PlayerMock(MockBukkit.getMock(), "race-returned", playerId);
        MockBukkit.getMock().addPlayer(reconnected);
        QuestRuntime.PlayerProjection latest = projection(9, "Ritornata", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("latest", "Ricostruita 0/1", false, 0, 1));
        source.cache(playerId, latest);
        runtime.onPlayerJoin(new PlayerJoinEvent(reconnected, Component.empty()));
        mainThread.runAll();

        assertEquals(List.of("create:Ritornata", "display", "line:theatron_quest_line_0:Ricostruita 0/1:15"),
            transport.eventsFor(reconnected));
        assertTrue(presentation.events.isEmpty());
    }

    @Test
    @SuppressWarnings({"deprecation", "removal"})
    void releasesQuitOnlySessionFencesAfterTheirQueuedWorkDrains() {
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(source, mainThread, new RecordingPresentation());
        for (int index = 0; index < 32; index++) {
            UUID playerId = UUID.randomUUID();
            source.publish(update(playerId, new QuestRuntime.Transition("quit", "Quit", QuestRuntime.Status.INACTIVE,
                QuestRuntime.Status.ACTIVE)));
            PlayerMock player = new PlayerMock(MockBukkit.getMock(), "quit-" + index, playerId);
            runtime.onPlayerQuit(new PlayerQuitEvent(player, Component.empty()));
        }

        mainThread.runAll();

        assertEquals(0, runtime.retainedSessionCount());
    }

    @Test
    void continuesCachedReconstructionAfterTheFirstPlayersTransportFailure() {
        PlayerMock broken = MockBukkit.getMock().addPlayer("broken-" + UUID.randomUUID());
        PlayerMock later = MockBukkit.getMock().addPlayer("later-" + UUID.randomUUID());
        RuntimeSource source = new RuntimeSource();
        source.cache(broken.getUniqueId(), projection(7, "Rotto", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("broken", "Non inviare", false, 0, 1)));
        source.cache(later.getUniqueId(), projection(7, "Stabile", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("later", "Invia questo", false, 0, 1)));
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        FailingSidebarTransport transport = new FailingSidebarTransport(broken.getUniqueId());

        new QuestPresentationRuntime(source, mainThread, new RecordingPresentation(), new QuestSidebar(transport));
        mainThread.runAll();

        assertEquals(List.of(
            "create:Stabile", "display", "line:theatron_quest_line_0:Invia questo:15"
        ), transport.eventsFor(later));
    }

    @Test
    void reconcilesUnknownPartialCreateWithRemoveThenFreshCreate() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("partial-" + UUID.randomUUID());
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestSidebar sidebar = new QuestSidebar(transport);
        transport.failAfterCreate = true;

        try {
            sidebar.render(affected, projection(7, "Parziale", QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("first", "Primo", false, 0, 1)));
        } catch (IllegalStateException expected) {
            // The client received CREATE before the later packet failed.
        }
        transport.failAfterCreate = false;
        sidebar.render(affected, projection(8, "Recuperata", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Secondo", false, 0, 1)));
        sidebar.clear(affected);

        assertEquals(List.of(
            "create:Parziale", "remove", "create:Recuperata", "display", "line:theatron_quest_line_0:Secondo:15", "remove"
        ), transport.eventsFor(affected));
    }

    @Test
    void reconcilesPartialCreateDisplayAndLineFailuresBeforeFinalCleanup() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("partial-stages-" + UUID.randomUUID());

        for (String interruptedPacket : List.of("create:Parziale", "display", "line:theatron_quest_line_0:Primo:15")) {
            RecordingSidebarTransport transport = new RecordingSidebarTransport();
            QuestSidebar sidebar = new QuestSidebar(transport);
            transport.failAfterEvent = interruptedPacket;
            try {
                sidebar.render(affected, projection(7, "Parziale", QuestRuntime.Status.ACTIVE,
                    new QuestRuntime.ObjectiveLine("first", "Primo", false, 0, 1)));
            } catch (IllegalStateException expected) {
                // Any packet after CREATE can fail independently.
            }
            transport.failAfterEvent = null;
            sidebar.render(affected, projection(8, "Recuperata", QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("first", "Secondo", false, 0, 1)));
            sidebar.clear(affected);

            assertEquals(2, transport.eventsFor(affected).stream().filter(event -> event.startsWith("create:")).count());
            assertTrue(transport.eventsFor(affected).contains("remove"));
            assertEquals("remove", transport.eventsFor(affected).getLast());
        }
    }

    @Test
    void reconcilesACreateFailureBeforeAnyClientDelivery() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("partial-pre-send-" + UUID.randomUUID());
        FailingSidebarTransport transport = new FailingSidebarTransport(affected.getUniqueId());
        QuestSidebar sidebar = new QuestSidebar(transport);
        try {
            sidebar.render(affected, projection(7, "Prima", QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("first", "Primo", false, 0, 1)));
        } catch (IllegalStateException expected) {
            // CREATE failed before this transport recorded a client delivery.
        }
        transport.stopFailing();
        sidebar.render(affected, projection(8, "Recuperata", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("first", "Secondo", false, 0, 1)));
        sidebar.clear(affected);

        assertEquals(List.of("remove", "create:Recuperata", "display", "line:theatron_quest_line_0:Secondo:15", "remove"),
            transport.eventsFor(affected));
    }

    @Test
    void continuesCleanupAfterFailureAndRetainsUncertainOwnershipForLaterReconciliation() {
        PlayerMock broken = MockBukkit.getMock().addPlayer("cleanup-broken-" + UUID.randomUUID());
        PlayerMock later = MockBukkit.getMock().addPlayer("cleanup-later-" + UUID.randomUUID());
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        FailingSidebarTransport transport = new FailingSidebarTransport(null);
        QuestSidebar sidebar = new QuestSidebar(transport);
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, new RecordingPresentation(), sidebar);
        source.publish(new QuestRuntime.ProjectionUpdate(broken.getUniqueId(), projection(7, "Rotto", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("broken", "Primo", false, 0, 1)), List.of()));
        source.publish(new QuestRuntime.ProjectionUpdate(later.getUniqueId(), projection(7, "Stabile", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("later", "Secondo", false, 0, 1)), List.of()));
        mainThread.runAll();
        transport.clear();
        transport.failRemovalFor(broken.getUniqueId());

        runtime.close();
        mainThread.runAll();

        assertEquals(List.of("remove"), transport.eventsFor(later));
        transport.stopFailing();
        sidebar.render(broken, projection(8, "Nuovo", QuestRuntime.Status.ACTIVE,
            new QuestRuntime.ObjectiveLine("broken", "Ricostruito", false, 0, 1)));
        assertEquals(List.of("remove", "create:Nuovo", "display", "line:theatron_quest_line_0:Ricostruito:15"),
            transport.eventsFor(broken), "uncertain ownership is removed before a later fresh create");
    }

    @Test
    void defersMoreThanOneBatchOfOwnedSidebarCleanupAcrossTicks() {
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        RecordingSidebarTransport transport = new RecordingSidebarTransport();
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, new RecordingPresentation(), new QuestSidebar(transport));
        List<PlayerMock> players = new ArrayList<>();
        for (int index = 0; index < 9; index++) {
            PlayerMock player = MockBukkit.getMock().addPlayer("cleanup-batch-" + UUID.randomUUID());
            players.add(player);
            source.publish(new QuestRuntime.ProjectionUpdate(player.getUniqueId(), projection(index + 1,
                "Quest " + index, QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("line-" + index, "Obiettivo " + index, false, 0, 1)), List.of()));
        }
        mainThread.runAll();
        transport.clear();

        runtime.close();
        mainThread.runNextTick();

        assertTrue(transport.events.size() < players.size(), "one tick clears only a bounded player batch");
        assertTrue(mainThread.hasNextTick(), "remaining cleanup is deferred to a later tick");
        mainThread.runAll();
        for (PlayerMock player : players) assertEquals(List.of("remove"), transport.eventsFor(player));
    }

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    void allFailedCleanupRemovalsAreAttemptedOncePerBoundedPassAndRetriedByALaterPass() {
        RuntimeSource source = new RuntimeSource();
        ImmediateTickMainThread mainThread = new ImmediateTickMainThread();
        QuestPresentationRuntime.WorkQueue workQueue = new QuestPresentationRuntime.WorkQueue(mainThread);
        FailingSidebarTransport transport = new FailingSidebarTransport(null);
        QuestSidebar sidebar = new QuestSidebar(transport);
        QuestPresentationRuntime runtime = new QuestPresentationRuntime(
            source, mainThread, new RecordingPresentation(), sidebar, null, workQueue);
        List<PlayerMock> players = new ArrayList<>();
        for (int index = 0; index < 64; index++) {
            PlayerMock player = MockBukkit.getMock().addPlayer("cleanup-failure-" + UUID.randomUUID());
            players.add(player);
            source.publish(new QuestRuntime.ProjectionUpdate(player.getUniqueId(), projection(index + 1,
                "Quest " + index, QuestRuntime.Status.ACTIVE,
                new QuestRuntime.ObjectiveLine("line-" + index, "Obiettivo " + index, false, 0, 1)), List.of()));
        }
        mainThread.runAll();
        transport.clear();
        transport.failAllRemovals();

        runtime.close();
        mainThread.runAll();

        assertTrue(!mainThread.hasNextTick(), "an all-failure cleanup pass terminates");
        for (PlayerMock player : players) assertEquals(1, transport.removeAttemptsFor(player));

        transport.stopFailing();
        QuestPresentationRuntime retry = new QuestPresentationRuntime(
            source, mainThread, new RecordingPresentation(), sidebar, null, workQueue);
        retry.close();
        mainThread.runAll();

        for (PlayerMock player : players) {
            assertEquals(2, transport.removeAttemptsFor(player));
            assertEquals(List.of("remove"), transport.eventsFor(player));
        }
    }

    @Test
    void packetEventsTransportOwnsOnlyTheStableQuestObjectiveAndItsEntries() {
        PlayerMock affected = MockBukkit.getMock().addPlayer("Ada");
        RecordingPacketFactory packets = new RecordingPacketFactory();
        RecordingPacketSender sender = new RecordingPacketSender();
        QuestSidebar.PacketEventsTransport transport = new QuestSidebar.PacketEventsTransport(
            packets, sender);

        transport.create(affected, Component.text("La lanterna perduta"));
        transport.display(affected);
        transport.updateTitle(affected, Component.text("Una nuova lanterna"));
        transport.updateLine(affected, "theatron_quest_line_0", Component.text("Trova la lanterna 0/1"), 15);
        transport.resetLine(affected, "theatron_quest_line_0");
        transport.remove(affected);

        assertEquals(List.of(
            "create:La lanterna perduta",
            "display",
            "title:Una nuova lanterna",
            "line:theatron_quest_line_0:Trova la lanterna 0/1:15",
            "reset:theatron_quest_line_0",
            "remove"
        ), packets.requests);
        assertEquals(packets.packets, sender.packets);
    }

    private static QuestRuntime.ProjectionUpdate update(UUID playerId, QuestRuntime.Transition transition) {
        return new QuestRuntime.ProjectionUpdate(playerId, emptyProjection(), List.of(transition));
    }

    private static QuestRuntime.PlayerProjection emptyProjection() {
        return new QuestRuntime.PlayerProjection(Optional.empty(), 0);
    }

    private static QuestRuntime.PlayerProjection projection(
        long revision, String title, QuestRuntime.Status status, QuestRuntime.ObjectiveLine... objectives
    ) {
        return projection(revision, title, status, List.of(objectives));
    }

    private static QuestRuntime.PlayerProjection projection(
        long revision, String title, QuestRuntime.Status status, List<QuestRuntime.ObjectiveLine> objectives
    ) {
        return projection(revision, title, status, Optional.empty(), objectives);
    }

    private static QuestRuntime.PlayerProjection projection(
        long revision, String title, QuestRuntime.Status status, Optional<String> completionDisplay,
        List<QuestRuntime.ObjectiveLine> objectives
    ) {
        return new QuestRuntime.PlayerProjection(Optional.of(new QuestRuntime.TrackedQuest(
            "find-the-lantern", "find-the-lantern", title, status, completionDisplay, objectives, revision)), revision);
    }

    private record PresentationEvent(
        UUID playerId,
        Component title,
        Component subtitle,
        Title.Times times,
        boolean challengeCompleteSound,
        boolean totemCelebration
    ) {}

    private record PlayerCall(String method, List<Object> arguments) {}

    private static class RecordingSidebarTransport implements QuestSidebar.Transport {
        private static final PlainTextComponentSerializer PLAIN = PlainTextComponentSerializer.plainText();
        private final List<SidebarEvent> events = new ArrayList<>();
        private final List<Component> createdTitles = new ArrayList<>();
        private final List<Component> lines = new ArrayList<>();
        private boolean failAfterCreate;
        private String failAfterEvent;

        @Override public void create(Player player, Component title) {
            createdTitles.add(title);
            record(player, "create:" + PLAIN.serialize(title));
            if (failAfterCreate) throw new IllegalStateException("injected create follow-up failure");
        }
        @Override public void display(Player player) { record(player, "display"); }
        @Override public void updateTitle(Player player, Component title) { record(player, "title:" + PLAIN.serialize(title)); }
        @Override public void updateLine(Player player, String entryId, Component line, int score) {
            lines.add(line);
            String plain = PLAIN.serialize(line);
            record(player, "line:" + entryId + ":" + (plain.startsWith("• ") ? plain.substring(2) : plain) + ":" + score);
        }
        @Override public void resetLine(Player player, String entryId) { record(player, "reset:" + entryId); }
        @Override public void remove(Player player) { record(player, "remove"); }

        private void record(Player player, String event) {
            events.add(new SidebarEvent(player.getUniqueId(), event));
            if (event.equals(failAfterEvent)) throw new IllegalStateException("injected packet failure");
        }

        List<String> eventsFor(Player player) {
            return events.stream().filter(event -> event.playerId().equals(player.getUniqueId())).map(SidebarEvent::event).toList();
        }
        void clear() { events.clear(); }
    }

    private static final class FailingSidebarTransport extends RecordingSidebarTransport {
        private UUID failCreateFor;
        private UUID failRemovalFor;
        private UUID failNextRemovalFor;
        private boolean failAllRemovals;
        private final java.util.Map<UUID, Integer> removalAttempts = new java.util.HashMap<>();

        private FailingSidebarTransport(UUID failCreateFor) { this.failCreateFor = failCreateFor; }

        @Override public void create(Player player, Component title) {
            if (player.getUniqueId().equals(failCreateFor)) throw new IllegalStateException("injected create failure");
            super.create(player, title);
        }

        @Override public void remove(Player player) {
            UUID playerId = player.getUniqueId();
            removalAttempts.merge(playerId, 1, Integer::sum);
            if (failAllRemovals || playerId.equals(failRemovalFor) || playerId.equals(failNextRemovalFor)) {
                if (playerId.equals(failNextRemovalFor)) failNextRemovalFor = null;
                throw new IllegalStateException("injected remove failure");
            }
            super.remove(player);
        }

        void failRemovalFor(UUID playerId) { failRemovalFor = playerId; }
        void failNextRemovalFor(UUID playerId) { failNextRemovalFor = playerId; }
        void failAllRemovals() { failAllRemovals = true; }
        int removeAttemptsFor(Player player) { return removalAttempts.getOrDefault(player.getUniqueId(), 0); }
        void stopFailing() {
            failCreateFor = null;
            failRemovalFor = null;
            failNextRemovalFor = null;
            failAllRemovals = false;
        }
    }

    private record SidebarEvent(UUID playerId, String event) {}

    private static final class RecordingPacketFactory implements QuestSidebar.PacketFactory {
        private final List<String> requests = new ArrayList<>();
        private final List<PacketWrapper<?>> packets = new ArrayList<>();

        @Override public PacketWrapper<?> create(Component title) { return packet("create:" + PlainTextComponentSerializer.plainText().serialize(title)); }
        @Override public PacketWrapper<?> display() { return packet("display"); }
        @Override public PacketWrapper<?> updateTitle(Component title) { return packet("title:" + PlainTextComponentSerializer.plainText().serialize(title)); }
        @Override public PacketWrapper<?> updateLine(String entryId, Component line, int score) {
            return packet("line:" + entryId + ":" + PlainTextComponentSerializer.plainText().serialize(line) + ":" + score);
        }
        @Override public PacketWrapper<?> resetLine(String entryId) { return packet("reset:" + entryId); }
        @Override public PacketWrapper<?> remove() { return packet("remove"); }

        private PacketWrapper<?> packet(String request) {
            requests.add(request);
            PacketWrapper<?> packet = new PacketWrapper<>(
                ClientVersion.V_1_21_4, ClientVersion.V_1_21_4.toServerVersion(), 0);
            packets.add(packet);
            return packet;
        }
    }

    private static final class RecordingPacketSender implements QuestSidebar.PacketSender {
        private final List<PacketWrapper<?>> packets = new ArrayList<>();

        @Override public void send(Player player, PacketWrapper<?> packet) {
            packets.add(packet);
        }
    }

    private static final class RecordingPresentation implements QuestPresentationRuntime.PlayerPresentation {
        private final List<PresentationEvent> events = new ArrayList<>();
        private final List<Player> players = new ArrayList<>();
        private int totemCelebrations;

        @Override public void showTitle(Player player, Component title, Component subtitle, Title.Times times) {
            players.add(player);
            events.add(new PresentationEvent(player.getUniqueId(), title, subtitle, times, false, false));
        }

        @Override public void playChallengeComplete(Player player) {
            int last = events.size() - 1;
            PresentationEvent event = events.get(last);
            events.set(last, new PresentationEvent(
                event.playerId(), event.title(), event.subtitle(), event.times(), true, event.totemCelebration()));
        }

        @Override public void celebrateCompletion(Player player) {
            totemCelebrations++;
            int last = events.size() - 1;
            PresentationEvent event = events.get(last);
            events.set(last, new PresentationEvent(
                event.playerId(), event.title(), event.subtitle(), event.times(),
                event.challengeCompleteSound(), true));
        }
    }

    private static final class QueuedMainThread implements MainThread {
        private final List<Runnable> tasks = new ArrayList<>();
        private final List<Throwable> containedFailures = new ArrayList<>();

        @Override public void execute(Runnable task) { tasks.add(task); }
        @Override public Registration later(long delayTicks, Runnable task) {
            tasks.add(task);
            return () -> tasks.remove(task);
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }
        void runAll() {
            while (!tasks.isEmpty()) {
                try { tasks.removeFirst().run(); }
                catch (RuntimeException | LinkageError failure) { containedFailures.add(failure); }
            }
        }
    }

    private static final class ImmediateTickMainThread implements MainThread {
        private final List<ScheduledTask> nextTick = new ArrayList<>();
        private final List<Throwable> containedFailures = new ArrayList<>();

        @Override public void execute(Runnable task) {
            try { task.run(); }
            catch (RuntimeException | LinkageError failure) { containedFailures.add(failure); }
        }
        @Override public Registration later(long delayTicks, Runnable task) {
            ScheduledTask scheduled = new ScheduledTask(task);
            nextTick.add(scheduled);
            return () -> scheduled.cancelled = true;
        }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) { return () -> {}; }

        void runNextTick() {
            List<ScheduledTask> current = new ArrayList<>(nextTick);
            nextTick.clear();
            current.stream().filter(task -> !task.cancelled).forEach(task -> task.runnable.run());
        }
        void runAll() { while (hasNextTick()) runNextTick(); }
        boolean hasNextTick() { return !nextTick.isEmpty(); }

        private static final class ScheduledTask {
            private final Runnable runnable;
            private boolean cancelled;
            private ScheduledTask(Runnable runnable) { this.runnable = runnable; }
        }
    }

    private static final class RuntimeSource implements QuestRuntime {
        private Consumer<ProjectionUpdate> subscriber = ignored -> {};
        private final java.util.NavigableMap<UUID, PlayerProjection> cached = new java.util.TreeMap<>();
        private int cachedPlayerPageCalls;
        private int largestRequestedPage;
        private int largestVisitedPage;

        @Override public PlayerProjection projection(UUID playerId) { return emptyProjection(); }
        @Override public Optional<PlayerProjection> cachedProjection(UUID playerId) {
            return Optional.ofNullable(cached.get(playerId));
        }
        @Override public List<UUID> cachedPlayerIdsAfter(UUID afterExclusive, int limit) {
            cachedPlayerPageCalls++;
            largestRequestedPage = Math.max(largestRequestedPage, limit);
            java.util.NavigableMap<UUID, PlayerProjection> tail = afterExclusive == null ? cached : cached.tailMap(afterExclusive, false);
            List<UUID> page = new ArrayList<>(limit);
            int visited = 0;
            for (UUID playerId : tail.keySet()) {
                largestVisitedPage = Math.max(largestVisitedPage, ++visited);
                page.add(playerId);
                if (page.size() == limit) break;
            }
            return List.copyOf(page);
        }
        @Override public Optional<String> objectiveLine(UUID playerId, String questAlias, String objectiveAlias) {
            return Optional.empty();
        }
        @Override public Optional<String> cachedObjectiveLine(UUID playerId, String questAlias, String objectiveAlias) {
            return Optional.empty();
        }
        @Override public Registration subscribe(Consumer<ProjectionUpdate> consumer) {
            subscriber = consumer;
            return () -> subscriber = ignored -> {};
        }
        void publish(ProjectionUpdate update) { subscriber.accept(update); }
        void cache(UUID playerId, PlayerProjection projection) { cached.put(playerId, projection); }
        void removeCache(UUID playerId) { cached.remove(playerId); }
    }

}
