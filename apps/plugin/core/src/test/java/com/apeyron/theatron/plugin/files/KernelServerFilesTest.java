package com.apeyron.theatron.plugin.files;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.files.FileEntry;
import com.apeyron.theatron.api.files.FileListing;
import com.apeyron.theatron.api.files.LogTail;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

final class KernelServerFilesTest {
    private static final Instant NOW = Instant.parse("2026-09-16T10:00:00Z");

    @TempDir Path root;
    private KernelServerFiles files;

    @BeforeEach
    void setUp() throws IOException {
        Files.createDirectories(root.resolve("plugins/Theatron"));
        files = new KernelServerFiles(root, root.resolve("plugins/Theatron"), Clock.fixed(NOW, ZoneOffset.UTC));
    }

    @Test
    void denyListOmitsEveryDeniedEntryAndAnswersItAsNotFound() throws IOException {
        List<String> denied = List.of(
            ".env", ".git", "server.pem", "tls.KEY", "vault.enc", "id.p12", "id.pfx", "keys.jks",
            "bans.db", "stats.sqlite", "cache.sqlite3");
        for (String name : denied) {
            if (name.equals(".git")) Files.createDirectory(root.resolve(name));
            else Files.writeString(root.resolve(name), "secret");
        }
        Files.writeString(root.resolve("server.properties"), "motd=hi");
        Path theatron = root.resolve("plugins/Theatron");
        List<String> credentials = List.of(
            "installation.json", "pending-installation.json", "pending-enrollment.json", "pending-unlink.json",
            "installation-12345.tmp");
        for (String name : credentials) Files.writeString(theatron.resolve(name), "{}");
        Files.writeString(theatron.resolve("config.yml"), "auto-update: true");
        Files.createDirectories(root.resolve("world/.cache"));

        assertEquals(List.of("plugins", "world", "server.properties"), names(files.list("", null, 100)));
        assertEquals(List.of("config.yml"), names(files.list("plugins/Theatron", null, 100)));
        assertEquals(List.of(), names(files.list("world", null, 100)));
        for (String name : denied) assertNotFound(name);
        assertNotFound("world/.cache");
        assertNotFound("plugins/Theatron/installation.json/x");
        assertNotFound("plugins/theatron/INSTALLATION.JSON");
    }

    @Test
    void refusesEscapingMalformedAndSymlinkedPaths(@TempDir Path outside) throws IOException {
        Files.writeString(outside.resolve("secret.txt"), "secret");
        Files.createDirectory(root.resolve("world"));
        Files.createSymbolicLink(root.resolve("escape"), outside);
        Files.createSymbolicLink(root.resolve("world/linked.txt"), outside.resolve("secret.txt"));
        Files.createDirectories(root.resolve("logs"));
        Files.createSymbolicLink(root.resolve("logs/latest.log"), outside.resolve("secret.txt"));

        for (String path : List.of(
            "..", "world/..", "world/../..", "/etc", outside.toString(), "./world", "world/", "world//x",
            "world\\x", "C:", "world\u0000", "world\nx", "escape", "escape/secret.txt",
            "plugins/Theatron.", "plugins/Theatron ", "plugins/THEATR~1")) {
            assertNotFound(path);
        }
        assertEquals(List.of("logs", "plugins", "world"), names(files.list("", null, 100)));
        assertEquals(List.of(), names(files.list("world", null, 100)));
        assertThrows(NoSuchFileException.class, () -> files.tailLatestLog(10, 1024));
    }

    @Test
    void hidesHardLinkAliasesWhereTheFileSystemReportsLinkCounts() throws IOException {
        Path original = Files.writeString(root.resolve("original.txt"), "data");
        try {
            Files.createLink(root.resolve("alias.txt"), original);
        } catch (UnsupportedOperationException unsupported) {
            return;
        }
        assertEquals(List.of("plugins"), names(files.list("", null, 100)));
        assertNotFound("alias.txt");
    }

    @Test
    void tailKeepsTheLastLinesAndReportsTruncation() throws IOException {
        writeLog("one\ntwo\r\nthree\n");

        LogTail whole = files.tailLatestLog(10, 1024);
        assertEquals(List.of("one", "two", "three"), whole.lines());
        assertFalse(whole.truncated());
        assertEquals(NOW, whole.capturedAt());

        LogTail lastLines = files.tailLatestLog(2, 1024);
        assertEquals(List.of("two", "three"), lastLines.lines());
        assertTrue(lastLines.truncated());
    }

    @Test
    void tailReadsAtMostMaxBytesAndDropsThePartialFirstLine() throws IOException {
        writeLog("alpha\nbravo\ncharlie\n");

        LogTail bytes = files.tailLatestLog(10, 10);
        assertEquals(List.of("charlie"), bytes.lines());
        assertTrue(bytes.truncated());

        LogTail boundary = files.tailLatestLog(10, 14);
        assertEquals(List.of("bravo", "charlie"), boundary.lines());
        assertTrue(boundary.truncated());
    }

    @Test
    void tailCutsEachLineAtFourKilobytes() throws IOException {
        writeLog("x".repeat(KernelServerFiles.MAX_LINE_CHARS + 50) + "\nshort\n");

        LogTail tail = files.tailLatestLog(10, 64 * 1024);

        assertEquals(KernelServerFiles.MAX_LINE_CHARS, tail.lines().getFirst().length());
        assertEquals("short", tail.lines().get(1));
        assertTrue(tail.truncated());
    }

    @Test
    void listsDirectoriesFirstThenByNameAndPagesWithAnOpaqueCursor() throws IOException {
        Files.createDirectories(root.resolve("zeta"));
        Files.createDirectories(root.resolve("Alpha"));
        Files.writeString(root.resolve("b.txt"), "12345");
        Files.writeString(root.resolve("A.yml"), "");
        Files.writeString(root.resolve("c.jar"), "");

        FileListing first = files.list("", null, 3);
        FileListing second = files.list("", first.nextCursor(), 3);

        assertEquals(List.of("Alpha", "plugins", "zeta"), names(first));
        assertEquals(FileEntry.Kind.DIRECTORY, first.entries().getFirst().kind());
        assertEquals(List.of("A.yml", "b.txt", "c.jar"), names(second));
        assertEquals(5, second.entries().get(1).size());
        assertEquals(FileEntry.Kind.FILE, second.entries().get(1).kind());
        assertNull(second.nextCursor());
        assertFalse(first.nextCursor().matches("\\d+"));
        assertEquals("", first.path());
        assertThrows(IllegalArgumentException.class, () -> files.list("", "not a cursor", 3));
        assertThrows(NoSuchFileException.class, () -> files.list("b.txt", null, 3));
    }

    private void writeLog(String content) throws IOException {
        Files.createDirectories(root.resolve("logs"));
        Files.write(root.resolve("logs/latest.log"), content.getBytes(StandardCharsets.UTF_8));
    }

    private void assertNotFound(String path) {
        assertThrows(NoSuchFileException.class, () -> files.list(path, null, 10), path);
    }

    private static List<String> names(FileListing listing) {
        List<String> names = new ArrayList<>();
        listing.entries().forEach(entry -> names.add(entry.name()));
        return names;
    }
}
