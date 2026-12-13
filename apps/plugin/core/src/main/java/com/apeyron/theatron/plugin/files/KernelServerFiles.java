package com.apeyron.theatron.plugin.files;

import com.apeyron.theatron.api.files.FileEntry;
import com.apeyron.theatron.api.files.FileListing;
import com.apeyron.theatron.api.files.LogTail;
import com.apeyron.theatron.api.files.ServerFiles;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Clock;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Comparator;
import java.util.Deque;
import java.util.List;

/** The kernel's read-only server-root surface (ADR-0129), behind {@link ServerRoot}'s read deny list. */
public final class KernelServerFiles implements ServerFiles {
    public static final String LATEST_LOG = "logs/latest.log";
    public static final int MAX_LINE_CHARS = 8192;
    public static final int MAX_PAGE_SIZE = 1000;
    static final int MAX_SCANNED_ENTRIES = 100_000;

    private static final Comparator<FileEntry> LISTING_ORDER = Comparator
        .comparing((FileEntry entry) -> entry.kind() != FileEntry.Kind.DIRECTORY)
        .thenComparing(FileEntry::name, String.CASE_INSENSITIVE_ORDER)
        .thenComparing(FileEntry::name);

    private final ServerRoot root;
    private final Clock clock;

    /**
     * @param root           the server working directory
     * @param theatronFolder the Theatron plugin data folder, inside {@code root}
     */
    public KernelServerFiles(Path root, Path theatronFolder, Clock clock) {
        this.root = new ServerRoot(root, theatronFolder, List.of());
        this.clock = clock;
    }

    @Override
    public LogTail tailLatestLog(int maxLines, int maxBytes) throws IOException {
        if (maxLines < 1 || maxBytes < 1) throw new IllegalArgumentException("maxLines and maxBytes must be positive");
        Path log = root.resolve(ServerRoot.segments(LATEST_LOG), LATEST_LOG);
        if (!Files.isRegularFile(log, LinkOption.NOFOLLOW_LINKS)) throw new NoSuchFileException(LATEST_LOG);
        byte[] window;
        boolean truncated;
        try (SeekableByteChannel channel = Files.newByteChannel(log, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            long size = channel.size();
            truncated = size > maxBytes;
            long start = truncated ? size - maxBytes - 1 : 0;
            ByteBuffer buffer = ByteBuffer.allocate((int) (size - start));
            channel.position(start);
            int read;
            do {
                read = channel.read(buffer);
            } while (read > 0 && buffer.hasRemaining());
            window = Arrays.copyOf(buffer.array(), buffer.position());
        }
        int offset = 0;
        if (truncated) {
            int newline = indexOf(window, (byte) '\n');
            boolean partialOnly = newline < 0 || newline == window.length - 1;
            offset = partialOnly ? Math.min(1, window.length) : newline + 1;
        }
        String text = new String(window, offset, window.length - offset, StandardCharsets.UTF_8);
        Deque<String> lines = new ArrayDeque<>();
        int lineStart = 0;
        while (lineStart < text.length()) {
            int end = text.indexOf('\n', lineStart);
            if (end < 0) end = text.length();
            String line = text.substring(lineStart, end);
            if (line.endsWith("\r")) line = line.substring(0, line.length() - 1);
            if (line.length() > MAX_LINE_CHARS) {
                int cut = Character.isHighSurrogate(line.charAt(MAX_LINE_CHARS - 1)) ? MAX_LINE_CHARS - 1 : MAX_LINE_CHARS;
                line = line.substring(0, cut);
                truncated = true;
            }
            lines.addLast(line);
            if (lines.size() > maxLines) {
                lines.removeFirst();
                truncated = true;
            }
            lineStart = end + 1;
        }
        return new LogTail(List.copyOf(lines), truncated, clock.instant());
    }

    @Override
    public FileListing list(String relativePath, String cursor, int limit) throws IOException {
        if (limit < 1) throw new IllegalArgumentException("limit must be positive");
        List<String> segments = ServerRoot.segments(relativePath);
        Path directory = root.resolve(segments, relativePath);
        if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) throw new NoSuchFileException(relativePath);
        int offset = decodeCursor(cursor);
        List<FileEntry> entries = new ArrayList<>();
        int scanned = 0;
        try (DirectoryStream<Path> children = Files.newDirectoryStream(directory)) {
            for (Path child : children) {
                if (++scanned > MAX_SCANNED_ENTRIES) throw new IOException("Folder exceeds the listing bound");
                String name = child.getFileName().toString();
                List<String> childSegments = new ArrayList<>(segments);
                childSegments.add(name);
                if (root.readDenied(childSegments)) continue;
                FileEntry entry = entry(child, name);
                if (entry != null) entries.add(entry);
            }
        }
        entries.sort(LISTING_ORDER);
        int from = Math.min(offset, entries.size());
        int to = Math.min(from + Math.min(limit, MAX_PAGE_SIZE), entries.size());
        String nextCursor = to < entries.size() ? encodeCursor(to) : null;
        return new FileListing(String.join("/", segments), entries.subList(from, to), nextCursor);
    }

    private FileEntry entry(Path child, String name) throws IOException {
        BasicFileAttributes attributes;
        try {
            attributes = Files.readAttributes(child, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        } catch (NoSuchFileException vanished) {
            return null;
        }
        if (attributes.isDirectory()) {
            return new FileEntry(name, FileEntry.Kind.DIRECTORY, 0, attributes.lastModifiedTime().toInstant());
        }
        if (!attributes.isRegularFile() || root.aliased(child)) return null;
        return new FileEntry(name, FileEntry.Kind.FILE, attributes.size(), attributes.lastModifiedTime().toInstant());
    }

    private static String encodeCursor(int offset) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(("o" + offset).getBytes(StandardCharsets.US_ASCII));
    }

    private static int decodeCursor(String cursor) {
        if (cursor == null) return 0;
        try {
            String decoded = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.US_ASCII);
            if (!decoded.startsWith("o")) throw new IllegalArgumentException("Invalid cursor");
            int offset = Integer.parseInt(decoded.substring(1));
            if (offset < 0) throw new IllegalArgumentException("Invalid cursor");
            return offset;
        } catch (IllegalArgumentException invalid) {
            throw new IllegalArgumentException("Invalid cursor", invalid);
        }
    }

    private static int indexOf(byte[] bytes, byte value) {
        for (int index = 0; index < bytes.length; index++) if (bytes[index] == value) return index;
        return -1;
    }
}
