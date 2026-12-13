package com.apeyron.theatron.plugin.update;

import com.apeyron.theatron.plugin.link.Frames;
import com.apeyron.theatron.plugin.link.TheatronHttp;
import com.apeyron.theatron.plugin.ui.Branding;
import com.apeyron.theatron.plugin.ui.OpsNotice;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.logger.slf4j.ComponentLogger;

import org.bukkit.Bukkit;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.plugin.Plugin;

import java.io.File;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Keeps the plugin's OWN jar current (sprint 20, ADR-0039): the engine resolves the newest
 * compatible build and puts it on {@code link.ready} / pushes it as {@code plugin.update}; this,
 * off the main thread and by default, downloads it, verifies its SHA-256, and STAGES it in the
 * server's update-folder — never a hot-swap, never an in-place overwrite. Paper applies it on the
 * next restart.
 *
 * <h2>Auto-stage, never auto-apply</h2>
 *
 * <p>A running JVM cannot reload its own jar, and overwriting the live jar is unsafe (file-locked on
 * Windows, a partial write corrupts the only copy). So the verified bytes go into
 * {@link org.bukkit.Server#getUpdateFolderFile()} — resolved from the API, honouring
 * {@code bukkit.yml settings.update-folder}, NEVER a hardcoded {@code plugins/update/} — named with
 * the running jar's own filename, which is what Paper's built-in swap-on-start matches on.
 *
 * <h2>Opt-out</h2>
 *
 * <p>{@code auto-update: true} (config, default) stages automatically. With it OFF the updater only
 * NOTIFIES (console, ops-on-join, {@code /theatron version}) and stages nothing; there is no
 * {@code /theatron update} — turning auto-update back on is the apply path.
 *
 * <h2>Threading (ADR-0012)</h2>
 *
 * <p>{@link #onUpdate} is called on a network thread; the download/hash/write run on this class's own
 * daemon executor, never the main thread. The join notice reads cached state only.
 */
public final class SelfUpdater implements Listener {

    private static final Duration REQUEST_TIMEOUT = Duration.ofMinutes(5);
    private static final String WORK_DIR = ".theatron-update";

    private final Plugin plugin;
    private final Logger log;
    private final ComponentLogger out;
    /** The running jar file ({@code plugin.getFile()}) — the staged jar takes its exact name. */
    private final File runningJar;
    private final HttpClient http;
    private final java.util.concurrent.ExecutorService io;

    /** Cached resolution, read by {@code /theatron version} and the join notice. Volatile: written off-thread. */
    private volatile String availableVersion = null;
    private volatile String stagedVersion = null;
    private volatile boolean mandatory = false;
    /**
     * The auto-update flag, cached in a volatile so the network-thread resolution never reads Bukkit's
     * non-synchronized {@code FileConfiguration} off the main thread. Seeded from config at construction
     * (on the main thread, in onEnable) and updated by {@code /theatron autoupdate}, which also persists.
     */
    private volatile boolean autoUpdate;
    /** The last version we logged an "update available" line for — dedups the notify-only branch across reconnects. */
    private volatile String lastNotifiedVersion = null;

    public SelfUpdater(Plugin plugin, ComponentLogger out, File runningJar) {
        this.plugin = plugin;
        this.log = plugin.getLogger();
        this.out = out;
        this.runningJar = runningJar;
        this.autoUpdate = plugin.getConfig().getBoolean("auto-update", true);
        // A MULTI-thread pool, not a single thread: it is also the HttpClient's executor, and the
        // blocking `http.send` in stage() would deadlock a single-thread pool against its own response
        // stages (the hazard TheatronHttp's javadoc spells out, and Provisioner avoids the same way).
        this.io = Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "theatron-self-update");
            t.setDaemon(true);
            return t;
        });
        this.http = TheatronHttp.newClient(this.io);
    }

    public boolean isAutoUpdate() {
        return autoUpdate;
    }

    /** Flip the opt-out and persist it. Turning it ON makes the NEXT resolution (push/reconnect) stage. */
    public void setAutoUpdate(boolean on) {
        this.autoUpdate = on;
        plugin.getConfig().set("auto-update", on);
        plugin.saveConfig();
    }

    public String installedVersion() {
        return plugin.getPluginMeta().getVersion();
    }

    public String availableVersion() {
        return availableVersion;
    }

    public String stagedVersion() {
        return stagedVersion;
    }

    public boolean isMandatory() {
        return mandatory;
    }

    /**
     * Consume the resolved {@code pluginUpdate} from a link.ready or plugin.update notice. Records the
     * available version for the surfaces, then either stages (auto-update on) or only notifies. A
     * {@code null} update, or one that is not newer than what is installed, is a quiet no-op.
     */
    public void onUpdate(Frames.PluginUpdate update) {
        onUpdate(update, ignored -> {});
    }

    /**
     * Prepare the kernel half of one coordinated release. The callback is true only when the
     * matching kernel is already running or its verified replacement is staged; false means the
     * caller must not install the release's module manifest.
     */
    public void onUpdate(Frames.PluginUpdate update, Consumer<Boolean> readyForManifest) {
        if (update == null || !update.available() || update.latestVersion() == null) {
            availableVersion = null;
            mandatory = false;
            readyForManifest.accept(true);
            return;
        }
        availableVersion = update.latestVersion();
        mandatory = update.mandatory();

        if (!isAutoUpdate()) {
            // Notify-only: say what is available, stage nothing (ADR-0039 point 3). Dedup by version so
            // a flapping link (reconnects re-deliver link.ready) does not reprint the same banner.
            if (!update.latestVersion().equals(lastNotifiedVersion)) {
                lastNotifiedVersion = update.latestVersion();
                out.info(Branding.hint("Update available: " + installedVersion() + " → "
                    + update.latestVersion() + (update.mandatory() ? " (required)" : "")
                    + ". Auto-update is off — run /theatron autoupdate on to stage it, then restart."));
            }
            readyForManifest.accept(false);
            return;
        }
        // Stage off-thread; a checksum mismatch aborts and stages nothing.
        io.execute(() -> readyForManifest.accept(stage(update)));
    }

    private boolean stage(Frames.PluginUpdate update) {
        try {
            File updateFolder = Bukkit.getUpdateFolderFile();
            Path target = new File(updateFolder, runningJar.getName()).toPath();

            // Idempotent: a reconnect must not re-download an already-staged target version.
            if (Files.exists(target)
                && VerifiedDownload.sha256Of(target).equalsIgnoreCase(update.jarSha256())) {
                stagedVersion = update.latestVersion();
                return true;
            }

            Path work = new File(updateFolder, WORK_DIR).toPath();
            Path part = work.resolve(runningJar.getName() + ".part");
            HttpRequest request = HttpRequest.newBuilder(URI.create(update.jarUrl()))
                .timeout(REQUEST_TIMEOUT)
                .GET()
                .build();

            if (!VerifiedDownload.fetch(http, request, part, update.jarSha256())) {
                log.warning("[Theatron] Update to " + update.latestVersion()
                    + " was not staged — the download failed or its SHA-256 did not match. "
                    + "The server runs unchanged.");
                return false;
            }

            Files.createDirectories(target.getParent());
            // The running jar is NEVER touched; this writes the update-folder copy Paper swaps in at
            // the next start. Replace an older staged copy if one is there.
            Files.move(part, target, StandardCopyOption.REPLACE_EXISTING);
            stagedVersion = update.latestVersion();

            return true;
        } catch (Exception e) {
            // Fail-closed and fail-silent to the operator: an update that cannot stage must never
            // disturb a running server.
            log.log(Level.WARNING, "[Theatron] Staging the plugin update failed; the server is "
                + "unaffected and runs the current version.", e);
            return false;
        }
    }

    /** Finalize or undo the kernel stage after the required module/provider batch has resolved. */
    public java.util.concurrent.CompletableFuture<Void> completeCoordinatedUpdate(Frames.PluginUpdate update, boolean manifestSucceeded) {
        return java.util.concurrent.CompletableFuture.runAsync(() -> finishCoordinatedUpdate(update, manifestSucceeded), io);
    }

    private void finishCoordinatedUpdate(Frames.PluginUpdate update, boolean manifestSucceeded) {
        if (update == null || !update.available() || update.latestVersion() == null || !isAutoUpdate()) return;
        if (!manifestSucceeded) {
            try {
                Path target = new File(Bukkit.getUpdateFolderFile(), runningJar.getName()).toPath();
                if (Files.exists(target)
                    && VerifiedDownload.sha256Of(target).equalsIgnoreCase(update.jarSha256())) {
                    Files.delete(target);
                }
                stagedVersion = null;
                log.warning("[Theatron] Kernel " + update.latestVersion()
                    + " unstaged because its required artifact batch did not complete.");
            } catch (Exception e) {
                log.log(Level.SEVERE, "[Theatron] Could not undo the coordinated kernel stage; "
                    + "do not restart until the update folder is inspected.", e);
            }
            return;
        }
        out.info(Branding.ok("Staged coordinated update " + installedVersion() + " → "
            + update.latestVersion() + (update.mandatory() ? " (required)" : "")
            + " — restart to apply."));
        OpsNotice.toOnlineAdmins(plugin, Branding.ok(
            "Coordinated update " + update.latestVersion() + " is ready. Restart the server to apply it."));
    }

    /**
     * A one-line ops notice on join for {@code theatron.admin}, from the CACHED result — never
     * re-resolved per join. Silent when there is nothing to say.
     */
    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        if (!event.getPlayer().hasPermission("theatron.admin")) return;
        String staged = stagedVersion;
        String available = availableVersion;
        if (staged != null) {
            event.getPlayer().sendMessage(Branding.bannerLine().append(Component.text(
                "  update " + staged + " staged — restart to apply.", NamedTextColor.GRAY)));
        } else if (available != null) {
            event.getPlayer().sendMessage(Branding.bannerLine().append(Component.text(
                "  update " + available + " available — run /theatron autoupdate on.",
                NamedTextColor.GRAY)));
        }
    }

    public void shutdown() {
        io.shutdownNow();
    }
}
