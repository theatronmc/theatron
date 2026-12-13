package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.ListenerRegistry;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.quest.QuestRuntime;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.title.Title;
import org.bukkit.Bukkit;
import org.bukkit.Particle;
import org.bukkit.Sound;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;

/** Renders live Quest lifecycle transitions without becoming a Quest-state authority. */
final class QuestPresentationRuntime implements Listener, AutoCloseable {
    static final int WORK_BATCH_SIZE = 8;
    private static final Title.Times TITLE_TIMES = Title.Times.times(
        Duration.ofMillis(500), Duration.ofSeconds(3), Duration.ofMillis(500));
    private static final Component START_TITLE = Component.text("Missione iniziata", NamedTextColor.GOLD);
    private static final Component COMPLETE_TITLE = Component.text("Missione conclusa", NamedTextColor.GREEN);

    private final PlayerPresentation presentation;
    private final QuestSidebar sidebar;
    private final QuestBossBar bossBar = new QuestBossBar();
    private final WorkQueue workQueue;
    private final Registration subscription;
    private final Registration listenerRegistration;
    private final QuestRuntime quests;
    private final AtomicBoolean open = new AtomicBoolean(true);
    private final Map<UUID, PendingPresentation> pendingPlayers = new HashMap<>();
    private final Map<UUID, Session> sessions = new HashMap<>();
    private final WorkQueue.Owner queueOwner = new WorkQueue.Owner();
    private final Consumer<UUID> offlineObserved;
    private UUID censusCursor;

    QuestPresentationRuntime(QuestRuntime quests, MainThread mainThread) {
        this(quests, mainThread, new BukkitPlayerPresentation(), new QuestSidebar(), null, new WorkQueue(mainThread));
    }

    QuestPresentationRuntime(QuestRuntime quests, MainThread mainThread, ListenerRegistry listeners) {
        this(quests, mainThread, listeners, new WorkQueue(mainThread));
    }

    QuestPresentationRuntime(QuestRuntime quests, MainThread mainThread, ListenerRegistry listeners, WorkQueue workQueue) {
        this(quests, mainThread, new BukkitPlayerPresentation(), new QuestSidebar(), listeners, workQueue);
    }

    QuestPresentationRuntime(QuestRuntime quests, MainThread mainThread, PlayerPresentation presentation) {
        this(quests, mainThread, presentation, new QuestSidebar(), null, new WorkQueue(mainThread));
    }

    QuestPresentationRuntime(
        QuestRuntime quests, MainThread mainThread, PlayerPresentation presentation, QuestSidebar sidebar
    ) {
        this(quests, mainThread, presentation, sidebar, null, new WorkQueue(mainThread));
    }

    QuestPresentationRuntime(
        QuestRuntime quests, MainThread mainThread, PlayerPresentation presentation, QuestSidebar sidebar,
        ListenerRegistry listeners
    ) {
        this(quests, mainThread, presentation, sidebar, listeners, new WorkQueue(mainThread));
    }

    QuestPresentationRuntime(
        QuestRuntime quests, MainThread mainThread, PlayerPresentation presentation, QuestSidebar sidebar,
        ListenerRegistry listeners, WorkQueue workQueue
    ) {
        this(quests, mainThread, presentation, sidebar, listeners, workQueue, ignored -> {});
    }

    QuestPresentationRuntime(
        QuestRuntime quests, MainThread mainThread, PlayerPresentation presentation, QuestSidebar sidebar,
        ListenerRegistry listeners, WorkQueue workQueue, Consumer<UUID> offlineObserved
    ) {
        this.quests = quests;
        this.presentation = presentation;
        this.sidebar = sidebar;
        this.workQueue = workQueue;
        this.offlineObserved = offlineObserved;
        subscription = quests.subscribe(this::schedule);
        listenerRegistration = listeners == null ? () -> {} : listeners.register(this);
        workQueue.enqueue(queueOwner, this::enqueueOnlineReconstruction);
    }

    private void schedule(QuestRuntime.ProjectionUpdate update) {
        if (!open.get()) return;
        synchronized (pendingPlayers) {
            Session session = sessionFor(update.playerId());
            if (!session.open()) return;
            PendingPresentation pending = pendingPlayers.get(update.playerId());
            if (pending == null || pending.session != session || pending.inFlight) {
                PendingPresentation replacement = new PendingPresentation();
                replacement.session = session;
                if (pending != null) {
                    replacement.transitions.addAll(pending.transitions);
                    pending.transitions.clear();
                }
                pending = replacement;
                pendingPlayers.put(update.playerId(), pending);
            }
            pending.projection = update.projection();
            pending.transitions.addAll(update.transitions());
            enqueuePlayerIfNeeded(update.playerId(), pending);
        }
    }

    private void renderNext(UUID playerId) {
        PendingPlayerWork work;
        synchronized (pendingPlayers) {
            PendingPresentation pending = pendingPlayers.get(playerId);
            if (pending == null) return;
            pending.queued = false;
            pending.inFlight = true;
            work = new PendingPlayerWork(pending, pending.session, pending.projection, pending.transitions.pollFirst());
            pending.projection = null;
            if (pending.transitions.isEmpty() && pending.projection == null) pendingPlayers.remove(playerId);
        }
        try {
            if (!open.get()) return;
            if (!isCurrent(work.session())) return;
            Player player = Bukkit.getPlayer(playerId);
            if (player == null || !player.isOnline()) {
                offlineObserved.accept(playerId);
                closeSession(playerId, work.session());
                sidebar.discard(playerId);
                bossBar.discard(playerId);
                return;
            }
            if (work.projection() != null) {
                sidebar.render(player, work.projection());
                bossBar.render(player, work.projection());
            }
            if (work.transition() != null) {
                QuestRuntime.Transition transition = work.transition();
                if (transition.from() == QuestRuntime.Status.INACTIVE && transition.to() == QuestRuntime.Status.ACTIVE) {
                    show(player, START_TITLE, transition.title());
                } else if (transition.to() == QuestRuntime.Status.COMPLETED) {
                    show(player, COMPLETE_TITLE, transition.title());
                    presentation.celebrateCompletion(player);
                }
            }
        } finally {
            synchronized (pendingPlayers) {
                PendingPresentation pending = pendingPlayers.get(playerId);
                if (pending == work.pending() && isCurrent(work.session())) pending.inFlight = false;
                if (pending != null) enqueuePlayerIfNeeded(playerId, pending);
            }
        }
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPlayerJoin(PlayerJoinEvent event) {
        UUID playerId = event.getPlayer().getUniqueId();
        enqueueCached(playerId, openSession(playerId));
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onPlayerQuit(PlayerQuitEvent event) {
        UUID playerId = event.getPlayer().getUniqueId();
        closeSession(playerId, null);
        if (open.get()) workQueue.enqueue(queueOwner, () -> { sidebar.discard(playerId); bossBar.discard(playerId); });
    }

    private void enqueueOnlineReconstruction() {
        if (!open.get()) return;
        List<UUID> page = quests.cachedPlayerIdsAfter(censusCursor, 1);
        if (page.isEmpty()) return;
        UUID playerId = page.getFirst();
        censusCursor = playerId;
        enqueueCached(playerId, sessionFor(playerId));
        workQueue.enqueue(queueOwner, this::enqueueOnlineReconstruction);
    }

    private void enqueueCached(UUID playerId, Session session) {
        if (open.get()) workQueue.enqueue(queueOwner, () -> renderCached(playerId, session));
    }

    private void renderCached(UUID playerId, Session session) {
        if (!open.get() || !isCurrent(session)) return;
        Player player = Bukkit.getPlayer(playerId);
        if (player == null) {
            closeSession(playerId, session);
            sidebar.discard(playerId);
            bossBar.discard(playerId);
            return;
        }
        if (!player.isOnline()) {
            closeSession(playerId, session);
            sidebar.discard(playerId);
            bossBar.discard(playerId);
            return;
        }
        quests.cachedProjection(playerId).ifPresent(projection -> { sidebar.render(player, projection); bossBar.render(player, projection); });
    }

    private void show(Player player, Component title, String subtitle) {
        presentation.showTitle(player, title, Component.text(subtitle), TITLE_TIMES);
        presentation.playChallengeComplete(player);
    }

    @Override public void close() {
        if (!open.compareAndSet(true, false)) return;
        subscription.close();
        listenerRegistration.close();
        bossBar.close();
        synchronized (pendingPlayers) {
            pendingPlayers.clear();
            sessions.clear();
        }
        sidebar.beginCleanup();
        workQueue.cancel(queueOwner);
        workQueue.enqueue(queueOwner, this::enqueueCleanup);
    }

    private void enqueueCleanup() {
        enqueueNextCleanup();
    }

    private void enqueueNextCleanup() {
        QuestSidebar.CleanupClaim claim = sidebar.takeNextOwnedPlayer();
        if (claim == null) return;
        workQueue.enqueueFirst(queueOwner, this::enqueueNextCleanup);
        workQueue.enqueueFirst(queueOwner, () -> clear(claim));
    }

    private void clear(QuestSidebar.CleanupClaim claim) {
        UUID playerId = claim.playerId();
        try {
            Player player = Bukkit.getPlayer(playerId);
            if (player == null || !player.isOnline()) { sidebar.cleanupSucceeded(claim); return; }
            sidebar.clearTaken(player, claim);
            sidebar.cleanupSucceeded(claim);
        } catch (RuntimeException | LinkageError failure) {
            sidebar.cleanupFailed(claim);
            throw failure;
        }
    }

    private void enqueuePlayerIfNeeded(UUID playerId, PendingPresentation pending) {
        if (pending.queued) return;
        pending.queued = true;
        workQueue.enqueue(queueOwner, () -> renderNext(playerId));
    }

    private Session sessionFor(UUID playerId) {
        synchronized (pendingPlayers) {
            Session session = sessions.get(playerId);
            if (session != null) return session;
            Session opened = new Session(playerId);
            sessions.put(playerId, opened);
            return opened;
        }
    }

    private Session openSession(UUID playerId) {
        synchronized (pendingPlayers) {
            Session opened = new Session(playerId);
            sessions.put(playerId, opened);
            PendingPresentation pending = pendingPlayers.remove(playerId);
            if (pending != null) discard(pending);
            return opened;
        }
    }

    private boolean isCurrent(Session session) {
        synchronized (pendingPlayers) { return session.open() && sessions.get(session.playerId()) == session; }
    }

    private void closeSession(UUID playerId, Session expected) {
        synchronized (pendingPlayers) {
            Session session = sessions.get(playerId);
            if (session == null || (expected != null && session != expected)) return;
            session.close();
            PendingPresentation pending = pendingPlayers.remove(playerId);
            if (pending != null) discard(pending);
            workQueue.enqueue(queueOwner, () -> releaseClosedSession(playerId, session));
        }
    }

    private void releaseClosedSession(UUID playerId, Session session) {
        synchronized (pendingPlayers) {
            if (sessions.get(playerId) == session && !session.open()) sessions.remove(playerId);
        }
    }

    private static void discard(PendingPresentation pending) {
        pending.transitions.clear(); pending.projection = null; pending.queued = false; pending.inFlight = false;
    }

    int retainedSessionCount() {
        synchronized (pendingPlayers) { return sessions.size(); }
    }

    interface PlayerPresentation {
        void showTitle(Player player, Component title, Component subtitle, Title.Times times);
        void playChallengeComplete(Player player);
        void celebrateCompletion(Player player);
    }

    static final class BukkitPlayerPresentation implements PlayerPresentation {
        @Override public void showTitle(Player player, Component title, Component subtitle, Title.Times times) {
            player.showTitle(Title.title(title, subtitle, times));
        }

        @Override public void playChallengeComplete(Player player) {
            player.playSound(player.getLocation(), Sound.UI_TOAST_CHALLENGE_COMPLETE, 1.0F, 1.0F);
        }

        @Override public void celebrateCompletion(Player player) {
            player.spawnParticle(
                Particle.TOTEM_OF_UNDYING, player.getLocation().add(0.0, 1.0, 0.0), 16,
                0.35, 0.5, 0.35, 0.1);
        }
    }

    static final class WorkQueue {
        private final MainThread mainThread;
        private final Consumer<Throwable> failureReporter;
        private final ArrayDeque<Work> work = new ArrayDeque<>();
        private final Map<Owner, Integer> ownerWorkCounts = new IdentityHashMap<>();
        private boolean scheduled;
        private boolean draining;
        private int skippedTombstones;

        WorkQueue(MainThread mainThread) {
            this(mainThread, failure -> mainThread.execute(() -> propagate(failure)));
        }

        WorkQueue(MainThread mainThread, Consumer<Throwable> failureReporter) {
            this.mainThread = mainThread;
            this.failureReporter = failureReporter;
        }

        synchronized void enqueue(Owner owner, Runnable task) {
            work.addLast(new Work(owner, owner.generation, task));
            ownerWorkCounts.merge(owner, 1, Integer::sum);
            schedule();
        }

        synchronized void enqueueFirst(Owner owner, Runnable task) {
            work.addFirst(new Work(owner, owner.generation, task));
            ownerWorkCounts.merge(owner, 1, Integer::sum);
            schedule();
        }

        synchronized void cancel(Owner owner) {
            owner.generation++;
        }

        private synchronized void schedule() {
            if (scheduled || draining || work.isEmpty()) return;
            scheduled = true;
            mainThread.later(1, this::drain);
        }

        private void drain() {
            synchronized (this) {
                scheduled = false;
                draining = true;
            }
            try {
                for (int count = 0; count < WORK_BATCH_SIZE; count++) {
                    Work candidate;
                    synchronized (this) { candidate = work.pollFirst(); }
                    if (candidate == null) break;
                    synchronized (this) {
                        release(candidate.owner());
                        if (candidate.generation() != candidate.owner().generation) {
                            skippedTombstones++;
                            continue;
                        }
                    }
                    try {
                        candidate.task().run();
                    } catch (RuntimeException | LinkageError failure) {
                        failureReporter.accept(failure);
                        break;
                    }
                }
            } finally {
                synchronized (this) {
                    draining = false;
                    schedule();
                }
            }
        }

        private void release(Owner owner) {
            int remaining = ownerWorkCounts.get(owner) - 1;
            if (remaining == 0) ownerWorkCounts.remove(owner); else ownerWorkCounts.put(owner, remaining);
        }

        synchronized int queuedWorkItems() { return work.size(); }
        synchronized int skippedTombstones() { return skippedTombstones; }
        synchronized int retainedOwnerMetadata() { return ownerWorkCounts.size(); }

        private static void propagate(Throwable failure) {
            if (failure instanceof RuntimeException runtime) throw runtime;
            if (failure instanceof LinkageError linkage) throw linkage;
            throw new IllegalStateException(failure);
        }

        static final class Owner { private long generation; }
        private record Work(Owner owner, long generation, Runnable task) {}
    }

    private static final class PendingPresentation {
        private Session session;
        private QuestRuntime.PlayerProjection projection;
        private final ArrayDeque<QuestRuntime.Transition> transitions = new ArrayDeque<>();
        private boolean queued;
        private boolean inFlight;
    }

    private record PendingPlayerWork(
        PendingPresentation pending, Session session, QuestRuntime.PlayerProjection projection, QuestRuntime.Transition transition
    ) {}

    private static final class Session {
        private final UUID playerId;
        private boolean open = true;
        private Session(UUID playerId) { this.playerId = playerId; }
        private boolean open() { return open; }
        private void close() { open = false; }
        private UUID playerId() { return playerId; }
    }
}
