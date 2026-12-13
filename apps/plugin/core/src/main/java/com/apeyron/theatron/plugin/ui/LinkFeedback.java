package com.apeyron.theatron.plugin.ui;

import com.apeyron.theatron.plugin.link.LinkClient;
import com.apeyron.theatron.plugin.provider.ProviderResolution;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.logger.slf4j.ComponentLogger;

import org.bukkit.entity.Player;
import org.bukkit.plugin.Plugin;
import org.bukkit.scheduler.BukkitTask;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.function.Supplier;

/**
 * Turns a {@link LinkClient} state change into a message the person who ran
 * {@code /theatron link} sees — exactly once.
 *
 * <h2>Why a one-shot, and why that is the whole design</h2>
 *
 * The command fires a connection and returns; the outcome arrives seconds later on a network
 * thread, with no {@code CommandSender} in scope any more. This is armed by the command with
 * only the sender's <b>identity</b> (a {@link UUID}, or a marker for the console — never a
 * captured sender reference held across a round trip), reports the first terminal outcome
 * after arming, and disarms.
 *
 * <p><b>One-shot is the invariant.</b> The link reconnects on its own for the life of the
 * server; without the one-shot, a reconnect three hours later would print "✔ Connected"
 * into someone's chat out of nowhere. Running {@code link} again re-arms and cancels the
 * previous arming, so there is exactly one outcome per command.
 *
 * <h2>Threading</h2>
 *
 * {@link #onState} is called off the main thread (the {@link LinkClient.StateListener}
 * contract). Every message this sends to a {@link Player} therefore hops through the scheduler
 * and re-resolves the player by id — messaging a player who logged out during the handshake is
 * an exception on the main thread. Console output goes through {@link ComponentLogger}, which is safe from any
 * thread, but is scheduled alongside the player path so the two never interleave oddly.
 */
public final class LinkFeedback implements LinkClient.StateListener {

    /** How long to wait for a terminal outcome before telling the operator to check status. */
    private static final long TIMEOUT_TICKS = 20L * 20L; // 20 seconds
    /** How often the "Connecting…" progress line ticks while the handshake is in flight. */
    private static final long TICK_TICKS = 3L * 20L;     // every 3 seconds

    private final Plugin plugin;
    private final ComponentLogger console;
    private final Supplier<String> engineUrl;
    private final Supplier<String> npcSummary;
    private final Supplier<String> mapSummary;

    // ---- arming state, guarded by `this` ----
    private boolean armed;
    private UUID target;            // the player to answer, or null for the console
    private boolean consoleTarget;
    private int tick;               // advances the "Connettendo…" dots
    private BukkitTask timeout;
    private BukkitTask ticker;

    public LinkFeedback(
        Plugin plugin,
        ComponentLogger console,
        Supplier<String> engineUrl,
        Supplier<String> npcSummary,
        Supplier<String> mapSummary
    ) {
        this.plugin = plugin;
        this.console = console;
        this.engineUrl = engineUrl;
        this.npcSummary = npcSummary;
        this.mapSummary = mapSummary;
    }

    // ---- arming (called on the main thread, from the command) ------------

    /** Arm to answer a player by id. */
    public void armFor(UUID playerId) {
        arm(playerId, false);
    }

    /** Arm to answer the console. */
    public void armForConsole() {
        arm(null, true);
    }

    private void arm(UUID id, boolean console) {
        BukkitTask oldTimeout;
        BukkitTask oldTicker;
        synchronized (this) {
            this.target = id;
            this.consoleTarget = console;
            this.armed = true;
            this.tick = 0;
            oldTimeout = this.timeout;
            oldTicker = this.ticker;
            // Both run on the main thread; safe to schedule from here (the command is on it too).
            // The ticker prints "Connecting…" every 3s so the wait feels alive; the timeout is
            // the backstop that ends it if no outcome ever lands.
            this.timeout = plugin.getServer().getScheduler()
                .runTaskLater(plugin, this::onTimeout, TIMEOUT_TICKS);
            this.ticker = plugin.getServer().getScheduler()
                .runTaskTimer(plugin, this::onTick, TICK_TICKS, TICK_TICKS);
        }
        if (oldTimeout != null) oldTimeout.cancel();
        if (oldTicker != null) oldTicker.cancel();
    }

    /**
     * Drop any pending arming without reporting — used by {@code /theatron unlink}, which stops
     * the link deliberately, so a leftover progress ticker or timeout must not fire after it.
     */
    public void cancel() {
        BukkitTask oldTimeout;
        BukkitTask oldTicker;
        synchronized (this) {
            this.armed = false;
            oldTimeout = this.timeout;
            oldTicker = this.ticker;
            this.timeout = null;
            this.ticker = null;
        }
        if (oldTimeout != null) oldTimeout.cancel();
        if (oldTicker != null) oldTicker.cancel();
    }

    // ---- the state listener (called OFF the main thread) -----------------

    @Override
    public void onState(LinkClient.State state, String lastError, String serverName) {
        switch (state) {
            case LINKED -> {
                // A linked socket is only transport readiness. The armed command completes after
                // plan resolution and provider provisioning have produced a trustworthy summary.
            }
            case STOPPED -> {
                if (claimTerminal()) deliver(failure(lastError), true);
            }
            // RETRYING / CONNECTING are the in-flight states the "Connecting…" ticker already
            // covers, so nothing is announced here — no more yellow "not up yet" line. The wait
            // ends after installation validation, on STOPPED, or at the timeout.
            case RETRYING, CONNECTING, NOT_CONFIGURED -> { /* in flight; the ticker speaks */ }
        }
    }

    public void completeInstallation(
        String serverName,
        String installationState,
        List<ProviderResolution> providers
    ) {
        if (claimTerminal()) deliver(success(serverName, installationState, providers), true);
    }

    private void onTimeout() {
        if (claimTerminal()) {
            deliver(List.of(Branding.hint(
                "Still connecting. Run /theatron status in a few seconds to check.")), false);
        }
    }

    /**
     * The progress tick, on the main thread. Prints "Connecting" with a growing run of dots so
     * the line reads as motion, not a stuck repeat. A no-op once a terminal outcome has claimed.
     */
    private void onTick() {
        final UUID id;
        final boolean toConsole;
        final String line;
        synchronized (this) {
            if (!armed) return;
            id = target;
            toConsole = consoleTarget;
            line = "Connecting" + ".".repeat((tick % 3) + 1);
            tick++;
        }
        Component message = Branding.progress(line);
        // Already on the main thread (Bukkit timer), so touch the player directly.
        if (toConsole) {
            console.info(message);
            return;
        }
        Player player = id == null ? null : plugin.getServer().getPlayer(id);
        if (player != null && player.isOnline()) player.sendMessage(message);
    }

    /**
     * Claim the single terminal outcome. Returns true for exactly one caller — the first of
     * {@code LINKED}, {@code STOPPED} or the timeout to arrive after arming — and disarms in the
     * same breath so a later one is a no-op. This is what makes "exactly one outcome" hold under
     * the race between a network thread and the timeout task.
     */
    private synchronized boolean claimTerminal() {
        if (!armed) return false;
        armed = false;
        if (timeout != null) {
            timeout.cancel();
            timeout = null;
        }
        if (ticker != null) {
            ticker.cancel();
            ticker = null;
        }
        return true;
    }

    // ---- delivery --------------------------------------------------------

    private void deliver(List<Component> lines, boolean mirrorConsoleWhenPlayer) {
        final UUID id;
        final boolean toConsole;
        synchronized (this) {
            id = target;
            toConsole = consoleTarget;
        }
        plugin.getServer().getScheduler().runTask(plugin, () -> {
            if (toConsole) {
                lines.forEach(console::info);
                return;
            }
            Player player = id == null ? null : plugin.getServer().getPlayer(id);
            if (player != null && player.isOnline()) {
                lines.forEach(player::sendMessage);
                // The success/failure of an install is worth having in the log too, and if the
                // player has logged out mid-handshake this is the only place it can still land.
                if (mirrorConsoleWhenPlayer) lines.forEach(console::info);
            } else {
                lines.forEach(console::info);
            }
        });
    }

    // ---- message content -------------------------------------------------

    private List<Component> success(
        String serverName,
        String installationState,
        List<ProviderResolution> providers
    ) {
        return successMessages(
            serverName,
            engineUrl.get(),
            npcSummary.get(),
            mapSummary.get(),
            installationState,
            providers);
    }

    static List<Component> successMessages(
        String serverName,
        String engineUrl,
        String npcSummary,
        String mapSummary
    ) {
        return successMessages(serverName, engineUrl, npcSummary, mapSummary, "ready", List.of());
    }

    static List<Component> successMessages(
        String serverName,
        String engineUrl,
        String npcSummary,
        String mapSummary,
        String installationState,
        List<ProviderResolution> providers
    ) {
        List<Component> out = new ArrayList<>();
        out.add(Branding.ok("Connected to Theatron"));
        out.add(Branding.kv("Server", serverName));
        out.add(Branding.kv("Engine", engineUrl));
        out.add(Branding.kv("NPC", npcSummary));
        out.add(Branding.kv("Map", mapSummary));
        out.add(Branding.hint("Your dashboard now reads this server online."));
        out.addAll(ProviderPresentation.linkSummary(installationState, providers));
        return out;
    }

    private List<Component> failure(String lastError) {
        return failureMessages(lastError);
    }

    static List<Component> failureMessages(String lastError) {
        List<Component> out = new ArrayList<>();
        out.add(Branding.fail("Couldn't connect to Theatron"));
        String reason = lastError == null ? "" : lastError.toLowerCase(Locale.ROOT);
        if (reason.contains("reject") || reason.contains("license") || reason.contains("credential")) {
            // The actionable move, not just the diagnosis (ADR-0016: the console is a UI).
            out.add(Branding.hint(
                "That key was refused. Create this server in your dashboard, copy the key it "
                    + "shows, and run /theatron link <key> again."));
        } else {
            out.add(Branding.kv(
                "Reason", lastError == null ? "The engine could not be reached." : lastError));
            out.add(Branding.hint("Run /theatron status once that's sorted."));
        }
        return out;
    }
}
