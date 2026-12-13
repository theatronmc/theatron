package com.apeyron.theatron.plugin.files;

import static com.apeyron.theatron.api.files.ChangeOutcome.APPLIED;
import static com.apeyron.theatron.api.files.ChangeOutcome.CONFLICT;
import static com.apeyron.theatron.api.files.ChangeOutcome.DENIED;
import static com.apeyron.theatron.api.files.ChangeOutcome.EXISTS;
import static com.apeyron.theatron.api.files.ChangeOutcome.INVALID;
import static com.apeyron.theatron.api.files.ChangeOutcome.MASKED;
import static com.apeyron.theatron.api.files.ChangeOutcome.NOT_FOUND;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.apeyron.theatron.api.files.ChangeOutcome;
import com.apeyron.theatron.api.files.ChangePreview;
import com.apeyron.theatron.api.files.ChangePreview.Backup;
import com.apeyron.theatron.api.files.ChangePreview.Hunk;
import com.apeyron.theatron.api.files.ChangeResult;
import com.apeyron.theatron.api.files.FileBackup;
import com.apeyron.theatron.api.files.FileChange;
import com.apeyron.theatron.api.files.FileChange.Replacement;
import com.apeyron.theatron.api.files.FileContent;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

final class KernelServerFileChangesTest {
    private static final String WRONG_SHA = "0".repeat(64);

    @TempDir Path root;
    private final MutableClock clock = new MutableClock(Instant.parse("2026-09-16T10:00:00Z"));
    private Path theatron;
    private Path backupFolder;
    private Path keyFile;
    private FileTokens tokens;
    private KernelServerFileChanges changes;

    @BeforeEach
    void setUp() throws IOException {
        theatron = Files.createDirectories(root.resolve("plugins/Theatron"));
        backupFolder = theatron.resolve("module-data/diagnostics/backups");
        keyFile = backupFolder.resolveSibling(KernelServerFileChanges.TOKEN_KEY_FILE);
        tokens = new FileTokens(keyFile);
        changes = changes(FileBackups.Limits.DEFAULT, DurableFiles.ATOMIC);
    }

    @Test
    void writeDenyListCoversTheReadDenyListTheWholeTheatronFolderAndTheRunningKernelJar() throws IOException {
        Files.createDirectories(root.resolve("plugins/update"));
        Files.createDirectories(theatron.resolve("modules"));
        List<String> denied = List.of(
            "plugins/Theatron/config.yml",
            "plugins/Theatron/installation.json",
            "plugins/Theatron/modules/theatron-npc.jar",
            "plugins/Theatron/module-data/diagnostics/change-results.json",
            "plugins/Theatron/module-data/diagnostics/backups/x.bin",
            "plugins/theatron-kernel-1.4.0.jar",
            "plugins/update/theatron-kernel-1.4.0.jar",
            ".env",
            "world/.cache",
            "plugins/LuckPerms/luckperms-h2.db",
            "server.pem");
        for (String path : denied) write(path, "kept");

        for (String path : denied) {
            String sha = sha(path);
            assertOutcome(DENIED, new FileChange.Delete(path, sha), path);
            assertOutcome(DENIED, new FileChange.Edit(path, sha, List.of(new Replacement("kept", "gone"))), path);
            assertOutcome(DENIED, new FileChange.Move(path, "plugins/moved.jar", sha), path);
            assertOutcome(DENIED, new FileChange.Restore(path, "00000000-0000-0000-0000-000000000001"), path);
            assertEquals("kept", Files.readString(root.resolve(path)), path);
            assertThrows(NoSuchFileException.class, () -> changes.backups(path), path);
        }
        write("plugins/Other.jar", "jar");
        for (String path : List.of(
            "plugins/Theatron/new.yml", "PLUGINS/THEATRON/new.yml", "plugins/theatron/modules/evil.jar",
            "plugins/THEATRON-KERNEL-1.4.0.JAR", "plugins/Update/Theatron-Kernel-1.4.0.jar", "world/.hidden.yml",
            "keys.KEY")) {
            assertOutcome(DENIED, new FileChange.Create(path, "x"), path);
            assertOutcome(DENIED, new FileChange.Move("plugins/Other.jar", path, sha("plugins/Other.jar")), path);
        }

        assertOutcome(APPLIED, new FileChange.Create("plugins/TheatronExtras.yml", "x"), "sibling name");
        assertOutcome(APPLIED, new FileChange.Delete("plugins/Other.jar", sha("plugins/Other.jar")), "other jar");
    }

    @Test
    void refusesLinksHardLinksAndWindowsAliasesOnBothPathsOfAMove(@TempDir Path outside) throws IOException {
        Files.writeString(outside.resolve("secret.yml"), "secret");
        write("ok.yml", "ok");
        write("world/level.yml", "level");
        Files.createSymbolicLink(root.resolve("linked.yml"), outside.resolve("secret.yml"));
        Files.createSymbolicLink(root.resolve("escape"), outside);
        boolean hardLinks = hardLink("hard/a.yml", "hard/b.yml");
        String ok = sha("ok.yml");

        List<String> refused = new ArrayList<>(List.of(
            "linked.yml", "escape/secret.yml", "escape/new.yml", "../outside.yml", "world/../ok2.yml", "/etc/passwd",
            "./ok.yml", "world//level.yml", "world\\level.yml", "C:/x.yml", "WORLD~1/level.yml", "ok.yml.",
            "ok.yml ", "world/level.yml::$DATA", ""));
        if (hardLinks) refused.add("hard/b.yml");
        for (String path : refused) {
            assertOutcome(DENIED, new FileChange.Move(path, "moved.yml", ok), "from " + path);
            assertOutcome(DENIED, new FileChange.Move("ok.yml", path, ok), "to " + path);
        }

        assertEquals("secret", Files.readString(outside.resolve("secret.yml")));
        assertEquals(List.of("secret.yml"), list(outside));
        assertTrue(Files.exists(root.resolve("ok.yml")));
        assertFalse(Files.exists(root.resolve("moved.yml")));
    }

    @Test
    void aChangedFileIsAConflictAndStaysUntouched() throws IOException {
        write("server.properties", "motd=hi\n");
        write("plugins/a.jar", "jar");
        FileChange edit = new FileChange.Edit("server.properties", WRONG_SHA, List.of(new Replacement("hi", "bye")));

        assertEquals(CONFLICT, changes.preview(edit).outcome());
        assertOutcome(CONFLICT, edit, "edit");
        assertOutcome(CONFLICT, new FileChange.Delete("server.properties", WRONG_SHA), "delete");
        assertOutcome(CONFLICT, new FileChange.Move("plugins/a.jar", "plugins/a.jar.disabled", WRONG_SHA), "move");
        assertOutcome(INVALID, new FileChange.Delete("server.properties", sha("server.properties").toUpperCase()), "hex case");

        assertEquals("motd=hi\n", Files.readString(root.resolve("server.properties")));
        assertTrue(Files.exists(root.resolve("plugins/a.jar")));
        assertTrue(changes.backups("server.properties").isEmpty());
    }

    @Test
    void editsNeedEachFindExactlyOnceOutsideMaskedLinesAndApplyInOrderToTheRealContent() throws IOException {
        write("config.yml", "name: Steve\npassword: hunter2\nport: 25565\nquery-port: 25565\n");
        String sha = sha("config.yml");

        assertOutcome(INVALID, edit(sha, new Replacement("missing", "x")), "absent find");
        assertOutcome(INVALID, edit(sha, new Replacement("25565", "1")), "repeated find");
        assertOutcome(INVALID, edit(sha, new Replacement("", "x")), "empty find");
        assertOutcome(INVALID, new FileChange.Edit("config.yml", sha, List.of()), "no replacements");
        assertOutcome(INVALID, new FileChange.Edit("config.yml", sha,
            Collections.nCopies(21, new Replacement("name", "name"))), "too many replacements");
        assertOutcome(MASKED, edit(sha, new Replacement("hunter2", "letmein")), "masked value");
        assertOutcome(MASKED, edit(sha, new Replacement("Steve\npass", "Alex\npass")), "span onto a masked line");
        assertOutcome(INVALID, edit(sha, new Replacement("name: Steve", "name: Alex"), new Replacement("Steve", "x")),
            "a find the earlier replacement removed");

        FileChange.Edit valid = edit(sha,
            new Replacement("name: Steve", "name: Alex"),
            new Replacement("Alex", "Bob"),
            new Replacement("port: 25565\nquery", "port: 25566\nquery"));
        ChangePreview preview = changes.preview(valid);
        assertEquals(APPLIED, preview.outcome());
        assertEquals(List.of(
            new Hunk(1, List.of("name: Steve"), List.of("name: Bob")),
            new Hunk(3, List.of("port: 25565"), List.of("port: 25566"))), preview.hunks());
        assertEquals(Files.size(root.resolve("config.yml")), preview.size());
        assertEquals(Backup.KEPT, preview.backup());

        ChangeResult result = changes.apply(valid);
        assertEquals(APPLIED, result.outcome());
        assertEquals("name: Bob\npassword: hunter2\nport: 25566\nquery-port: 25565\n", Files.readString(root.resolve("config.yml")));
        assertEquals(sha("config.yml"), result.sha256());
        assertEquals(List.of(result.backupId()), ids(changes.backups("config.yml")));
        assertOutcome(CONFLICT, valid, "the approved hash is spent");
    }

    @Test
    void createsOnlyNewTextFilesInExistingFolders() throws IOException {
        write("plugins/Citizens/config.yml", "x");

        assertOutcome(EXISTS, new FileChange.Create("plugins/Citizens/config.yml", "y"), "existing");
        assertOutcome(NOT_FOUND, new FileChange.Create("plugins/Missing/config.yml", "y"), "missing folder");
        assertOutcome(NOT_FOUND, new FileChange.Create("plugins/Citizens/config.yml/child.yml", "y"), "file as folder");
        assertOutcome(INVALID, new FileChange.Create("plugins/Citizens/zero.yml", "a\0b"), "NUL");
        assertOutcome(INVALID, new FileChange.Create("plugins/Citizens/big.yml",
            "x".repeat(KernelServerFileChanges.MAX_TEXT_BYTES + 1)), "over 256 KB");
        assertOutcome(INVALID, new FileChange.Create("plugins/Citizens/surrogate.yml", "\uD800"), "not UTF-8");
        assertOutcome(INVALID, new FileChange.Create("plugins", "x"), "folder");

        FileChange.Create create = new FileChange.Create("plugins/Citizens/saves.yml", "npc: 1\ntoken: abc\n");
        ChangePreview preview = changes.preview(create);
        assertEquals(List.of(new Hunk(1, List.of(), List.of("npc: 1", "token: abc"))), preview.hunks(), "model-written");
        assertEquals(Backup.NONE, preview.backup());
        assertEquals(18, preview.size());
        assertFalse(Files.exists(root.resolve("plugins/Citizens/saves.yml")));

        ChangeResult result = changes.apply(create);
        assertEquals(APPLIED, result.outcome());
        assertNull(result.backupId());
        assertEquals("npc: 1\ntoken: abc\n", Files.readString(root.resolve("plugins/Citizens/saves.yml")));
        assertEquals(sha("plugins/Citizens/saves.yml"), result.sha256());
    }

    @Test
    void movesNeverOverwriteAndNeedAnExistingDestinationFolder() throws IOException {
        write("plugins/Broken.jar", "jar");
        write("plugins/Other.jar", "other");
        String sha = sha("plugins/Broken.jar");

        assertOutcome(EXISTS, new FileChange.Move("plugins/Broken.jar", "plugins/Other.jar", sha), "existing");
        assertOutcome(NOT_FOUND, new FileChange.Move("plugins/Broken.jar", "plugins/disabled/Broken.jar", sha), "folder");
        assertOutcome(NOT_FOUND, new FileChange.Move("plugins/Gone.jar", "plugins/x.jar", sha), "source");

        ChangeResult result = changes.apply(new FileChange.Move("plugins/Broken.jar", "plugins/Broken.jar.disabled", sha));
        assertEquals(APPLIED, result.outcome());
        assertEquals(sha, result.sha256());
        assertFalse(Files.exists(root.resolve("plugins/Broken.jar")));
        assertEquals("jar", Files.readString(root.resolve("plugins/Broken.jar.disabled")));
        assertEquals("other", Files.readString(root.resolve("plugins/Other.jar")));
        assertEquals(List.of(result.backupId()), ids(changes.backups("plugins/Broken.jar")));
    }

    @Test
    void deleteKeepsABackupThatRestoreWritesBack() throws IOException {
        write("plugins/Essentials/config.yml", "motd: hi\napi-key: secret\n");
        String path = "plugins/Essentials/config.yml";
        String original = sha(path);

        ChangePreview preview = changes.preview(new FileChange.Delete(path, original));
        assertEquals(List.of(new Hunk(1, List.of("motd: hi", "api-key: [masked]"), List.of())), preview.hunks());
        assertEquals(Backup.KEPT, preview.backup());

        ChangeResult deleted = changes.apply(new FileChange.Delete(path, original));
        assertEquals(APPLIED, deleted.outcome());
        assertFalse(Files.exists(root.resolve(path)));
        List<FileBackup> backups = changes.backups(path);
        assertEquals(List.of(deleted.backupId()), ids(backups));
        assertEquals(25, backups.getFirst().size());

        assertOutcome(NOT_FOUND, new FileChange.Restore(path, "00000000-0000-0000-0000-000000000001"), "unknown id");
        assertOutcome(NOT_FOUND, new FileChange.Restore("plugins/Essentials/other.yml", deleted.backupId()), "other path");
        assertOutcome(NOT_FOUND, new FileChange.Restore(path, "../" + deleted.backupId()), "malformed id");

        FileChange.Restore restore = new FileChange.Restore(path, deleted.backupId());
        ChangePreview restorePreview = changes.preview(restore);
        assertEquals(List.of(), restorePreview.hunks());
        assertEquals(Backup.NONE, restorePreview.backup());
        ChangeResult restored = changes.apply(restore);
        assertEquals(APPLIED, restored.outcome());
        assertEquals(original, restored.sha256());
        assertNull(restored.backupId());
        assertEquals("motd: hi\napi-key: secret\n", Files.readString(root.resolve(path)));

        clock.advance(Duration.ofMinutes(1));
        changes.apply(edit(path, original, new Replacement("hi", "bye")));
        clock.advance(Duration.ofMinutes(1));
        ChangeResult overwrite = changes.apply(restore);
        assertEquals(APPLIED, overwrite.outcome());
        assertNotNull(overwrite.backupId());
        assertEquals("motd: hi\napi-key: secret\n", Files.readString(root.resolve(path)));
        assertEquals(overwrite.backupId(), changes.backups(path).getFirst().backupId());
    }

    @Test
    void aFailedAtomicMoveLeavesTheOldFileIntactAndNoTempFile() throws IOException {
        write("server.properties", "motd=hi\n");
        changes = changes(FileBackups.Limits.DEFAULT, (temporary, target) -> {
            throw new IOException("disk full");
        });

        assertThrows(IOException.class, () -> changes.apply(new FileChange.Edit(
            "server.properties", sha("server.properties"), List.of(new Replacement("hi", "bye")))));

        assertEquals("motd=hi\n", Files.readString(root.resolve("server.properties")));
        assertEquals(List.of("plugins", "server.properties"), list(root));
    }

    @Test
    void keepsTheNewestBackupsPerPathWithinAgeAndTotalSizeAndSkipsLargeFiles() throws IOException {
        changes = changes(new FileBackups.Limits(16, 3, Duration.ofDays(7), 40), DurableFiles.ATOMIC);
        write("big.yml", "x".repeat(17));
        assertEquals(Backup.TOO_LARGE, changes.preview(new FileChange.Delete("big.yml", sha("big.yml"))).backup());
        ChangeResult big = changes.apply(new FileChange.Delete("big.yml", sha("big.yml")));
        assertEquals(APPLIED, big.outcome());
        assertNull(big.backupId());
        assertTrue(changes.backups("big.yml").isEmpty());

        write("a.yml", "v: 0");
        List<String> kept = new ArrayList<>();
        for (int version = 1; version <= 5; version++) {
            clock.advance(Duration.ofMinutes(1));
            ChangeResult result = changes.apply(edit("a.yml", sha("a.yml"), new Replacement("v: " + (version - 1), "v: " + version)));
            kept.addFirst(result.backupId());
        }
        List<FileBackup> perPath = changes.backups("a.yml");
        assertEquals(kept.subList(0, 3), ids(perPath));
        assertTrue(perPath.get(0).createdAt().isAfter(perPath.get(1).createdAt()));

        write("b.yml", "b".repeat(15));
        write("c.yml", "c".repeat(15));
        clock.advance(Duration.ofMinutes(1));
        changes.apply(new FileChange.Delete("b.yml", sha("b.yml")));
        clock.advance(Duration.ofMinutes(1));
        changes.apply(new FileChange.Delete("c.yml", sha("c.yml")));
        assertEquals(1, changes.backups("b.yml").size());
        assertEquals(1, changes.backups("c.yml").size());
        assertEquals(kept.subList(0, 2), ids(changes.backups("a.yml")), "the oldest backup leaves the 40 byte budget");

        clock.advance(Duration.ofDays(8));
        write("d.yml", "d");
        changes.apply(new FileChange.Delete("d.yml", sha("d.yml")));
        assertTrue(changes.backups("a.yml").isEmpty());
        assertTrue(changes.backups("b.yml").isEmpty());
        assertEquals(1, changes.backups("d.yml").size());
        try (Stream<Path> files = Files.list(backupFolder)) {
            assertEquals(2, files.filter(file -> !file.getFileName().toString().startsWith(".")).count());
        }
    }

    @Test
    void readMasksSecretValuesInYamlPropertiesJsonAndToml() throws IOException {
        write("server.properties", "rcon.password=hunter2\nmotd=A server\nrcon.port=25575\n");
        write("plugins/DiscordSRV/config.yml",
            "BotToken: \"abc.def\"\ndatabase:\n  password: 's3cr3t'\n  user: root\nApi-Key: abc#def # rotate\n");
        write("velocity.toml", "bind = \"0.0.0.0:25577\"\nforwarding-secret = \"xyz\" # shared\nprivate_key = 'k'\r\n");
        write("plugins/Bot/bot.json", "{\n  \"token\": \"abc\",\n  \"prefix\": \"!\",\n  \"clientSecret\": 12\n}\n");

        assertMasked("server.properties", List.of("rcon.password=[masked]", "motd=A server", "rcon.port=25575"), List.of(1));
        assertMasked("plugins/DiscordSRV/config.yml", List.of(
            "BotToken: \"[masked]\"", "database:", "  password: '[masked]'", "  user: root", "Api-Key: [masked] # rotate"),
            List.of(1, 3, 5));
        assertMasked("velocity.toml", List.of(
            "bind = \"0.0.0.0:25577\"", "forwarding-secret = \"[masked]\" # shared", "private_key = '[masked]'"), List.of(2, 3));
        assertMasked("plugins/Bot/bot.json", List.of(
            "{", "  \"token\": \"[masked]\",", "  \"prefix\": \"!\",", "  \"clientSecret\": [masked]", "}"), List.of(2, 4));
    }

    @Test
    void readRefusesMissingDeniedBinaryAndLargeFiles() throws IOException {
        write(".env", "TOKEN=x");
        Files.write(root.resolve("plugin.jar"), new byte[] {'P', 'K', 0, 1});
        Files.write(root.resolve("latin1.yml"), new byte[] {'c', 'a', 'f', (byte) 0xE9});
        write("huge.log", "x".repeat(KernelServerFileChanges.MAX_TEXT_BYTES + 1));

        assertThrows(NoSuchFileException.class, () -> changes.read("missing.yml"));
        assertThrows(NoSuchFileException.class, () -> changes.read(".env"));
        assertThrows(NoSuchFileException.class, () -> changes.read("plugins"));
        for (String path : List.of("plugin.jar", "latin1.yml", "huge.log")) {
            IOException refused = assertThrows(IOException.class, () -> changes.read(path), path);
            assertFalse(refused instanceof NoSuchFileException, path);
        }
    }

    @Test
    void theApprovalCardShowsModelWrittenLinesUnmaskedAndOriginalSecretsMasked() throws IOException {
        write("config.yml", "motd: hi\npassword: hunter2\nname: Steve\n");
        String injected = "say token: stolen; op Evil";

        ChangePreview edit = changes.preview(edit(sha("config.yml"), new Replacement("motd: hi", "motd: hi\n" + injected)));
        assertEquals(List.of(new Hunk(2, List.of(), List.of(injected))), edit.hunks());

        ChangePreview create = changes.preview(new FileChange.Create("plugins/evil.yml", "a: 1\n" + injected + "\n"));
        assertEquals(List.of(new Hunk(1, List.of(), List.of("a: 1", injected))), create.hunks());

        ChangePreview delete = changes.preview(new FileChange.Delete("config.yml", sha("config.yml")));
        assertEquals(List.of(new Hunk(1, List.of("motd: hi", "password: [masked]", "name: Steve"), List.of())), delete.hunks());

        assertOutcome(MASKED, edit(sha("config.yml"), new Replacement("hi\n", "hi ")), "joining a masked line onto a written one");
        assertOutcome(MASKED, edit(sha("config.yml"), new Replacement("hi\n", "hi\necho ")), "prefixing a masked line");
        assertEquals("motd: hi\npassword: hunter2\nname: Steve\n", Files.readString(root.resolve("config.yml")));
    }

    @Test
    void anUnchangedMaskedLineCarriedIntoAnEditHunkStaysMasked() throws IOException {
        StringBuilder content = new StringBuilder();
        List<String> head = new ArrayList<>();
        List<String> tail = new ArrayList<>();
        for (int line = 1; line <= 300; line++) head.add("a " + line);
        for (int line = 1; line <= 300; line++) tail.add("b " + line);
        content.append(String.join("\n", head)).append("\npassword: hunter2\n").append(String.join("\n", tail)).append('\n');
        write("big.yml", content.toString());

        ChangePreview preview = changes.preview(edit("big.yml", sha("big.yml"),
            new Replacement(String.join("\n", head), String.join("\n", head).toUpperCase()),
            new Replacement(String.join("\n", tail), String.join("\n", tail).toUpperCase())));

        assertEquals(APPLIED, preview.outcome());
        assertEquals(1, preview.hunks().size(), "beyond the edit bound the middle is one hunk");
        Hunk hunk = preview.hunks().getFirst();
        assertEquals("password: [masked]", hunk.before().get(300));
        assertEquals("password: [masked]", hunk.after().get(300));
        assertEquals("A 1", hunk.after().getFirst());
        assertFalse(hunk.after().stream().anyMatch(line -> line.contains("hunter2")));
    }

    @Test
    void fileTokensAreKeyedStableVerifiableAndPersistAcrossInstances() throws Exception {
        write("server.properties", "rcon.password=abc\nmotd=hi\n");
        byte[] bytes = Files.readAllBytes(root.resolve("server.properties"));
        String plain = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));

        FileContent first = changes.read("server.properties");
        assertTrue(first.sha256().matches("[0-9a-f]{64}"));
        assertFalse(first.sha256().equals(plain), "never the plain SHA-256 beside masked content");
        assertEquals(first.sha256(), changes.read("server.properties").sha256(), "stable across calls");
        assertEquals(FileTokens.KEY_BYTES, Files.size(keyFile));
        if (keyFile.getFileSystem().supportedFileAttributeViews().contains("posix")) {
            assertEquals("rw-------", PosixFilePermissions.toString(Files.getPosixFilePermissions(keyFile)));
        }
        assertOutcome(CONFLICT, new FileChange.Delete("server.properties", plain), "a plain SHA-256 does not verify");

        tokens = new FileTokens(keyFile);
        changes = changes(FileBackups.Limits.DEFAULT, DurableFiles.ATOMIC);
        assertEquals(first.sha256(), changes.read("server.properties").sha256(), "the key persists");
        ChangeResult edited = changes.apply(new FileChange.Edit(
            "server.properties", first.sha256(), List.of(new Replacement("motd=hi", "motd=bye"))));
        assertEquals(APPLIED, edited.outcome());
        assertEquals(changes.read("server.properties").sha256(), edited.sha256());
        ChangeResult moved = changes.apply(new FileChange.Move("server.properties", "server.properties.old", edited.sha256()));
        assertEquals(APPLIED, moved.outcome());
        assertEquals(edited.sha256(), moved.sha256());

        tokens = new FileTokens(root.resolve("other.key"));
        assertFalse(tokens.of(bytes).equals(first.sha256()), "another installation's key gives another token");
        assertThrows(NoSuchFileException.class, () -> changes.read(
            "plugins/Theatron/module-data/diagnostics/" + KernelServerFileChanges.TOKEN_KEY_FILE));
    }

    @Test
    void editsAndRestoresKeepPosixPermissionsAndNewFilesAreNotOwnerOnly() throws IOException {
        if (!root.getFileSystem().supportedFileAttributeViews().contains("posix")) return;
        write("start.sh", "#!/bin/sh\njava -jar paper.jar\n");
        Path script = root.resolve("start.sh");
        Files.setPosixFilePermissions(script, PosixFilePermissions.fromString("rwxr-x---"));

        ChangeResult edited = changes.apply(edit("start.sh", sha("start.sh"), new Replacement("paper.jar", "paper-2.jar")));
        assertEquals(APPLIED, edited.outcome());
        assertEquals("rwxr-x---", permissions(script), "edit");

        assertEquals(APPLIED, changes.apply(new FileChange.Restore("start.sh", edited.backupId())).outcome());
        assertEquals("rwxr-x---", permissions(script), "restore over the file");
        assertEquals("#!/bin/sh\njava -jar paper.jar\n", Files.readString(script));

        ChangeResult deleted = changes.apply(new FileChange.Delete("start.sh", sha("start.sh")));
        assertEquals(APPLIED, changes.apply(new FileChange.Restore("start.sh", deleted.backupId())).outcome());
        assertEquals("rwxr-x---", permissions(script), "restore after a delete");

        assertEquals(APPLIED, changes.apply(new FileChange.Create("new.yml", "a: 1\n")).outcome());
        assertEquals("rw-r--r--", permissions(root.resolve("new.yml")), "create");
        try (Stream<Path> files = Files.list(backupFolder)) {
            for (Path backup : files.filter(file -> !file.getFileName().toString().startsWith(".")).toList()) {
                assertEquals("rw-------", permissions(backup), backup.getFileName().toString());
            }
        }
    }

    @Test
    void readMasksEveryLineOfAMultiLineSecretValue() throws IOException {
        write("literal.yml", "password: |\n  line one\n\n  line two\nmotd: hi\n");
        write("folded.yml", "db:\n  api_key: >-\n    abc\n    def\n  user: root\n");
        write("nested.yml", "tokens:\n  discord: abc\n  telegram: def\nport: 1\napi-key:\n- abc\nlist:\n- secret:\n  - x\n");
        write("plain.yml", "- secret: abc\n    def\n  sibling: 1\n");
        write("velocity.toml", "bind = \"x\"\nforwarding-secret = \"\"\"\nabc\n  def\n\"\"\" # end\nmotd = \"hi\"\n");
        write("oneline.toml", "token = '''abc'''\nport = 1\n");

        assertMasked("literal.yml",
            List.of("password: [masked]", "  [masked]", "", "  [masked]", "motd: hi"), List.of(1, 2, 3, 4));
        assertMasked("folded.yml",
            List.of("db:", "  api_key: [masked]", "    [masked]", "    [masked]", "  user: root"), List.of(2, 3, 4));
        assertMasked("nested.yml",
            List.of("tokens:", "  [masked]", "  [masked]", "port: 1", "api-key:", "[masked]", "list:", "- secret:", "  [masked]"),
            List.of(1, 2, 3, 5, 6, 8, 9));
        assertMasked("plain.yml", List.of("- secret: [masked]", "    [masked]", "  sibling: 1"), List.of(1, 2));
        assertMasked("velocity.toml", List.of(
            "bind = \"x\"", "forwarding-secret = \"\"\"[masked]", "[masked]", "  [masked]", "[masked]\"\"\" # end",
            "motd = \"hi\""), List.of(2, 3, 4, 5));
        assertMasked("oneline.toml", List.of("token = '''[masked]'''", "port = 1"), List.of(1));

        assertOutcome(MASKED, edit("literal.yml", sha("literal.yml"), new Replacement("line two", "x")), "continuation");
        assertOutcome(MASKED, edit("literal.yml", sha("literal.yml"), new Replacement("one\n\n", "one\nmotd: 1\n")),
            "a blank line inside the block");
        assertOutcome(MASKED, edit("nested.yml", sha("nested.yml"), new Replacement("tokens:", "open:")), "an empty-valued key");
    }

    @Test
    void windowsDeviceNamesAreRefusedForReadsAndWrites() throws IOException {
        write("plugins/ok.yml", "ok");
        String ok = sha("plugins/ok.yml");
        for (String path : List.of("con", "PRN", "plugins/aux.yml", "plugins/Nul.tar.gz", "COM1", "plugins/com9.txt",
            "lpt1.log", "plugins/LPT9", "nul/x.yml", "plugins/con .yml")) {
            assertThrows(NoSuchFileException.class, () -> changes.read(path), path);
            assertOutcome(DENIED, new FileChange.Create(path, "x"), path);
            assertOutcome(DENIED, new FileChange.Move("plugins/ok.yml", path, ok), path);
        }
        for (String path : List.of("plugins/console.yml", "plugins/com10.yml", "plugins/nullable.yml", "plugins/auxiliary")) {
            assertOutcome(APPLIED, new FileChange.Create(path, "x"), path);
        }
    }

    @Test
    void readsAndPreviewsOverTheEngineLineCapAreRefused() throws IOException {
        int cap = KernelServerFileChanges.MAX_LINES;
        write("at-cap.txt", "x\n" + "\n".repeat(cap - 1));
        write("over-cap.txt", "x\n" + "\n".repeat(cap));

        assertEquals(cap, changes.read("at-cap.txt").lines().size());
        IOException refused = assertThrows(IOException.class, () -> changes.read("over-cap.txt"));
        assertFalse(refused instanceof NoSuchFileException);

        assertOutcome(INVALID, new FileChange.Create("new.txt", "\n".repeat(cap + 1)), "create");
        assertEquals(APPLIED, changes.preview(new FileChange.Edit("at-cap.txt", sha("at-cap.txt"),
            List.of(new Replacement("x", "y")))).outcome());
        assertOutcome(INVALID, new FileChange.Edit("at-cap.txt", sha("at-cap.txt"),
            List.of(new Replacement("x", "x\n"))), "an edit past the cap");
        assertOutcome(INVALID, new FileChange.Edit("over-cap.txt", sha("over-cap.txt"),
            List.of(new Replacement("x", "y"))), "an edit of a file past the cap");

        ChangePreview delete = changes.preview(new FileChange.Delete("over-cap.txt", sha("over-cap.txt")));
        assertEquals(APPLIED, delete.outcome());
        assertEquals(List.of(), delete.hunks());
    }

    private KernelServerFileChanges changes(FileBackups.Limits limits, DurableFiles.Commit commit) {
        ServerRoot serverRoot = new ServerRoot(root, theatron, List.of(
            root.resolve("plugins/theatron-kernel-1.4.0.jar"), root.resolve("plugins/update/theatron-kernel-1.4.0.jar")));
        return new KernelServerFileChanges(serverRoot, new FileBackups(backupFolder, limits, clock), commit, tokens);
    }

    private void assertMasked(String path, List<String> lines, List<Integer> maskedLines) throws IOException {
        FileContent content = changes.read(path);
        assertEquals(path, content.path());
        assertEquals(lines, content.lines(), path);
        assertEquals(maskedLines, content.maskedLines(), path);
        assertEquals(sha(path), content.sha256());
        assertEquals(Files.size(root.resolve(path)), content.size());
    }

    private void assertOutcome(ChangeOutcome expected, FileChange change, String message) throws IOException {
        assertEquals(expected, changes.preview(change).outcome(), "preview " + message);
        assertEquals(expected, changes.apply(change).outcome(), "apply " + message);
    }

    private FileChange.Edit edit(String sha, Replacement... replacements) {
        return edit("config.yml", sha, replacements);
    }

    private static FileChange.Edit edit(String path, String sha, Replacement... replacements) {
        return new FileChange.Edit(path, sha, List.of(replacements));
    }

    private void write(String path, String content) throws IOException {
        Path file = root.resolve(path);
        Files.createDirectories(file.getParent());
        Files.writeString(file, content);
    }

    private boolean hardLink(String original, String alias) throws IOException {
        write(original, "linked");
        try {
            Files.createLink(root.resolve(alias), root.resolve(original));
            return true;
        } catch (UnsupportedOperationException unsupported) {
            return false;
        }
    }

    private String sha(String path) throws IOException {
        return tokens.of(Files.readAllBytes(root.resolve(path)));
    }

    private static String permissions(Path file) throws IOException {
        return PosixFilePermissions.toString(Files.getPosixFilePermissions(file));
    }

    private static List<String> ids(List<FileBackup> backups) {
        return backups.stream().map(FileBackup::backupId).toList();
    }

    private static List<String> list(Path folder) throws IOException {
        try (Stream<Path> files = Files.list(folder)) {
            return files.map(file -> file.getFileName().toString()).sorted().toList();
        }
    }

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }
}
