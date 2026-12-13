package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import io.papermc.paper.chat.ChatRenderer;
import io.papermc.paper.event.player.AsyncChatEvent;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.scoreboard.Scoreboard;
import org.bukkit.scoreboard.Team;

/** Applies provider-resolved metadata to presentation surfaces without owning permission data. */
final class PermissionPresentationRuntime implements Listener, PermissionPresentationController {
    private static final String TEAM_PREFIX = "thp_";
    private static final int MAX_CONFLICT_DIAGNOSTICS = 256;
    private final ModuleContext context;
    private final PermissionPresentationSource provider;
    private final Map<UUID, PermissionPresentation> snapshots = new ConcurrentHashMap<>();
    private final Map<UUID, PermissionTabOwnership> tabs = new ConcurrentHashMap<>();
    private final Set<String> loggedConflicts = ConcurrentHashMap.newKeySet();
    private final Registration listenerRegistration;
    private final Registration recalculationRegistration;

    PermissionPresentationRuntime(ModuleContext context, PermissionPresentationSource provider) {
        this.context = context;
        this.provider = provider;
        this.listenerRegistration = context.listeners().register(this);
        this.recalculationRegistration = provider.onInvalidated(
            playerId -> context.mainThread().execute(() -> {
                Player player = Bukkit.getPlayer(playerId);
                if (player != null && player.isOnline()) refresh(player);
            }));
    }

    @Override public void refreshAll() {
        context.mainThread().execute(() -> Bukkit.getOnlinePlayers().forEach(this::refresh));
    }

    @Override public void refresh(Player player) {
        PermissionPresentation presentation = provider.effectivePresentation(player);
        snapshots.put(player.getUniqueId(), presentation);
        applyTab(player, presentation);
        applyNametag(player, presentation);
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onJoin(PlayerJoinEvent event) {
        context.mainThread().execute(() -> refresh(event.getPlayer()));
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onWorldChange(PlayerChangedWorldEvent event) { refresh(event.getPlayer()); }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onQuit(PlayerQuitEvent event) { clear(event.getPlayer(), true); }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onChat(AsyncChatEvent event) {
        PermissionPresentation presentation = snapshots.get(event.getPlayer().getUniqueId());
        if (presentation == null || presentation.isEmpty()) return;
        ChatRenderer previous = event.renderer();
        event.renderer((source, displayName, message, viewer) ->
            previous.render(source, presentation.decorate(displayName), message, viewer));
    }

    private void applyTab(Player player, PermissionPresentation presentation) {
        Component current = player.playerListName() == null ? Component.text(player.getName()) : player.playerListName();
        PermissionTabOwnership ownership = tabs.computeIfAbsent(
            player.getUniqueId(), ignored -> PermissionTabOwnership.capture(current));
        PermissionTabOwnership next = ownership.refresh(current, presentation);
        tabs.put(player.getUniqueId(), next);
        if (!next.relinquished()) player.playerListName(next.applied());
    }

    private void applyNametag(Player player, PermissionPresentation presentation) {
        Scoreboard scoreboard = Bukkit.getScoreboardManager().getMainScoreboard();
        Team current = scoreboard.getEntryTeam(player.getName());
        if (current != null && !current.getName().startsWith(TEAM_PREFIX)) {
            String state = player.getUniqueId() + ":" + current.getName();
            if (loggedConflicts.size() < MAX_CONFLICT_DIAGNOSTICS && loggedConflicts.add(state)) {
                context.logger().fine("Permission nametag left to existing team " + current.getName());
            }
            return;
        }
        clearConflictDiagnostics(player.getUniqueId());
        if (current != null) { current.removeEntry(player.getName()); cleanup(current); }
        if (presentation.isEmpty()) return;
        String name = TEAM_PREFIX + signature(presentation).substring(0, 12);
        Team team = scoreboard.getTeam(name);
        if (team == null) team = scoreboard.registerNewTeam(name);
        team.prefix(presentation.prefix().equals(Component.empty()) ? Component.empty() : presentation.prefix().append(Component.space()));
        team.suffix(presentation.suffix().equals(Component.empty()) ? Component.empty() : Component.space().append(presentation.suffix()));
        team.addEntry(player.getName());
    }

    private void clear(Player player, boolean forget) {
        PermissionTabOwnership ownership = tabs.get(player.getUniqueId());
        if (ownership != null && ownership.owns(player.playerListName())) {
            player.playerListName(ownership.base());
        }
        Scoreboard scoreboard = Bukkit.getScoreboardManager().getMainScoreboard();
        Team team = scoreboard.getEntryTeam(player.getName());
        if (team != null && team.getName().startsWith(TEAM_PREFIX)) { team.removeEntry(player.getName()); cleanup(team); }
        if (forget) {
            tabs.remove(player.getUniqueId()); snapshots.remove(player.getUniqueId());
            clearConflictDiagnostics(player.getUniqueId());
        }
    }

    private void clearConflictDiagnostics(UUID playerId) {
        String prefix = playerId + ":";
        loggedConflicts.removeIf(state -> state.startsWith(prefix));
    }

    private static void cleanup(Team team) { if (team.getEntries().isEmpty()) team.unregister(); }

    private static String signature(PermissionPresentation presentation) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(presentation.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }

    @Override public void close() {
        recalculationRegistration.close();
        listenerRegistration.close();
        Bukkit.getOnlinePlayers().forEach(player -> clear(player, true));
        snapshots.clear(); tabs.clear(); loggedConflicts.clear();
    }
}
