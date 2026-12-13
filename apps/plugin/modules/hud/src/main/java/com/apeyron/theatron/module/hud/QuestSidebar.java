package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.quest.QuestSidebarFormat;
import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.protocol.score.ScoreFormat;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerDisplayScoreboard;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerResetScore;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerScoreboardObjective;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerUpdateScore;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.format.TextDecoration;
import net.kyori.adventure.text.format.TextColor;
import org.bukkit.entity.Player;

/** Player-local renderer for the active Quest's native sidebar. */
final class QuestSidebar {
    static final String OBJECTIVE_NAME = "theatron_quest";
    private static final int MAX_LINES = 15;
    private static final int SIDEBAR_DISPLAY_SLOT = 1;

    private final Transport transport;
    private final Map<UUID, State> states = new HashMap<>();
    /**
     * Objective names are client-global, so remember ownership before CREATE can partially succeed.
     * A partial render has no reliable {@link State}, but it still needs a REMOVE during replacement.
     */
    private final Map<UUID, Ownership> ownedObjectives = new HashMap<>();
    private Ownership cleanupHead;
    private Ownership cleanupTail;
    private int cleanupQueueSize;
    private int cleanupPassRemaining;

    QuestSidebar() {
        this(new PacketEventsTransport());
    }

    QuestSidebar(Transport transport) {
        this.transport = transport;
    }

    void render(Player player, QuestRuntime.PlayerProjection projection) {
        UUID playerId = player.getUniqueId();
        if (!player.isOnline()) {
            discard(playerId);
            return;
        }

        State previous = states.get(playerId);
        if (previous != null && projection.revision() <= previous.revision()) return;
        RenderedSidebar next = sidebar(projection).orElse(null);
        if (previous == null && ownedObjectives.containsKey(playerId)) {
            if (next != null) reconcilePartial(player, next);
            else remove(player);
        } else if (previous == null || previous.sidebar() == null) {
            if (next != null) create(player, next);
        } else if (next == null) {
            remove(player);
        } else {
            update(player, previous.sidebar(), next);
        }
        states.put(playerId, new State(projection.revision(), next));
    }

    void clear(Player player) {
        UUID playerId = player.getUniqueId();
        states.remove(playerId);
        Ownership owned = ownedObjectives.get(playerId);
        if (player.isOnline() && owned != null) transport.remove(player);
        release(playerId, owned);
    }

    /** Removes an objective already claimed by {@link #takeNextOwnedPlayer()}, if it is still current. */
    void clearTaken(Player player, CleanupClaim claim) {
        UUID playerId = player.getUniqueId();
        if (!current(claim)) return;
        states.remove(playerId);
        if (player.isOnline()) transport.remove(player);
    }

    void discard(UUID playerId) {
        states.remove(playerId);
        release(playerId, ownedObjectives.get(playerId));
    }

    void discardAll() {
        states.clear();
        ownedObjectives.clear();
        cleanupHead = null;
        cleanupTail = null;
        cleanupQueueSize = 0;
        cleanupPassRemaining = 0;
    }

    /** Starts one bounded cleanup pass; failures are requeued only for a later pass. */
    void beginCleanup() { cleanupPassRemaining = cleanupQueueSize; }

    CleanupClaim takeNextOwnedPlayer() {
        if (cleanupPassRemaining == 0 || cleanupHead == null) return null;
        cleanupPassRemaining--;
        Ownership owned = cleanupHead;
        unlink(owned);
        return new CleanupClaim(owned);
    }

    void cleanupSucceeded(CleanupClaim claim) {
        if (current(claim)) release(claim.playerId(), claim.ownership);
    }

    void cleanupFailed(CleanupClaim claim) {
        if (current(claim)) append(claim.ownership);
    }

    private void create(Player player, RenderedSidebar sidebar) {
        UUID playerId = player.getUniqueId();
        claim(playerId);
        transport.create(player, sidebar.title());
        transport.display(player);
        for (int index = 0; index < sidebar.lines().size(); index++) {
            transport.updateLine(player, entryId(index), sidebar.lines().get(index), score(index));
        }
    }

    private void reconcilePartial(Player player, RenderedSidebar sidebar) {
        transport.remove(player);
        create(player, sidebar);
    }

    private void remove(Player player) {
        transport.remove(player);
        UUID playerId = player.getUniqueId();
        release(playerId, ownedObjectives.get(playerId));
    }

    private void claim(UUID playerId) {
        release(playerId, ownedObjectives.get(playerId));
        Ownership owned = new Ownership(playerId);
        ownedObjectives.put(playerId, owned);
        append(owned);
    }

    private boolean current(CleanupClaim claim) {
        return ownedObjectives.get(claim.playerId()) == claim.ownership;
    }

    private void release(UUID playerId, Ownership owned) {
        if (owned == null || ownedObjectives.get(playerId) != owned) return;
        ownedObjectives.remove(playerId);
        unlink(owned);
    }

    private void append(Ownership owned) {
        if (owned.queued) return;
        owned.previous = cleanupTail;
        owned.next = null;
        if (cleanupTail == null) cleanupHead = owned; else cleanupTail.next = owned;
        cleanupTail = owned;
        owned.queued = true;
        cleanupQueueSize++;
    }

    private void unlink(Ownership owned) {
        if (!owned.queued) return;
        if (owned.previous == null) cleanupHead = owned.next; else owned.previous.next = owned.next;
        if (owned.next == null) cleanupTail = owned.previous; else owned.next.previous = owned.previous;
        owned.previous = null;
        owned.next = null;
        owned.queued = false;
        cleanupQueueSize--;
    }

    static final class CleanupClaim {
        private final Ownership ownership;
        private CleanupClaim(Ownership ownership) { this.ownership = ownership; }
        UUID playerId() { return ownership.playerId; }
    }

    private static final class Ownership {
        private final UUID playerId;
        private Ownership previous;
        private Ownership next;
        private boolean queued;
        private Ownership(UUID playerId) { this.playerId = playerId; }
    }

    private void update(Player player, RenderedSidebar previous, RenderedSidebar next) {
        if (!previous.title().equals(next.title())) transport.updateTitle(player, next.title());
        int unchanged = Math.min(previous.lines().size(), next.lines().size());
        for (int index = 0; index < unchanged; index++) {
            if (!previous.lines().get(index).equals(next.lines().get(index))) {
                transport.updateLine(player, entryId(index), next.lines().get(index), score(index));
            }
        }
        for (int index = unchanged; index < next.lines().size(); index++) {
            transport.updateLine(player, entryId(index), next.lines().get(index), score(index));
        }
        for (int index = next.lines().size(); index < previous.lines().size(); index++) {
            transport.resetLine(player, entryId(index));
        }
    }

    private static Optional<RenderedSidebar> sidebar(QuestRuntime.PlayerProjection projection) {
        return projection.trackedQuest()
            .filter(quest -> quest.status() == QuestRuntime.Status.ACTIVE)
            .map(quest -> {
                List<Component> lines = new ArrayList<>();
                QuestSidebarFormat format = quest.sidebarFormat();
                int count = quest.objectives().size();
                if (count > 0 || quest.completionDisplay().isPresent()) {
                    for (int gap = 0; gap < format.titleGap(); gap++) lines.add(Component.empty());
                }
                int fullRows = format.titleGap() + count + Math.max(0, count - 1) * format.objectiveGap();
                int visible = fullRows <= MAX_LINES ? count : (MAX_LINES - format.titleGap() - 1) / (1 + format.objectiveGap());
                for (int index = 0; index < visible; index++) {
                    if (index > 0) for (int gap = 0; gap < format.objectiveGap(); gap++) lines.add(Component.empty());
                    lines.add(objectiveLine(quest.objectives().get(index), format));
                }
                if (visible < count) {
                    for (int gap = 0; gap < format.objectiveGap(); gap++) lines.add(Component.empty());
                    lines.add(Component.text("… altri " + (count - visible) + " obiettivi", NamedTextColor.GRAY));
                }
                if (count == 0) quest.completionDisplay().ifPresent(display -> lines.add(activeLine(display, format.active())));
                return new RenderedSidebar(
                    styled(quest.title(), quest.sidebarFormat().title()), List.copyOf(lines));
            });
    }

    private static Component objectiveLine(QuestRuntime.ObjectiveLine objective, QuestSidebarFormat format) {
        if (objective.completed()) {
            Component completed = Component.text("✓ ", NamedTextColor.GREEN)
                .append(styled(objective.text(), format.completed()));
            return objective.automaticProgress()
                ? completed.append(styled(" · " + objective.current() + "/" + objective.target(), format.completed()))
                : completed;
        }
        if (objective.automaticProgress()) {
            return Component.text("• ", NamedTextColor.GRAY)
                .append(styled(objective.text(), format.active()))
                .append(Component.text(" · ", NamedTextColor.GRAY))
                .append(styled(objective.current() + "/" + objective.target(), format.progress()));
        }
        return activeLine(objective.text(), format.active());
    }

    private static Component activeLine(String text, QuestSidebarFormat.TextStyle style) {
        return Component.text("• ", NamedTextColor.GRAY)
            .append(styled(text, style));
    }

    static Component styled(String text, QuestSidebarFormat.TextStyle style) {
        Component result = Component.text(text, TextColor.fromHexString(style.color()));
        for (String decoration : style.decorations()) {
            result = result.decorate(switch (decoration) {
                case "bold" -> TextDecoration.BOLD;
                case "italic" -> TextDecoration.ITALIC;
                case "underline" -> TextDecoration.UNDERLINED;
                case "strikethrough" -> TextDecoration.STRIKETHROUGH;
                default -> throw new IllegalArgumentException("Unknown sidebar decoration");
            });
        }
        return result;
    }

    private static String entryId(int index) {
        return "theatron_quest_line_" + index;
    }

    private static int score(int index) {
        return MAX_LINES - index;
    }

    interface Transport {
        void create(Player player, Component title);
        void display(Player player);
        void updateTitle(Player player, Component title);
        void updateLine(Player player, String entryId, Component line, int score);
        void resetLine(Player player, String entryId);
        void remove(Player player);
    }

    static final class PacketEventsTransport implements Transport {
        private final PacketFactory packets;
        private final PacketSender sender;

        PacketEventsTransport() {
            this(new PacketEventsPacketFactory(),
                (player, packet) -> PacketEvents.getAPI().getPlayerManager().sendPacket(player, packet));
        }

        PacketEventsTransport(PacketFactory packets, PacketSender sender) {
            this.packets = packets;
            this.sender = sender;
        }

        @Override public void create(Player player, Component title) {
            send(player, packets.create(title));
        }

        @Override public void display(Player player) {
            send(player, packets.display());
        }

        @Override public void updateTitle(Player player, Component title) {
            send(player, packets.updateTitle(title));
        }

        @Override public void updateLine(Player player, String entryId, Component line, int score) {
            send(player, packets.updateLine(entryId, line, score));
        }

        @Override public void resetLine(Player player, String entryId) {
            send(player, packets.resetLine(entryId));
        }

        @Override public void remove(Player player) {
            send(player, packets.remove());
        }

        private void send(Player player, PacketWrapper<?> packet) {
            sender.send(player, packet);
        }
    }

    interface PacketFactory {
        PacketWrapper<?> create(Component title);
        PacketWrapper<?> display();
        PacketWrapper<?> updateTitle(Component title);
        PacketWrapper<?> updateLine(String entryId, Component line, int score);
        PacketWrapper<?> resetLine(String entryId);
        PacketWrapper<?> remove();
    }

    static final class PacketEventsPacketFactory implements PacketFactory {
        @Override public PacketWrapper<?> create(Component title) {
            return new WrapperPlayServerScoreboardObjective(
                OBJECTIVE_NAME, WrapperPlayServerScoreboardObjective.ObjectiveMode.CREATE, title,
                WrapperPlayServerScoreboardObjective.RenderType.INTEGER, ScoreFormat.blankScore());
        }

        @Override public PacketWrapper<?> display() {
            return new WrapperPlayServerDisplayScoreboard(SIDEBAR_DISPLAY_SLOT, OBJECTIVE_NAME);
        }

        @Override public PacketWrapper<?> updateTitle(Component title) {
            return new WrapperPlayServerScoreboardObjective(
                OBJECTIVE_NAME, WrapperPlayServerScoreboardObjective.ObjectiveMode.UPDATE, title,
                WrapperPlayServerScoreboardObjective.RenderType.INTEGER, ScoreFormat.blankScore());
        }

        @Override public PacketWrapper<?> updateLine(String entryId, Component line, int score) {
            return new WrapperPlayServerUpdateScore(
                entryId, WrapperPlayServerUpdateScore.Action.CREATE_OR_UPDATE_ITEM, OBJECTIVE_NAME,
                score, line, ScoreFormat.blankScore());
        }

        @Override public PacketWrapper<?> resetLine(String entryId) {
            return new WrapperPlayServerResetScore(entryId, OBJECTIVE_NAME);
        }

        @Override public PacketWrapper<?> remove() {
            return new WrapperPlayServerScoreboardObjective(
                OBJECTIVE_NAME, WrapperPlayServerScoreboardObjective.ObjectiveMode.REMOVE, Component.empty(),
                WrapperPlayServerScoreboardObjective.RenderType.INTEGER, ScoreFormat.blankScore());
        }
    }

    interface PacketSender {
        void send(Player player, PacketWrapper<?> packet);
    }

    private record State(long revision, RenderedSidebar sidebar) {}
    private record RenderedSidebar(Component title, List<Component> lines) {}
}
