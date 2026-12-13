package com.apeyron.theatron.module.map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

final class DynmapMapProviderTest {
    @Test
    void readsOnlyNativeTilesIntersectingTheRequestedViewport(@TempDir Path root) throws Exception {
        Path group = root.resolve("world/flat/0_0");
        Files.createDirectories(group);
        Files.writeString(group.resolve("0_0.jpg"), "north-west");
        Files.writeString(group.resolve("1_0.jpg"), "north-east");
        Files.writeString(group.resolve("8_-8.jpg"), "distant");
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 128);

        MapViewportData viewport = provider.viewport(new MapViewportQueryData(
            "world", 0, -128, 255, -1, 800, 600));

        assertEquals(0, viewport.level());
        assertEquals(2, viewport.tiles().size());
        assertEquals(List.of(0, 1), viewport.tiles().stream().map(MapTileData::tx).toList());
    }

    @Test
    void choosesDynmapZoomOutTilesForAWideViewport(@TempDir Path root) throws Exception {
        Path group = root.resolve("world/flat/0_0");
        Files.createDirectories(group);
        Files.writeString(group.resolve("zzz_0_0.jpg"), "overview");
        Files.writeString(group.resolve("0_0.jpg"), "native");
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 128);

        MapViewportData viewport = provider.viewport(new MapViewportQueryData(
            "world", 0, -128, 1023, 895, 128, 256));

        assertEquals(3, viewport.level());
        assertEquals(1, viewport.tiles().size());
        assertEquals(0, viewport.tiles().getFirst().tx());
        assertEquals(0, viewport.tiles().getFirst().ty());
        assertEquals(1023, viewport.tiles().getFirst().worldMaxX());
        assertEquals(-128, viewport.tiles().getFirst().worldMinZ());
        assertEquals(895, viewport.tiles().getFirst().worldMaxZ());
    }

    @Test
    void keepsNegativeWorldZAlignedWhenSelectingDynmapZoomOutTiles(@TempDir Path root)
        throws Exception {
        Path group = root.resolve("world/flat/-1_-1");
        Files.createDirectories(group);
        Files.writeString(group.resolve("z_-14_-10.jpg"), "authoritative");
        Files.writeString(group.resolve("z_-14_-12.jpg"), "adjacent-decoy");
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 32);

        MapViewportData viewport = provider.viewport(new MapViewportQueryData(
            "world", -448, 288, -385, 351, 128, 128));

        assertEquals(1, viewport.level());
        assertEquals(1, viewport.tiles().size());
        MapTileData tile = viewport.tiles().getFirst();
        assertEquals(-14, tile.tx());
        assertEquals(-10, tile.ty());
        assertEquals(-448, tile.worldMinX());
        assertEquals(288, tile.worldMinZ());
        assertEquals(-385, tile.worldMaxX());
        assertEquals(351, tile.worldMaxZ());
    }

    @Test
    void fallsBackToTheFinestAvailableLevelWhenTheIdealZoomTileIsAbsent(@TempDir Path root)
        throws Exception {
        Path group = root.resolve("world/flat/0_0");
        Files.createDirectories(group);
        Files.writeString(group.resolve("0_0.jpg"), "native");
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 128);

        MapViewportData viewport = provider.viewport(new MapViewportQueryData(
            "world", 0, -1024, 1023, -1, 128, 256));

        assertEquals(0, viewport.level());
        assertEquals(1, viewport.tiles().size());
        assertEquals(0, viewport.tiles().getFirst().tx());
    }

    @Test
    void fallsBackToABoundedFinerLevelWhenTheIdealTileExceedsByteLimits(@TempDir Path root)
        throws Exception {
        Path group = root.resolve("world/flat/0_0");
        Files.createDirectories(group);
        Files.write(group.resolve("z_0_0.jpg"), new byte[200_000]);
        Files.writeString(group.resolve("0_0.jpg"), "native");
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 128);

        MapViewportData viewport = provider.viewport(new MapViewportQueryData(
            "world", 0, -256, 255, -1, 128, 128));

        assertEquals(0, viewport.level());
        assertEquals(1, viewport.tiles().size());
    }

    @Test
    void rejectsOneSourceByteBeyondTheSharedProviderEncodedPayloadLimit(@TempDir Path root)
        throws Exception {
        Path group = root.resolve("world/flat/0_0");
        Files.createDirectories(group);
        for (int index = 0; index < 10; index++) {
            Files.write(group.resolve(index + "_0.jpg"), new byte[135_000]); // 180,000 base64 chars each
        }
        Files.write(group.resolve("10_0.jpg"), new byte[] { 1 });
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 128);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
            () -> provider.viewport(new MapViewportQueryData(
                "world", 0, -128, 1_407, -1, 2_000, 128)));

        assertEquals("viewport exceeds provider response limits", error.getMessage());
    }

    @Test
    void mapsNativeAndZoomChangePathsToAuthoritativeWorldBoundsWithoutReadingBytes(
        @TempDir Path root
    ) {
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 128);

        assertEquals(new MapTileChangeData("world", -256, -128, -129, -1),
            provider.tileChange("world", root.resolve("-2_0.jpg")));
        assertEquals(new MapTileChangeData("world", -256, -128, -1, 127),
            provider.tileChange("world", root.resolve("z_-2_0.jpg")));
        assertEquals(new MapTileChangeData("world", -512, -128, -1, 383),
            provider.tileChange("world", root.resolve("zz_-4_0.jpg")));
        assertNull(provider.tileChange("world", root.resolve("z_-2_0.jpg.old")));
    }

    @Test
    void rejectsWhenOnlyFinerAvailableTilesWouldExceedTheResponseTileLimit(@TempDir Path root)
        throws Exception {
        Path group = root.resolve("world/flat/0_0");
        Files.createDirectories(group);
        Files.writeString(group.resolve("0_0.jpg"), "native");
        DynmapMapProvider provider = DynmapMapProvider.forTesting(root, "flat", "jpg", 128, 128);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
            () -> provider.viewport(new MapViewportQueryData(
                "world", 0, -2048, 2175, -1, 800, 600)));

        assertEquals("viewport exceeds provider response limits", error.getMessage());
    }
    @Test
    void selectsOnlyTheConfiguredFlatMapForTheRequestedWorld() throws Exception {
        FakeManager manager = new FakeManager();

        assertTrue(DynmapMapProvider.hasMapPrefix(manager, "world", "flat"));
        assertFalse(DynmapMapProvider.hasMapPrefix(manager, "world", "surface"));
        assertFalse(DynmapMapProvider.hasMapPrefix(manager, "disabled", "flat"));
    }

    @Test
    void observesJobsStartedOutsideTheatron() throws Exception {
        FakeManager manager = new FakeManager();
        manager.running = true;
        assertEquals(
            MapProvider.RenderJobState.RUNNING,
            DynmapMapProvider.observedRenderJobState(manager, "world")
        );
        manager.running = false;
        assertEquals(
            MapProvider.RenderJobState.IDLE,
            DynmapMapProvider.observedRenderJobState(manager, "world")
        );
    }

    @Test
    void targetsOnlyTheSelectedMapAndWorldForCommands() {
        assertEquals(
            "dynmap fullrender world_nether:flat resume",
            DynmapMapProvider.fullRenderCommand("world_nether", "flat", true)
        );
        assertEquals(
            "dynmap fullrender world:flat",
            DynmapMapProvider.fullRenderCommand("world", "flat", false)
        );
        assertEquals(
            "dynmap cancelrender world_the_end",
            DynmapMapProvider.cancelRenderCommand("world_the_end")
        );
    }

    @Test
    void reportsPartiallyPausedProviderStateAsUnknown() {
        assertEquals(
            MapProvider.RenderingPolicyState.ACTIVE,
            DynmapMapProvider.observedRenderingPolicy(false, false)
        );
        assertEquals(
            MapProvider.RenderingPolicyState.PAUSED,
            DynmapMapProvider.observedRenderingPolicy(true, true)
        );
        assertEquals(
            MapProvider.RenderingPolicyState.UNKNOWN,
            DynmapMapProvider.observedRenderingPolicy(true, false)
        );
    }

    public static final class FakeManager {
        boolean running;
        public FakeWorld getWorld(String world) {
            return "world".equals(world) ? new FakeWorld() : null;
        }
        public boolean isRenderJobActive(String world) { return running; }
    }

    public static final class FakeWorld {
        public List<FakeMap> maps = List.of(new FakeMap("flat"), new FakeMap("cave"));
    }

    public record FakeMap(String prefix) {
        public String getPrefix() { return prefix; }
    }

    @Test
    void aConfigWithoutATemplateSuffixReadsDynmapsPlainNormalTemplate(@TempDir Path dynmap)
        throws Exception {
        writeDynmapTemplates(dynmap);
        Files.writeString(dynmap.resolve("configuration.txt"),
            "webserver-bindaddress: 127.0.0.1\nwebserver-port: 8123\n");

        DynmapMapProvider.DynmapConfig config =
            DynmapMapProvider.DynmapConfig.read(dynmap, java.util.logging.Logger.getAnonymousLogger());

        assertEquals(64, config.blocksPerTile());
        assertEquals("png", config.imageFormat());
    }

    @Test
    void aHiresTemplateSuffixReadsTheHiresTemplate(@TempDir Path dynmap) throws Exception {
        writeDynmapTemplates(dynmap);
        Files.writeString(dynmap.resolve("configuration.txt"),
            "deftemplatesuffix: hires\nimage-format: jpg-q90\n");

        DynmapMapProvider.DynmapConfig config =
            DynmapMapProvider.DynmapConfig.read(dynmap, java.util.logging.Logger.getAnonymousLogger());

        assertEquals(32, config.blocksPerTile());
        assertEquals("jpg", config.imageFormat());
    }

    private static void writeDynmapTemplates(Path dynmap) throws Exception {
        Files.createDirectories(dynmap.resolve("templates"));
        Files.writeString(dynmap.resolve("perspectives.txt"), """
            perspectives:
              - class: org.dynmap.hdmap.IsoHDPerspective
                name: iso_S_90_vlowres
                azimuth: 180
                inclination: 90
                scale: 2
              - class: org.dynmap.hdmap.IsoHDPerspective
                name: iso_S_90_lowres
                azimuth: 180
                inclination: 90
                scale: 4
            """);
        Files.writeString(dynmap.resolve("templates/normal.txt"), flatTemplate("iso_S_90_vlowres"));
        Files.writeString(dynmap.resolve("templates/normal-hires.txt"), flatTemplate("iso_S_90_lowres"));
    }

    private static String flatTemplate(String perspective) {
        return """
            templates:
              normal:
                enabled: true
                maps:
                  - class: org.dynmap.hdmap.HDMap
                    name: flat
                    title: "Flat"
                    prefix: flat
                    perspective: %s
                    shader: stdtexture
            """.formatted(perspective);
    }
}
