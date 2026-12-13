package com.apeyron.theatron.plugin.files;

import static com.apeyron.theatron.api.files.ChangeOutcome.APPLIED;
import static com.apeyron.theatron.api.files.ChangeOutcome.CONFLICT;
import static com.apeyron.theatron.api.files.ChangeOutcome.DENIED;
import static com.apeyron.theatron.api.files.ChangeOutcome.EXISTS;
import static com.apeyron.theatron.api.files.ChangeOutcome.INVALID;
import static com.apeyron.theatron.api.files.ChangeOutcome.MASKED;
import static com.apeyron.theatron.api.files.ChangeOutcome.NOT_FOUND;

import com.apeyron.theatron.api.files.ChangeOutcome;
import com.apeyron.theatron.api.files.ChangePreview;
import com.apeyron.theatron.api.files.ChangePreview.Backup;
import com.apeyron.theatron.api.files.ChangePreview.Hunk;
import com.apeyron.theatron.api.files.ChangeResult;
import com.apeyron.theatron.api.files.FileBackup;
import com.apeyron.theatron.api.files.FileChange;
import com.apeyron.theatron.api.files.FileContent;
import com.apeyron.theatron.api.files.ServerFileChanges;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Clock;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * The kernel's server-root write surface (ADR-0130), handed only to the {@link #MODULE_ID} module. Every
 * change is planned the same way for a preview and an apply, so an approved preview is what applies.
 */
public final class KernelServerFileChanges implements ServerFileChanges {
    public static final String MODULE_ID = "diagnostics";
    static final int MAX_TEXT_BYTES = 256 * 1024;
    /** The engine drops a file content frame, or a preview side, of more lines than this. */
    static final int MAX_LINES = 20_000;
    static final int MAX_REPLACEMENTS = 20;
    /** The per-installation {@link FileTokens} key, beside the backups; `.key` is read-denied at any depth. */
    static final String TOKEN_KEY_FILE = "file-tokens.key";
    private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");

    private final ServerRoot root;
    private final FileBackups backups;
    private final DurableFiles.Commit commit;
    private final FileTokens tokens;

    /**
     * @param kernelJars the running kernel jar and its staged update, never writable
     * @param backups    the Diagnostics Module's backup folder, inside the Theatron plugin folder; its parent
     *                   holds the {@link #TOKEN_KEY_FILE}
     */
    public KernelServerFileChanges(
        Path root, Path theatronFolder, Collection<Path> kernelJars, Path backups, Clock clock
    ) {
        this(
            new ServerRoot(root, theatronFolder, kernelJars),
            new FileBackups(backups, FileBackups.Limits.DEFAULT, clock),
            DurableFiles.ATOMIC,
            new FileTokens(backups.toAbsolutePath().normalize().resolveSibling(TOKEN_KEY_FILE)));
    }

    KernelServerFileChanges(ServerRoot root, FileBackups backups, DurableFiles.Commit commit, FileTokens tokens) {
        this.root = root;
        this.backups = backups;
        this.commit = commit;
        this.tokens = tokens;
    }

    @Override
    public FileContent read(String path) throws IOException {
        List<String> segments = ServerRoot.segments(path);
        Path file = root.resolve(segments, path);
        BasicFileAttributes attributes = ServerRoot.attributes(file);
        if (attributes == null || !attributes.isRegularFile()) throw new NoSuchFileException(path);
        Text text = text(file, attributes.size());
        if (text == null) throw new IOException("Not a UTF-8 text file of at most 256 KB: " + path);
        if (text.lines().size() > MAX_LINES) throw new IOException("Text file over " + MAX_LINES + " lines: " + path);
        SecretMasking.Masked masked = SecretMasking.mask(text.lines());
        return new FileContent(
            String.join("/", segments), tokens.of(text.bytes()), text.bytes().length,
            masked.lines(), masked.maskedLines());
    }

    @Override
    public List<FileBackup> backups(String path) throws IOException {
        List<String> segments = ServerRoot.segments(path);
        if (segments.isEmpty() || root.writeDenied(segments)) throw new NoSuchFileException(path);
        return backups.list(String.join("/", segments));
    }

    @Override
    public ChangePreview preview(FileChange change) throws IOException {
        return plan(change).preview();
    }

    @Override
    public ChangeResult apply(FileChange change) throws IOException {
        Plan plan = plan(change);
        if (plan.preview().outcome() != APPLIED) return ChangeResult.of(plan.preview().outcome());
        ChangeResult result = plan.action().run();
        backups.prune();
        return result;
    }

    private Plan plan(FileChange change) throws IOException {
        try {
            return switch (change) {
                case FileChange.Edit edit -> edit(edit);
                case FileChange.Create create -> create(create);
                case FileChange.Delete delete -> delete(delete);
                case FileChange.Move move -> move(move);
                case FileChange.Restore restore -> restore(restore);
            };
        } catch (Refused refused) {
            return new Plan(new ChangePreview(refused.outcome, List.of(), 0, Backup.NONE), null);
        }
    }

    private Plan edit(FileChange.Edit edit) throws IOException, Refused {
        requireSha256(edit.expectedSha256());
        List<FileChange.Replacement> replacements = edit.replacements();
        if (replacements.isEmpty() || replacements.size() > MAX_REPLACEMENTS) throw new Refused(INVALID);
        for (FileChange.Replacement replacement : replacements) {
            if (replacement.find() == null || replacement.find().isEmpty() || replacement.replace() == null) {
                throw new Refused(INVALID);
            }
        }
        Target target = existing(edit.path());
        Text current = requireText(target);
        requireUnchanged(tokens.of(current.bytes()), edit.expectedSha256());

        String content = current.content();
        for (FileChange.Replacement replacement : replacements) content = replace(content, replacement);
        byte[] bytes = requireTextBytes(content);
        List<String> after = requireLines(TextLines.split(content));
        SecretMasking.Masked before = SecretMasking.mask(current.lines());
        List<Hunk> hunks = LineDiff.hunks(current.lines(), after, before.lines(), shownAfter(current.lines(), before, after));
        Backup backup = backupFor(target);
        return new Plan(new ChangePreview(APPLIED, hunks, target.size(), backup), () -> {
            String backupId = keep(target, backup);
            String token = DurableFiles.replace(
                target.file(), new ByteArrayInputStream(bytes), commit, tokens, DurableFiles.SHARED);
            return new ChangeResult(APPLIED, token, backupId);
        });
    }

    /**
     * The approver sees the model-written side of an edit as written: masking it would hide an injected line
     * such as {@code say token: x; op Evil}, and nothing in it is secret to the model that wrote it. The one
     * exception is a line byte-identical to a masked line of the current file (unchanged context carried into
     * a hunk), which is shown as that line was masked.
     */
    private static List<String> shownAfter(List<String> current, SecretMasking.Masked masked, List<String> after) {
        Map<String, String> maskedOriginals = new HashMap<>();
        for (int line : masked.maskedLines()) maskedOriginals.putIfAbsent(current.get(line - 1), masked.lines().get(line - 1));
        return after.stream().map(line -> maskedOriginals.getOrDefault(line, line)).toList();
    }

    /**
     * One exact, unique, unmasked replacement against the content as the earlier replacements left it. A find
     * ending in a line break also touches the next line, since replacing that break joins or prefixes it; that
     * would carry a masked value into a model-written line the preview shows unmasked.
     */
    private static String replace(String content, FileChange.Replacement replacement) throws Refused {
        String find = replacement.find();
        int at = content.indexOf(find);
        if (at < 0 || content.indexOf(find, at + 1) >= 0) throw new Refused(INVALID);
        int first = TextLines.lineAt(content, at);
        int last = TextLines.lineAt(content, at + find.length() - 1) + (find.endsWith("\n") ? 1 : 0);
        for (int line : SecretMasking.mask(TextLines.split(content)).maskedLines()) {
            if (line >= first && line <= last) throw new Refused(MASKED);
        }
        return content.substring(0, at) + replacement.replace() + content.substring(at + find.length());
    }

    private Plan create(FileChange.Create create) throws IOException, Refused {
        Target target = target(create.path());
        if (target.exists()) throw new Refused(EXISTS);
        if (create.content() == null) throw new Refused(INVALID);
        byte[] bytes = requireTextBytes(create.content());
        List<String> lines = requireLines(TextLines.split(create.content()));
        // Model-written content is shown as written, so the approver sees every line that will exist.
        List<Hunk> hunks = lines.isEmpty() ? List.of() : List.of(new Hunk(1, List.of(), lines));
        return new Plan(new ChangePreview(APPLIED, hunks, bytes.length, Backup.NONE), () -> {
            String token = DurableFiles.replace(
                target.file(), new ByteArrayInputStream(bytes), commit, tokens, DurableFiles.SHARED);
            return new ChangeResult(APPLIED, token, null);
        });
    }

    private Plan delete(FileChange.Delete delete) throws IOException, Refused {
        requireSha256(delete.expectedSha256());
        Target target = existing(delete.path());
        requireUnchanged(tokens.of(target.file()), delete.expectedSha256());
        Text text = text(target.file(), target.size());
        // Like a binary file, a text file too long for a preview frame is deleted without its lines shown.
        List<Hunk> hunks = text == null || text.lines().isEmpty() || text.lines().size() > MAX_LINES
            ? List.of()
            : List.of(new Hunk(1, SecretMasking.mask(text.lines()).lines(), List.of()));
        Backup backup = backupFor(target);
        return new Plan(new ChangePreview(APPLIED, hunks, target.size(), backup), () -> {
            String backupId = keep(target, backup);
            Files.delete(target.file());
            DurableFiles.syncFolder(target.file().getParent());
            return new ChangeResult(APPLIED, null, backupId);
        });
    }

    private Plan move(FileChange.Move move) throws IOException, Refused {
        requireSha256(move.expectedSha256());
        Target from = existing(move.from());
        Target to = target(move.to());
        if (to.exists()) throw new Refused(EXISTS);
        requireUnchanged(tokens.of(from.file()), move.expectedSha256());
        Backup backup = backupFor(from);
        return new Plan(new ChangePreview(APPLIED, List.of(), from.size(), backup), () -> {
            String backupId = keep(from, backup);
            // A destination that appeared while the backup was written is refused here, and Files.move without
            // REPLACE_EXISTING checks again before its rename. ATOMIC_MOVE is not used: a POSIX rename replaces an
            // existing file silently. What remains is the window between that last check and the rename itself.
            if (ServerRoot.attributes(to.file()) != null) return new ChangeResult(EXISTS, null, backupId);
            try {
                Files.move(from.file(), to.file());
            } catch (FileAlreadyExistsException appeared) {
                return new ChangeResult(EXISTS, null, backupId);
            }
            DurableFiles.syncFolder(to.file().getParent());
            DurableFiles.syncFolder(from.file().getParent());
            return new ChangeResult(APPLIED, move.expectedSha256(), backupId);
        });
    }

    private Plan restore(FileChange.Restore restore) throws IOException, Refused {
        Target target = target(restore.path());
        FileBackups.Stored stored = uuid(restore.backupId()) ? backups.find(restore.backupId()) : null;
        if (stored == null || !stored.path().equals(target.path())) throw new Refused(NOT_FOUND);
        Backup backup = target.exists() ? backupFor(target) : Backup.NONE;
        return new Plan(new ChangePreview(APPLIED, List.of(), stored.size(), backup), () -> {
            String backupId = keep(target, backup);
            try (InputStream content = Files.newInputStream(stored.data(), LinkOption.NOFOLLOW_LINKS)) {
                String token = DurableFiles.replace(target.file(), content, commit, tokens,
                    stored.permissions() == null ? DurableFiles.SHARED : stored.permissions());
                return new ChangeResult(APPLIED, token, backupId);
            }
        });
    }

    /**
     * A writable path whose folders all exist without a link on the way; the file itself may be absent.
     * A link, a hard-link alias or a malformed path is {@code denied}; a folder or special file is {@code invalid}.
     */
    private Target target(String path) throws IOException, Refused {
        List<String> segments;
        try {
            segments = ServerRoot.segments(path);
        } catch (NoSuchFileException malformed) {
            throw new Refused(DENIED);
        }
        if (segments.isEmpty() || root.writeDenied(segments)) throw new Refused(DENIED);
        Path current = root.root();
        for (String folder : segments.subList(0, segments.size() - 1)) {
            current = current.resolve(folder);
            BasicFileAttributes attributes = ServerRoot.attributes(current);
            if (attributes == null || attributes.isRegularFile()) throw new Refused(NOT_FOUND);
            if (!attributes.isDirectory()) throw new Refused(DENIED);
        }
        Path file = current.resolve(segments.getLast());
        BasicFileAttributes attributes = ServerRoot.attributes(file);
        if (attributes != null) {
            if (attributes.isSymbolicLink() || attributes.isOther()) throw new Refused(DENIED);
            if (!attributes.isRegularFile()) throw new Refused(INVALID);
            if (root.aliased(file)) throw new Refused(DENIED);
        }
        return new Target(String.join("/", segments), file, attributes);
    }

    private Target existing(String path) throws IOException, Refused {
        Target target = target(path);
        if (!target.exists()) throw new Refused(NOT_FOUND);
        return target;
    }

    private Backup backupFor(Target target) {
        return backups.keeps(target.size()) ? Backup.KEPT : Backup.TOO_LARGE;
    }

    private String keep(Target target, Backup backup) throws IOException {
        return backup == Backup.KEPT ? backups.keep(target.path(), target.file()) : null;
    }

    private static Text requireText(Target target) throws IOException, Refused {
        Text text = text(target.file(), target.size());
        if (text == null) throw new Refused(INVALID);
        requireLines(text.lines());
        return text;
    }

    /** The file as text, or null when it is larger than 256 KB or not UTF-8 without NUL. */
    private static Text text(Path file, long size) throws IOException {
        if (size > MAX_TEXT_BYTES) return null;
        byte[] bytes;
        try (InputStream input = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            bytes = input.readNBytes(MAX_TEXT_BYTES + 1);
        }
        if (bytes.length > MAX_TEXT_BYTES) return null;
        String content = TextLines.decode(bytes);
        return content == null ? null : new Text(bytes, content, TextLines.split(content));
    }

    private static byte[] requireTextBytes(String content) throws Refused {
        byte[] bytes = TextLines.encode(content);
        if (bytes == null || bytes.length > MAX_TEXT_BYTES) throw new Refused(INVALID);
        return bytes;
    }

    private static void requireSha256(String sha256) throws Refused {
        if (sha256 == null || !SHA256.matcher(sha256).matches()) throw new Refused(INVALID);
    }

    private static void requireUnchanged(String actual, String expected) throws Refused {
        if (!FileTokens.same(actual, expected)) throw new Refused(CONFLICT);
    }

    private static List<String> requireLines(List<String> lines) throws Refused {
        if (lines.size() > MAX_LINES) throw new Refused(INVALID);
        return lines;
    }

    private static boolean uuid(String value) {
        try {
            return value != null && UUID.fromString(value).toString().equals(value);
        } catch (IllegalArgumentException malformed) {
            return false;
        }
    }

    private record Target(String path, Path file, BasicFileAttributes attributes) {
        boolean exists() {
            return attributes != null;
        }

        long size() {
            return attributes.size();
        }
    }

    private record Text(byte[] bytes, String content, List<String> lines) {}

    private record Plan(ChangePreview preview, Action action) {}

    @FunctionalInterface
    private interface Action {
        ChangeResult run() throws IOException;
    }

    private static final class Refused extends Exception {
        private final ChangeOutcome outcome;

        Refused(ChangeOutcome outcome) {
            super(outcome.wire(), null, false, false);
            this.outcome = outcome;
        }
    }
}
