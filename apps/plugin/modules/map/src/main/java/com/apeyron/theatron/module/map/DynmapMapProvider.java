package com.apeyron.theatron.module.map;

import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import com.apeyron.theatron.api.MapViewportTransportLimits;

import org.bukkit.plugin.Plugin;
import org.bukkit.Bukkit;
import org.dynmap.DynmapCommonAPI;

/**
 * The {@code map} capability adapter over Dynmap — the ONLY class in this plugin allowed to import
 * an {@code org.dynmap.*} type (ADR-0028). It reads Dynmap's flat (top-down orthographic) tiles off
 * local disk, normalises them into Theatron's {@link MapManifestData}/{@link MapTileData} format, and
 * uses Dynmap's Java API only to nudge a bounded re-render. Everything Dynmap-shaped stops here.
 *
 * <h2>Why disk, not the {@code :8123} web server</h2>
 *
 * <p>With Dynmap's default {@code filetree} storage the tiles are ordinary files under
 * {@code <dynmap>/web/tiles/<world>/<prefix>/…}. The plugin runs in the same box and reads them
 * directly. We never contact the embedded web server — the engine may not dial into the operator's
 * machine (ADR-0010), and reading local files keeps the whole ingestion path outbound-only.
 *
 * <h2>Nothing is hardcoded</h2>
 *
 * <p>The tile size, the pixels-per-block scale, the image format and the map prefix are read from
 * Dynmap's own config (ADR-0028 rule 3), not assumed — with a loudly-logged fallback if a config
 * shape we do not recognise leaves one of them unknown.
 */
public final class DynmapMapProvider implements MapProvider {

    private static final int MAX_VIEWPORT_TILES = 256;
    /** Base64 terrain budget; transport reserves the remainder for actual JSON frame bytes. */
    private static final int MAX_VIEWPORT_BYTES = MapViewportTransportLimits.MAX_PROVIDER_TERRAIN_BYTES;
    private static final int MAX_TILE_ENCODED_BYTES = 192 * 1024;

    /** Native tile filename: {@code <tx>_<ty>.<ext>}. Zoom-out tiles ({@code z_…}) are excluded by the leading-letter guard. */
    private static final Pattern NATIVE_TILE =
        Pattern.compile("^(-?\\d+)_(-?\\d+)\\.([a-z0-9]+)$");
    private static final Pattern CHANGED_TILE =
        Pattern.compile("^(?:(z+)_)?(-?\\d+)_(-?\\d+)\\.([a-z0-9]+)$");

    private final Plugin dynmap;
    private final DynmapCommonAPI api;
    private final String version;

    private final Path tilesRoot;      // <dynmap>/web/tiles
    private final String flatPrefix;   // the top-down map's tile-dir prefix, e.g. "flat"
    private final String imageFormat;  // "jpg" | "png" | "webp"
    private final int tileSizePx;      // 128 << tilescale
    private final int blocksPerTile;   // tileSizePx / pixelsPerBlock

    private DynmapMapProvider(
        Plugin dynmap,
        DynmapCommonAPI api,
        String version,
        Path tilesRoot,
        String flatPrefix,
        String imageFormat,
        int tileSizePx,
        int blocksPerTile
    ) {
        this.dynmap = dynmap;
        this.api = api;
        this.version = version;
        this.tilesRoot = tilesRoot;
        this.flatPrefix = flatPrefix;
        this.imageFormat = imageFormat;
        this.tileSizePx = tileSizePx;
        this.blocksPerTile = blocksPerTile;
    }

    static DynmapMapProvider forTesting(
        Path tilesRoot, String flatPrefix, String imageFormat, int tileSizePx, int blocksPerTile
    ) {
        return new DynmapMapProvider(
            null, null, "test", tilesRoot, flatPrefix, imageFormat, tileSizePx, blocksPerTile);
    }

    /** Reads provider-owned configuration; the kernel invokes this only in probe preparation. */
    static DynmapConfig readConfiguration(Path dataFolder, Logger log) {
        return DynmapConfig.read(dataFolder, log);
    }

    /** Builds the adapter on the main thread from an immutable, already-prepared config. */
    static DynmapMapProvider fromPrepared(Plugin dynmap, DynmapConfig cfg) {
        DynmapCommonAPI api = (DynmapCommonAPI) dynmap;
        return new DynmapMapProvider(
            dynmap, api, dynmap.getPluginMeta().getVersion(),
            cfg.tilesRoot(), cfg.flatPrefix(), cfg.imageFormat(), cfg.tileSizePx(), cfg.blocksPerTile()
        );
    }

    Plugin selectedPluginForProbe() {
        return dynmap;
    }

    DynmapCommonAPI apiForProbe() {
        return api;
    }

    Object mapManagerForProbe() throws ReflectiveOperationException {
        return mapManager();
    }

    String mapPrefixForProbe() {
        return flatPrefix;
    }

    @Override
    public boolean isAvailable() {
        return true;
    }

    @Override
    public String describe() {
        return "Dynmap " + version;
    }

    @Override
    public List<String> mappedWorlds() {
        List<String> worlds = new ArrayList<>();
        if (!Files.isDirectory(tilesRoot)) {
            return worlds;
        }
        try (DirectoryStream<Path> ds = Files.newDirectoryStream(tilesRoot)) {
            for (Path worldDir : ds) {
                if (Files.isDirectory(worldDir.resolve(flatPrefix))) {
                    worlds.add(worldDir.getFileName().toString());
                }
            }
        } catch (IOException e) {
            // best-effort enumeration; an unreadable tiles root simply yields no worlds
        }
        return worlds;
    }

    @Override
    public boolean hasMapView(String world) {
        try {
            return hasMapPrefix(mapManager(), world, flatPrefix);
        } catch (ReflectiveOperationException | RuntimeException ignored) {
            return false;
        }
    }

    @Override
    public boolean hasRenderedTiles(String world) {
        Path root = flatDir(world);
        if (!Files.isDirectory(root)) return false;
        try (DirectoryStream<Path> groups = Files.newDirectoryStream(root)) {
            for (Path group : groups) {
                if (!Files.isDirectory(group)) continue;
                try (DirectoryStream<Path> files = Files.newDirectoryStream(group)) {
                    for (Path file : files) {
                        String name = file.getFileName().toString();
                        if (NATIVE_TILE.matcher(name).matches()
                            || name.matches("^z+_-?\\d+_-?\\d+\\.[a-z0-9]+$")) return true;
                    }
                }
            }
        } catch (IOException ignored) {
            return false;
        }
        return false;
    }

    @Override
    public boolean worldAvailable(String world) {
        return safeWorldKey(world) && Bukkit.getWorld(world) != null;
    }

    @Override
    public RenderJobState renderJobState(String world) {
        try {
            return observedRenderJobState(mapManager(), world);
        } catch (ReflectiveOperationException | RuntimeException ignored) {
            return RenderJobState.UNKNOWN;
        }
    }

    @Override
    public List<RenderCapability> renderCapabilities(String world) {
        if (!hasMapView(world)) return List.of();
        return List.of(
            RenderCapability.FULL_RENDER_START,
            RenderCapability.FULL_RENDER_RESUME,
            RenderCapability.WORLD_RENDER_CANCEL
        );
    }

    @Override
    public RenderingPolicyState renderingPolicyState() {
        return observedRenderingPolicy(
            api.getPauseFullRadiusRenders(),
            api.getPauseUpdateRenders()
        );
    }

    @Override
    public List<RenderingPolicyCapability> renderingPolicyCapabilities() {
        return switch (renderingPolicyState()) {
            case PAUSED -> List.of(RenderingPolicyCapability.RENDERING_RESUME);
            case ACTIVE -> List.of(RenderingPolicyCapability.RENDERING_PAUSE);
            default -> List.of(
                RenderingPolicyCapability.RENDERING_PAUSE,
                RenderingPolicyCapability.RENDERING_RESUME
            );
        };
    }

    @Override
    public boolean startFullRender(String world, boolean resume) {
        if (!safeWorldKey(world) || Bukkit.getWorld(world) == null) return false;
        return Bukkit.dispatchCommand(
            Bukkit.getConsoleSender(), fullRenderCommand(world, flatPrefix, resume));
    }

    @Override
    public boolean cancelRender(String world) {
        if (!safeWorldKey(world)) return false;
        return Bukkit.dispatchCommand(Bukkit.getConsoleSender(), cancelRenderCommand(world));
    }

    @Override
    public boolean setRenderingPaused(boolean paused) {
        api.setPauseFullRadiusRenders(paused);
        api.setPauseUpdateRenders(paused);
        return renderingPolicyState() == (paused
            ? RenderingPolicyState.PAUSED
            : RenderingPolicyState.ACTIVE);
    }

    private static boolean safeWorldKey(String world) {
        return world != null && world.matches("[A-Za-z0-9_.-]{1,128}");
    }

    private Object mapManager() throws ReflectiveOperationException {
        var field = dynmap.getClass().getDeclaredField("mapManager");
        field.setAccessible(true);
        Object manager = field.get(dynmap);
        if (manager == null) throw new IllegalStateException("Dynmap map manager is unavailable");
        return manager;
    }

    static boolean hasMapPrefix(Object manager, String world, String prefix)
        throws ReflectiveOperationException {
        Object configuredWorld = manager.getClass()
            .getMethod("getWorld", String.class)
            .invoke(manager, world);
        if (configuredWorld == null) return false;
        Object maps = configuredWorld.getClass().getField("maps").get(configuredWorld);
        if (!(maps instanceof Collection<?> configuredMaps)) return false;
        for (Object map : configuredMaps) {
            Object configuredPrefix = map.getClass().getMethod("getPrefix").invoke(map);
            if (prefix.equals(configuredPrefix)) return true;
        }
        return false;
    }

    static RenderJobState observedRenderJobState(Object manager, String world)
        throws ReflectiveOperationException {
        return (boolean) manager.getClass().getMethod("isRenderJobActive", String.class)
            .invoke(manager, world) ? RenderJobState.RUNNING : RenderJobState.IDLE;
    }

    static RenderingPolicyState observedRenderingPolicy(boolean fullPaused, boolean updatesPaused) {
        if (fullPaused != updatesPaused) return RenderingPolicyState.UNKNOWN;
        return fullPaused ? RenderingPolicyState.PAUSED : RenderingPolicyState.ACTIVE;
    }

    static String fullRenderCommand(String world, String prefix, boolean resume) {
        return "dynmap fullrender " + world + ":" + prefix + (resume ? " resume" : "");
    }

    static String cancelRenderCommand(String world) {
        return "dynmap cancelrender " + world;
    }

    @Override
    public MapManifestData manifest(String world) {
        Path flatDir = flatDir(world);
        if (!Files.isDirectory(flatDir)) {
            return null;
        }
        // Scan native tiles for the tx/ty extent, then convert to a world AABB via the transform.
        boolean any = false;
        int minTx = Integer.MAX_VALUE, maxTx = Integer.MIN_VALUE;
        int minTy = Integer.MAX_VALUE, maxTy = Integer.MIN_VALUE;
        try {
            for (Path file : nativeTiles(flatDir)) {
                Matcher m = NATIVE_TILE.matcher(file.getFileName().toString());
                if (!m.matches()) {
                    continue;
                }
                int tx = Integer.parseInt(m.group(1));
                int ty = Integer.parseInt(m.group(2));
                any = true;
                minTx = Math.min(minTx, tx); maxTx = Math.max(maxTx, tx);
                minTy = Math.min(minTy, ty); maxTy = Math.max(maxTy, ty);
            }
        } catch (IOException e) {
            return null;
        }
        if (!any) {
            return null;
        }
        int[] a = worldAabbForTileRange(minTx, maxTx, minTy, maxTy);
        return new MapManifestData(
            world, tileSizePx, blocksPerTile, imageFormat, List.of(0),
            a[0], a[1], a[2], a[3]
        );
    }

    @Override
    public Path tilesDir(String world) {
        return flatDir(world);
    }

    @Override
    public MapTileData readTile(String world, Path file) {
        String name = file.getFileName().toString();
        Matcher m = NATIVE_TILE.matcher(name);
        if (!m.matches()) {
            return null; // zoom-out (z_…), .hash / .new / .old sidecars, or another map's tile
        }
        if (!m.group(3).equals(imageFormat)) {
            return null;
        }
        int tx = Integer.parseInt(m.group(1));
        int ty = Integer.parseInt(m.group(2));
        byte[] bytes;
        long rev;
        try {
            bytes = Files.readAllBytes(file);
            rev = Files.getLastModifiedTime(file).toMillis();
        } catch (IOException e) {
            return null; // a sub-millisecond write-then-rename window; the next event re-emits it
        }
        int[] aabb = worldAabbForTile(tx, ty);
        return new MapTileData(
            world, 0, tx, ty,
            aabb[0], aabb[1], aabb[2], aabb[3],
            rev, Base64.getEncoder().encodeToString(bytes)
        );
    }

    @Override
    public MapTileChangeData tileChange(String world, Path file) {
        Matcher match = CHANGED_TILE.matcher(file.getFileName().toString());
        if (!match.matches() || !imageFormat.equals(match.group(4))) return null;
        int level = match.group(1) == null ? 0 : match.group(1).length();
        if (level > 12) return null;
        try {
            int scale = 1 << level;
            int tx = Integer.parseInt(match.group(2));
            int ty = Integer.parseInt(match.group(3));
            int maxTx = Math.addExact(tx, scale - 1);
            int minTy = Math.subtractExact(ty, scale - 1);
            int[] aabb = worldAabbForTileRange(tx, maxTx, minTy, ty);
            return new MapTileChangeData(world, aabb[0], aabb[1], aabb[2], aabb[3]);
        } catch (ArithmeticException | NumberFormatException ignored) {
            return null;
        }
    }

    @Override
    public MapViewportData viewport(MapViewportQueryData query) {
        if (!safeWorldKey(query.world()) || query.worldMaxX() < query.worldMinX()
            || query.worldMaxZ() < query.worldMinZ() || query.viewportWidthPx() <= 0
            || query.viewportHeightPx() <= 0) return null;

        int minTx = nativeTileX(query.worldMinX());
        int maxTx = nativeTileX(query.worldMaxX());
        int tyA = nativeTileY(query.worldMinZ());
        int tyB = nativeTileY(query.worldMaxZ());
        int minTy = Math.min(tyA, tyB);
        int maxTy = Math.max(tyA, tyB);
        double requestedBlocksPerPixel = Math.max(
            (query.worldMaxX() - query.worldMinX() + 1) / query.viewportWidthPx(),
            (query.worldMaxZ() - query.worldMinZ() + 1) / query.viewportHeightPx());
        double nativeBlocksPerPixel = (double) blocksPerTile / tileSizePx;
        int preferredLevel = Math.max(0, Math.min(12,
            (int) Math.floor(Math.log(Math.max(1.0, requestedBlocksPerPixel / nativeBlocksPerPixel))
                / Math.log(2))));
        while (tileCount(minTx, maxTx, minTy, maxTy, preferredLevel) > MAX_VIEWPORT_TILES
            && preferredLevel < 12) {
            preferredLevel++;
        }
        if (tileCount(minTx, maxTx, minTy, maxTy, preferredLevel) > MAX_VIEWPORT_TILES) {
            throw new IllegalArgumentException("viewport exceeds provider response limits");
        }
        MapViewportData providerGap = null;
        boolean candidateExceededLimits = false;
        for (int level = preferredLevel; level >= 0; level--) {
            if (tileCount(minTx, maxTx, minTy, maxTy, level) > MAX_VIEWPORT_TILES) break;
            ViewportCandidate candidate = viewportAtLevel(query, minTx, maxTx, minTy, maxTy, level);
            if (candidate.exceededLimits()) {
                candidateExceededLimits = true;
                continue;
            }
            if (!candidate.data().tiles().isEmpty()) return candidate.data();
            providerGap = candidate.data();
        }
        if (candidateExceededLimits) {
            throw new IllegalArgumentException("viewport exceeds provider response limits");
        }
        if (providerGap != null && preferredLevel == 0) return providerGap;
        if (providerGap != null && tileCount(minTx, maxTx, minTy, maxTy, 0) <= MAX_VIEWPORT_TILES) {
            return providerGap;
        }
        throw new IllegalArgumentException("viewport exceeds provider response limits");
    }

    private record ViewportCandidate(MapViewportData data, boolean exceededLimits) {}

    private ViewportCandidate viewportAtLevel(
        MapViewportQueryData query, int minTx, int maxTx, int minTy, int maxTy, int level
    ) {
        int scale = 1 << level;
        int firstTx = Math.floorDiv(minTx, scale) * scale;
        int lastTx = Math.floorDiv(maxTx, scale) * scale;
        int firstTy = zoomTileY(minTy, scale);
        int lastTy = zoomTileY(maxTy, scale);
        List<MapTileData> tiles = new ArrayList<>();
        int bytesHeld = 0;
        for (int tx = firstTx; tx <= lastTx; tx += scale) {
            for (int ty = firstTy; ty <= lastTy; ty += scale) {
                Path file = tilePath(query.world(), level, tx, ty);
                if (!Files.isRegularFile(file)) continue;
                byte[] bytes;
                long rev;
                try {
                    bytes = Files.readAllBytes(file);
                    rev = Files.getLastModifiedTime(file).toMillis();
                } catch (IOException ignored) {
                    continue;
                }
                String encoded = Base64.getEncoder().encodeToString(bytes);
                if (encoded.length() > MAX_TILE_ENCODED_BYTES) {
                    return new ViewportCandidate(null, true);
                }
                bytesHeld += encoded.length();
                if (bytesHeld > MAX_VIEWPORT_BYTES) {
                    return new ViewportCandidate(null, true);
                }
                int[] aabb = worldAabbForTileRange(tx, tx + scale - 1, ty - scale + 1, ty);
                tiles.add(new MapTileData(
                    query.world(), level, tx, ty,
                    aabb[0], aabb[1], aabb[2], aabb[3], rev,
                    encoded));
            }
        }
        int[] extent = worldAabbForTileRange(
            firstTx, lastTx + scale - 1, firstTy - scale + 1, lastTy);
        MapManifestData manifest = new MapManifestData(
            query.world(), tileSizePx, blocksPerTile, imageFormat, List.of(level),
            extent[0], extent[1], extent[2], extent[3]);
        return new ViewportCandidate(new MapViewportData(manifest, level, List.copyOf(tiles)), false);
    }

    private int nativeTileX(double worldX) {
        return (int) Math.floor(worldX / blocksPerTile);
    }

    private int nativeTileY(double worldZ) {
        return -1 - (int) Math.floor(worldZ / blocksPerTile);
    }

    private static int tileCount(int minTx, int maxTx, int minTy, int maxTy, int level) {
        int scale = 1 << level;
        long xs = (long) Math.floorDiv(maxTx, scale) - Math.floorDiv(minTx, scale) + 1;
        long ys = (long) zoomTileY(maxTy, scale) / scale
            - (long) zoomTileY(minTy, scale) / scale + 1;
        long count = xs * ys;
        return count > Integer.MAX_VALUE ? Integer.MAX_VALUE : (int) count;
    }

    /** Dynmap names a zoom-out tile with its maximum native Y, unlike X which uses its minimum. */
    private static int zoomTileY(int nativeTileY, int scale) {
        int quotient = Math.floorDiv(nativeTileY, scale);
        if (Math.floorMod(nativeTileY, scale) != 0) quotient++;
        return quotient * scale;
    }

    private Path tilePath(String world, int level, int tx, int ty) {
        String group = Math.floorDiv(tx, 32) + "_" + Math.floorDiv(ty, 32);
        String prefix = level == 0 ? "" : "z".repeat(level) + "_";
        return flatDir(world).resolve(group)
            .resolve(prefix + tx + "_" + ty + "." + imageFormat);
    }

    @Override
    public void triggerRender(String world, int minX, int minY, int minZ, int maxX, int maxY, int maxZ) {
        try {
            api.triggerRenderOfVolume(world, minX, minY, minZ, maxX, maxY, maxZ);
        } catch (Throwable t) {
            // best-effort: a render nudge that fails is not worth failing an edit over
        }
    }

    // --- geometry ------------------------------------------------------------

    /**
     * World AABB (blocks) a native flat tile {@code (tx,ty)} covers.
     *
     * <p>Derived from Dynmap's own published {@code worldtomap}/{@code maptoworld} matrices for the
     * {@code iso_S_90} (top-down) perspective — the authoritative source, the same the Dynmap web
     * client uses: {@code lng = 4·X}, {@code lat = -4·Z}, and {@code getTileName} negates the tile Y.
     * The net native-zoom mapping is {@code tx = floor(X/N)}, {@code ty = -1 - floor(Z/N)}, whose
     * inverse is below. The tile image needs no flip: its pixel (0,0) is the (minX, minZ) corner,
     * which is where SVG places it.
     */
    private int[] worldAabbForTile(int tx, int ty) {
        int n = blocksPerTile;
        int worldMinX = n * tx;
        int worldMaxX = n * tx + (n - 1);
        int worldMinZ = -n * (ty + 1);
        int worldMaxZ = -n * ty - 1;
        return new int[] { worldMinX, worldMinZ, worldMaxX, worldMaxZ };
    }

    /** The union AABB of a tile-index range — corners come from the two extreme tiles. */
    private int[] worldAabbForTileRange(int minTx, int maxTx, int minTy, int maxTy) {
        int[] c1 = worldAabbForTile(minTx, minTy);
        int[] c2 = worldAabbForTile(maxTx, maxTy);
        return new int[] {
            Math.min(c1[0], c2[0]), Math.min(c1[1], c2[1]),
            Math.max(c1[2], c2[2]), Math.max(c1[3], c2[3])
        };
    }

    // --- disk ----------------------------------------------------------------

    private Path flatDir(String world) {
        return tilesRoot.resolve(world).resolve(flatPrefix);
    }

    /** Every native tile file under a flat map dir (recursing the {@code <gx>_<gy>} group folders). */
    private List<Path> nativeTiles(Path flatDir) throws IOException {
        List<Path> out = new ArrayList<>();
        try (java.util.stream.Stream<Path> walk = Files.walk(flatDir, 2)) {
            walk.filter(Files::isRegularFile)
                .filter(p -> NATIVE_TILE.matcher(p.getFileName().toString()).matches())
                .forEach(out::add);
        }
        return out;
    }

    // --- config reader (contained here so no Dynmap config shape escapes the adapter) ---

    /**
     * The handful of Dynmap config values the adapter needs, read from {@code configuration.txt},
     * the active world template, and {@code perspectives.txt}. Dynmap's config is a bespoke
     * YAML-ish format; we scan it line-by-line for exactly the keys we use rather than pulling in a
     * YAML parser, and log loudly when a value we expected is missing.
     */
    record DynmapConfig(
        Path tilesRoot,
        String flatPrefix,
        String imageFormat,
        int tileSizePx,
        int blocksPerTile
    ) {
        static DynmapConfig read(Path dataFolder, Logger log) {
            Path configFile = dataFolder.resolve("configuration.txt");
            if (!Files.isReadable(configFile)) {
                log.warning("[Theatron] Dynmap configuration.txt not found; map capability unavailable.");
                return null;
            }
            String tilespath = scalar(configFile, "tilespath");
            if (tilespath == null || tilespath.isBlank()) {
                tilespath = "web/tiles";
            }
            Path tilesRoot = dataFolder.resolve(tilespath);

            String imageFormatRaw = scalar(configFile, "image-format");
            String imageFormat = normaliseFormat(imageFormatRaw);

            int tilescale = intScalar(configFile, "defaulttilescale", 0);
            int tileSizePx = 128 << Math.max(0, tilescale);

            // ppb comes from the flat map's perspective scale: template -> perspective -> scale.
            // Dynmap's own fallback for an absent key is "" (the plain `normal.txt` template, whose
            // flat map is 2 px/block), not the "hires" its shipped configuration.txt sets.
            String suffix = scalar(configFile, "deftemplatesuffix");
            Integer ppb = flatPixelsPerBlock(dataFolder, suffix, log);
            if (ppb == null || ppb <= 0) {
                log.warning("[Theatron] Could not read Dynmap's flat-map scale from its config; "
                    + "the map capability is unavailable rather than guessing the pixels-per-block.");
                return null;
            }
            int blocksPerTile = tileSizePx / ppb;
            if (blocksPerTile <= 0) {
                return null;
            }

            // The flat map's tile-dir prefix. Standard Dynmap uses "flat"; read it from the template
            // if present, else default.
            String flatPrefix = orDefault(flatMapPrefix(dataFolder, suffix), "flat");

            return new DynmapConfig(tilesRoot, flatPrefix, imageFormat, tileSizePx, blocksPerTile);
        }

        private static String normaliseFormat(String raw) {
            if (raw == null || raw.isBlank()) {
                return "png";
            }
            String v = raw.trim().toLowerCase(Locale.ROOT);
            int dash = v.indexOf('-'); // "jpg-q90" -> "jpg"
            String base = dash > 0 ? v.substring(0, dash) : v;
            return switch (base) {
                case "jpg", "jpeg" -> "jpg";
                case "webp" -> "webp";
                default -> "png";
            };
        }

        /** The `normal[-<suffix>]` template's flat-map perspective scale (pixels per block). */
        private static Integer flatPixelsPerBlock(Path dataFolder, String suffix, Logger log) {
            String perspective = flatMapPerspective(dataFolder, suffix);
            if (perspective == null) {
                return null;
            }
            return perspectiveScale(dataFolder.resolve("perspectives.txt"), perspective);
        }

        private static String flatMapPerspective(Path dataFolder, String suffix) {
            return flatMapField(dataFolder, suffix, "perspective");
        }

        private static String flatMapPrefix(Path dataFolder, String suffix) {
            return flatMapField(dataFolder, suffix, "prefix");
        }

        /** Read one field of the `flat` map block from the `normal[-<suffix>]` template. */
        private static String flatMapField(Path dataFolder, String suffix, String field) {
            String name = suffix == null || suffix.isBlank() ? "normal" : "normal-" + suffix.trim();
            Path template = dataFolder.resolve("templates").resolve(name + ".txt");
            List<String> block = listBlock(template, "flat");
            if (block == null) {
                return null;
            }
            for (String line : block) {
                String v = keyValue(line, field);
                if (v != null) {
                    return v;
                }
            }
            return null;
        }

        /** The `scale:` of the named perspective in perspectives.txt. */
        private static Integer perspectiveScale(Path perspectives, String name) {
            List<String> block = listBlock(perspectives, name);
            if (block == null) {
                return null;
            }
            for (String line : block) {
                String v = keyValue(line, "scale");
                if (v != null) {
                    try {
                        return Integer.parseInt(v.trim());
                    } catch (NumberFormatException e) {
                        return null;
                    }
                }
            }
            return null;
        }

        /**
         * Return the lines of the list item (a `- ` block) whose body contains a `name:` (or
         * `prefix:`) equal to {@code id}. Good enough for Dynmap's flat map / perspective lookups
         * without a full YAML parse; all of it stays inside the adapter.
         */
        private static List<String> listBlock(Path file, String id) {
            if (file == null || !Files.isReadable(file)) {
                return null;
            }
            List<String> lines;
            try {
                lines = Files.readAllLines(file);
            } catch (IOException e) {
                return null;
            }
            List<List<String>> blocks = new ArrayList<>();
            List<String> current = null;
            for (String line : lines) {
                String trimmed = line.trim();
                if (trimmed.startsWith("- ")) {
                    current = new ArrayList<>();
                    blocks.add(current);
                    current.add(trimmed.substring(2));
                } else if (current != null) {
                    current.add(trimmed);
                }
            }
            for (List<String> block : blocks) {
                for (String line : block) {
                    String name = keyValue(line, "name");
                    String prefix = keyValue(line, "prefix");
                    if (id.equals(name) || id.equals(prefix)) {
                        return block;
                    }
                }
            }
            return null;
        }

        /** `key: value` (value optionally quoted) → value, or null if this line is not that key. */
        private static String keyValue(String line, String key) {
            String t = line.trim();
            String withColon = key + ":";
            if (!t.startsWith(withColon)) {
                return null;
            }
            String v = t.substring(withColon.length()).trim();
            if (v.length() >= 2 && (v.charAt(0) == '"' || v.charAt(0) == '\'')
                && v.charAt(v.length() - 1) == v.charAt(0)) {
                v = v.substring(1, v.length() - 1);
            }
            return v;
        }

        private static String scalar(Path file, String key) {
            if (!Files.isReadable(file)) {
                return null;
            }
            try {
                for (String line : Files.readAllLines(file)) {
                    if (line.trim().startsWith("#")) {
                        continue;
                    }
                    String v = keyValue(line, key);
                    if (v != null) {
                        return v;
                    }
                }
            } catch (IOException e) {
                return null;
            }
            return null;
        }

        private static int intScalar(Path file, String key, int fallback) {
            String v = scalar(file, key);
            if (v == null) {
                return fallback;
            }
            try {
                return Integer.parseInt(v.trim());
            } catch (NumberFormatException e) {
                return fallback;
            }
        }

        private static String orDefault(String v, String fallback) {
            return (v == null || v.isBlank()) ? fallback : v;
        }
    }
}
