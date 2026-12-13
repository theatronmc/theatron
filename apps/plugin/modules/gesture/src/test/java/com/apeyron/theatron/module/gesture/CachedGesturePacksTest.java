package com.apeyron.theatron.module.gesture;

import java.nio.file.FileSystemException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

final class CachedGesturePacksTest {
    @TempDir Path directory;

    @Test void restoresPreviouslyVerifiedPackWithoutNetworkAndRevalidatesLocalBytes() throws Exception {
        byte[] bytes = GestureAssetsTest.pack();
        var context = GestureAssetsTest.context(bytes, "paper-1.21.4");
        var manifest = context.resourcePack().orElseThrow();
        var first = new CachedGesturePacks(directory, pack -> bytes);
        GestureAssets.decode(context, GestureAssetsTest.binding(), first.read(manifest));
        first.retain(manifest, bytes).keep();
        var offline = new CachedGesturePacks(directory, pack -> { throw new AssertionError("Restart used network"); });
        assertEquals(manifest.artifactSha256(), GestureAssets.decode(context, GestureAssetsTest.binding(), offline.read(manifest)).packHash());
        byte[] corrupted = bytes.clone(); corrupted[corrupted.length - 1] ^= 1;
        Files.write(directory.resolve(manifest.artifactSha256() + ".zip"), corrupted);
        assertThrows(IllegalArgumentException.class, () -> GestureAssets.decode(context, GestureAssetsTest.binding(), offline.read(manifest)));
    }

    @Test void refusesSymlinkReads() throws Exception {
        byte[] bytes = GestureAssetsTest.pack(); var manifest = GestureAssetsTest.context(bytes, "paper-1.21.4").resourcePack().orElseThrow();
        var cache = new CachedGesturePacks(directory, pack -> bytes);
        cache.retain(manifest, bytes);
        Files.writeString(directory.resolve("operator.txt"), "keep");
        Files.delete(directory.resolve(manifest.artifactSha256() + ".zip"));
        assumeTrue(symlink(directory.resolve(manifest.artifactSha256() + ".zip"), directory.resolve("operator.txt")),
            "Symbolic links need Developer Mode or admin rights on Windows");
        assertThrows(Exception.class, () -> cache.read(manifest));
    }

    /** Windows creates symbolic links only with Developer Mode or admin rights; any other failure still fails. */
    private static boolean symlink(Path link, Path target) throws Exception {
        try { Files.createSymbolicLink(link, target); return true; }
        catch (UnsupportedOperationException unsupported) { return false; }
        catch (FileSystemException refused) {
            if (refused.getClass() != FileSystemException.class || !System.getProperty("os.name", "").startsWith("Windows")) throw refused;
            return false;
        }
    }

    @Test void discardsUnpublishedBytesButPreservesSharedAndCommittedReservations() throws Exception {
        byte[] bytes = GestureAssetsTest.pack();
        var manifest = GestureAssetsTest.context(bytes, "paper-1.21.4").resourcePack().orElseThrow();
        var cache = new CachedGesturePacks(directory, pack -> bytes);
        Path path = directory.resolve(manifest.artifactSha256() + ".zip");
        var first = cache.retain(manifest, bytes); var second = cache.retain(manifest, bytes);
        first.close(); assertTrue(Files.exists(path));
        second.close(); assertFalse(Files.exists(path));
        var failed = cache.retain(manifest, bytes); var committed = cache.retain(manifest, bytes);
        committed.keep(); failed.close(); assertTrue(Files.exists(path));
        cache.retain(manifest, bytes).close(); assertTrue(Files.exists(path));
    }
}
