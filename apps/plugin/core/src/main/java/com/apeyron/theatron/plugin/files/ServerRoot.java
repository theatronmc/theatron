package com.apeyron.theatron.plugin.files;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Path parsing, deny lists and link-free resolution shared by the kernel's read and write surfaces. */
final class ServerRoot {
    /**
     * The read deny list. A denied entry is omitted from listings and a denied path is answered as not
     * found. Mirrors the launcher's Local Filesystem Explorer rules; change it only with a test.
     * <ul>
     *   <li>any dotfile or dot-folder, at any depth;</li>
     *   <li>key material and databases, by extension, at any depth;</li>
     *   <li>Theatron's own installation credential and enrollment files, and their atomic-write temp
     *       files, directly under the Theatron plugin folder;</li>
     *   <li>symbolic links, non-regular files and hard-link aliases (a regular file with more than one
     *       link, where the file system reports it).</li>
     * </ul>
     */
    static final DenyList DENY_LIST = new DenyList(
        Set.of(".pem", ".key", ".enc", ".p12", ".pfx", ".jks", ".db", ".sqlite", ".sqlite3"),
        Set.of("installation.json", "pending-installation.json", "pending-enrollment.json", "pending-unlink.json"),
        Pattern.compile("installation-.*\\.tmp"));

    private static final Pattern SHORT_NAME = Pattern.compile("~\\d");
    /** Windows opens a device for these names whatever their case or extension ({@code nul.yml} is NUL). */
    private static final Pattern DEVICE_NAME = Pattern.compile("(?i)(?:con|prn|aux|nul|com[1-9]|lpt[1-9])[ ]*(?:\\..*)?");

    private final Path root;
    private final List<String> theatronFolder;
    private final Set<List<String>> kernelJars;
    private final boolean linkCounts;

    /**
     * @param theatronFolder the Theatron plugin data folder, inside {@code root}
     * @param kernelJars     the running kernel jar and its staged update; entries outside {@code root} are ignored
     */
    ServerRoot(Path root, Path theatronFolder, Collection<Path> kernelJars) {
        this.root = root.toAbsolutePath().normalize();
        this.theatronFolder = relative(theatronFolder);
        this.kernelJars = kernelJars.stream()
            .map(this::relative)
            .filter(segments -> !segments.isEmpty() && !segments.getFirst().equals(".."))
            .collect(Collectors.toUnmodifiableSet());
        this.linkCounts = this.root.getFileSystem().supportedFileAttributeViews().contains("unix");
    }

    Path root() {
        return root;
    }

    boolean readDenied(List<String> segments) {
        return DENY_LIST.denies(segments, theatronFolder);
    }

    /** The read deny list, all of the Theatron plugin folder and the kernel jar (ADR-0130). */
    boolean writeDenied(List<String> segments) {
        if (readDenied(segments)) return true;
        List<String> lowered = segments.stream().map(ServerRoot::lower).toList();
        boolean theatron = lowered.size() >= theatronFolder.size()
            && lowered.subList(0, theatronFolder.size()).equals(theatronFolder);
        return theatron || kernelJars.contains(lowered);
    }

    /** Every segment a directory, the last optionally a regular file; nothing a link or an alias. */
    Path resolve(List<String> segments, String relativePath) throws IOException {
        if (readDenied(segments)) throw new NoSuchFileException(relativePath);
        Path current = root;
        for (int index = 0; index < segments.size(); index++) {
            current = current.resolve(segments.get(index));
            BasicFileAttributes attributes = attributes(current);
            if (attributes == null) throw new NoSuchFileException(relativePath);
            boolean last = index == segments.size() - 1;
            boolean usable = attributes.isDirectory() || (last && attributes.isRegularFile() && !aliased(current));
            if (!usable) throw new NoSuchFileException(relativePath);
        }
        return current;
    }

    /** The lstat of {@code path}, or null when nothing is there. */
    static BasicFileAttributes attributes(Path path) throws IOException {
        try {
            return Files.readAttributes(path, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        } catch (NoSuchFileException missing) {
            return null;
        }
    }

    boolean aliased(Path file) throws IOException {
        if (!linkCounts) return false;
        try {
            return ((Number) Files.getAttribute(file, "unix:nlink", LinkOption.NOFOLLOW_LINKS)).intValue() > 1;
        } catch (UnsupportedOperationException | IllegalArgumentException unsupported) {
            return false;
        }
    }

    static List<String> segments(String relativePath) throws NoSuchFileException {
        if (relativePath == null) throw new NoSuchFileException("");
        if (relativePath.isEmpty()) return List.of();
        for (int index = 0; index < relativePath.length(); index++) {
            char character = relativePath.charAt(index);
            if (Character.isISOControl(character) || character == '\\' || character == ':') {
                throw new NoSuchFileException(relativePath);
            }
        }
        List<String> segments = List.of(relativePath.split("/", -1));
        for (String segment : segments) {
            if (segment.isEmpty() || windowsAlias(segment)) throw new NoSuchFileException(relativePath);
        }
        return segments;
    }

    /**
     * `.`, `..`, trailing dots or spaces and 8.3 short names all resolve to another entry on Windows, and a
     * reserved device name resolves to a device.
     */
    private static boolean windowsAlias(String segment) {
        return segment.endsWith(".") || segment.endsWith(" ") || SHORT_NAME.matcher(segment).find()
            || DEVICE_NAME.matcher(segment).matches();
    }

    private List<String> relative(Path path) {
        Path relative = root.relativize(path.toAbsolutePath().normalize());
        List<String> segments = new ArrayList<>();
        relative.forEach(segment -> segments.add(lower(segment.toString())));
        return List.copyOf(segments);
    }

    static String lower(String value) {
        return value.toLowerCase(Locale.ROOT);
    }

    record DenyList(Set<String> extensions, Set<String> theatronFiles, Pattern theatronTempFiles) {
        /** Case-insensitive, so a case-insensitive file system cannot alias a denied name. */
        boolean denies(List<String> segments, List<String> theatronFolder) {
            for (String segment : segments) {
                String name = lower(segment);
                if (name.startsWith(".")) return true;
                int dot = name.lastIndexOf('.');
                if (dot >= 0 && extensions.contains(name.substring(dot))) return true;
            }
            if (segments.size() != theatronFolder.size() + 1) return false;
            for (int index = 0; index < theatronFolder.size(); index++) {
                if (!lower(segments.get(index)).equals(theatronFolder.get(index))) return false;
            }
            String name = lower(segments.getLast());
            return theatronFiles.contains(name) || theatronTempFiles.matcher(name).matches();
        }
    }
}
