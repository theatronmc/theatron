package com.apeyron.theatron.module.map;

import com.apeyron.theatron.api.Capability;
import java.nio.file.Path;
import java.util.List;

/**
 * Theatron's whole view of the {@code map} capability: a top-down terrain map for a world, read
 * from a third-party live-map provider and normalised into Theatron's own format (ADR-0028).
 *
 * <p>This is the port. Exactly one class in this plugin — {@link DynmapMapProvider} — is allowed
 * to import an {@code org.dynmap.*} type and implement this; everything else holds the interface
 * and cannot tell what is behind it. That restriction is the ADR-0017 guarantee, and here it is
 * load-bearing twice: it also keeps the engine and the web from ever seeing a Dynmap concept, so a
 * dependency that lags a Paper release can never break the web.
 *
 * <h2>Provider-owned terrain and controls</h2>
 *
 * <p>There is no {@code apply(...)} because Theatron does not author terrain. It reads provider-owned
 * tiles and exposes a small typed control surface for render jobs and provider policy; raw provider
 * commands never leave the adapter.
 *
 * <h2>Threading</h2>
 *
 * <p>{@link #tilesDir}, {@link #readTile} and {@link #manifest} touch the disk and MUST be called
 * off the main thread (ADR-0012). {@link #triggerRender} calls the provider's async render queue and
 * returns immediately, so it is safe from either thread; call it from the main thread after an edit.
 */
public interface MapProvider {
    enum RenderJobState { IDLE, RUNNING, UNKNOWN }
    enum RenderCapability { FULL_RENDER_START, FULL_RENDER_RESUME, WORLD_RENDER_CANCEL }
    enum RenderingPolicyState { ACTIVE, PAUSED, UNKNOWN }
    enum RenderingPolicyCapability { RENDERING_PAUSE, RENDERING_RESUME }

    Capability<MapProvider> CAPABILITY = new Capability<>("theatron:map", MapProvider.class);

    /** False means no provider is installed; the plugin still runs, the map is simply unavailable. */
    boolean isAvailable();

    /** Human-readable, for {@code /theatron status} — e.g. {@code "Dynmap 3.7-beta-8"}. */
    String describe();

    /** The worlds this provider has a usable top-down (orthographic) map for. Empty when unavailable. */
    List<String> mappedWorlds();

    /** Whether a compatible flat Map View exists even when it has rendered no tiles yet. */
    default boolean hasMapView(String world) { return false; }

    /** Cheap coverage observation used by the catalog; must not read tile bytes. */
    default boolean hasRenderedTiles(String world) { return manifest(world) != null; }

    /** Main-thread renderability check for a canonical Bukkit world. */
    default boolean worldAvailable(String world) { return hasMapView(world); }

    /** The world's top-down map parameters, or {@code null} if it has no usable map. */
    MapManifestData manifest(String world);

    /** The directory whose tile files to watch for changes, or {@code null} if none. */
    Path tilesDir(String world);

    /**
     * Normalise one tile file into Theatron's format, or {@code null} if the file is not a native
     * tile of the top-down map (a zoom-out tile, a hash sidecar, a temp file, another map's tile).
     */
    MapTileData readTile(String world, Path file);

    /**
     * Resolve a changed provider tile to authoritative world-space bounds without reading its bytes.
     * Returns {@code null} for non-terrain sidecars and files belonging to another map.
     */
    default MapTileChangeData tileChange(String world, Path file) { return null; }

    /** Resolve one bounded live viewport, choosing provider-owned level of detail. */
    default MapViewportData viewport(MapViewportQueryData query) { return null; }

    /** Provider-observed job state, including jobs started outside Theatron. */
    default RenderJobState renderJobState(String world) { return RenderJobState.UNKNOWN; }

    /** Operations this provider can truthfully execute for this world. */
    default List<RenderCapability> renderCapabilities(String world) { return List.of(); }

    /** Provider-wide rendering policy, including partial/inconsistent provider state. */
    default RenderingPolicyState renderingPolicyState() { return RenderingPolicyState.UNKNOWN; }

    /** Provider-wide policy operations currently available. */
    default List<RenderingPolicyCapability> renderingPolicyCapabilities() { return List.of(); }

    default boolean startFullRender(String world, boolean resume) { return false; }

    default boolean cancelRender(String world) { return false; }

    default boolean setRenderingPaused(boolean paused) { return false; }

    /**
     * Ask the provider to re-render the tiles covering a world volume — best-effort and async.
     * A no-op when the capability is unavailable.
     */
    void triggerRender(String world, int minX, int minY, int minZ, int maxX, int maxY, int maxZ);
}
