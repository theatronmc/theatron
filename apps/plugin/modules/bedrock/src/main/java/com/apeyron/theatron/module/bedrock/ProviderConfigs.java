package com.apeyron.theatron.module.bedrock;

import com.apeyron.theatron.api.provider.ManagedProviders.Origin;

import java.io.IOException;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.List;
import java.util.OptionalInt;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The two provider configuration files this module ever writes, each by one key (ADR-0147 §6–§7),
 * and the Geyser keys it only reads. File I/O only: callers run these on the module's async
 * executor, never the main thread. Each edit reads, changes and replaces a whole file, and several
 * run at once on that executor, so the editing methods hold one lock: no edit loses another's key.
 */
final class ProviderConfigs {
    private static final Pattern NUMBERS = Pattern.compile("^(\\d+(?:\\.\\d+)*)$");

    enum GeyserSeed {
        /** {@code bedrock.clone-remote-port} is now true in Geyser's own file. */
        DONE,
        /** Geyser has not written its file yet; try again later. */
        WAITING,
        /** The file has no {@code bedrock:} block this edit understands; nothing was written. */
        UNSUPPORTED
    }

    /**
     * @param changed  the file was rewritten
     * @param problem  why Geyser's Java client is still blocked, or the file was left alone; null
     *                 when nothing stands in its way. Reported as {@code degraded}.
     */
    record ViaSync(boolean changed, String problem) {
        static final ViaSync NONE = new ViaSync(false, null);
    }

    /** The outcome of keeping one key of Geyser's own file in step with its host. */
    enum GeyserEdit {
        /** Geyser's file already says what the host needs, or there is nothing to say yet. */
        UNCHANGED,
        /** Geyser's own file was edited; a Geyser already running applies it at the next restart. */
        WRITTEN,
        /** Geyser has not started yet: a seed file holds the key, and Geyser adds its defaults. */
        CREATED,
        /** Geyser's file has no line for the key; nothing was written. */
        UNSUPPORTED
    }

    /**
     * The seed file for a Geyser that has never started on a server whose Paper expects the PROXY
     * protocol. Geyser completes a config with its defaults and saves it (configurate
     * {@code shouldCopyDefaults}); {@code config-version} is the pinned Geyser's own, so no migration
     * runs over the one key.
     */
    static final String GEYSER_PROXY_SEED = """
        # Written by Theatron before Geyser's first start (ADR-0147): Paper on this server expects the
        # PROXY protocol, so Geyser's own connection into it must send the header. Geyser adds the rest.
        config-version: 8
        advanced:
          java:
            use-haproxy-protocol: true
        """;

    private ProviderConfigs() {}

    /**
     * Paper's {@code proxies.proxy-protocol} from its global config: true only when it says so. A
     * Theatron Launcher server always has it on (ADR-0150): its front door speaks PROXY to Paper.
     */
    static boolean paperProxyProtocol(Path paperGlobal) throws IOException {
        if (!Files.isRegularFile(paperGlobal)) return false;
        return "true".equals(YamlLines.scalar(Files.readString(paperGlobal, StandardCharsets.UTF_8),
            "proxies", "proxy-protocol"));
    }

    /**
     * Keeps Geyser's {@code advanced.java.use-haproxy-protocol} equal to Paper's
     * {@code proxies.proxy-protocol}. Geyser injects its players straight into Paper's pipeline, and
     * with the PROXY protocol on Paper closes every connection without the header: the Bedrock player
     * reads "End of stream". Only for a Geyser Theatron installed; the operator's own is theirs.
     */
    static synchronized GeyserEdit syncGeyserProxyProtocol(Path geyserConfig, boolean paperProxy) throws IOException {
        if (!Files.isRegularFile(geyserConfig)) {
            if (!paperProxy) return GeyserEdit.UNCHANGED;
            Files.createDirectories(geyserConfig.getParent());
            write(geyserConfig, GEYSER_PROXY_SEED);
            return GeyserEdit.CREATED;
        }
        String text = Files.readString(geyserConfig, StandardCharsets.UTF_8);
        String edited = YamlLines.setScalar(text, String.valueOf(paperProxy),
            "advanced", "java", "use-haproxy-protocol");
        if (edited == null) return GeyserEdit.UNSUPPORTED;
        if (edited.equals(text)) return GeyserEdit.UNCHANGED;
        write(geyserConfig, edited);
        return GeyserEdit.WRITTEN;
    }

    /**
     * The Bedrock port the host pinned with {@code -DgeyserUdpPort=<n>} (the Theatron Launcher's front
     * door, ADR-0147); empty for none, for {@code server}, or for anything but a port.
     */
    static java.util.OptionalInt hostPinnedPort(String property) {
        if (property == null || !property.matches("\\d{1,5}")) return java.util.OptionalInt.empty();
        int port = Integer.parseInt(property);
        return port >= 1 && port <= 65535 ? java.util.OptionalInt.of(port) : java.util.OptionalInt.empty();
    }

    /**
     * {@code bedrock.clone-remote-port} off, so a host-pinned {@code geyserUdpPort} counts: Geyser
     * lets the clone win over the property. An absent key is Geyser's default, off.
     */
    static synchronized GeyserEdit disableCloneRemotePort(Path geyserConfig) throws IOException {
        if (!Files.isRegularFile(geyserConfig)) return GeyserEdit.UNCHANGED;
        String text = Files.readString(geyserConfig, StandardCharsets.UTF_8);
        if (YamlLines.scalar(text, "bedrock", "clone-remote-port") == null) return GeyserEdit.UNCHANGED;
        String edited = YamlLines.setScalar(text, "false", "bedrock", "clone-remote-port");
        if (edited == null) return GeyserEdit.UNSUPPORTED;
        if (edited.equals(text)) return GeyserEdit.UNCHANGED;
        write(geyserConfig, edited);
        return GeyserEdit.WRITTEN;
    }

    /** Geyser's {@code advanced.java.use-haproxy-protocol}, or null when its file does not say. */
    static Boolean geyserProxyProtocol(Path geyserConfig) throws IOException {
        if (!Files.isRegularFile(geyserConfig)) return null;
        String value = YamlLines.scalar(Files.readString(geyserConfig, StandardCharsets.UTF_8),
            "advanced", "java", "use-haproxy-protocol");
        return value == null ? null : Boolean.valueOf(value);
    }

    /**
     * Geyser's {@code gameplay.enable-custom-content}, or null when its file does not say (Geyser's
     * default is on). Off, Geyser loads no custom item mappings at all. Never written (ADR-0147 §7).
     */
    static Boolean geyserCustomContent(Path geyserConfig) throws IOException {
        if (!Files.isRegularFile(geyserConfig)) return null;
        String value = YamlLines.scalar(Files.readString(geyserConfig, StandardCharsets.UTF_8),
            "gameplay", "enable-custom-content");
        return value == null ? null : Boolean.valueOf(value);
    }

    /** Sets the single key {@code bedrock.clone-remote-port: true} in the config Geyser wrote itself. */
    static synchronized GeyserSeed seedGeyser(Path geyserConfig) throws IOException {
        if (!Files.isRegularFile(geyserConfig)) return GeyserSeed.WAITING;
        String text = Files.readString(geyserConfig, StandardCharsets.UTF_8);
        String edited = YamlLines.enableCloneRemotePort(text);
        if (edited == null) return GeyserSeed.UNSUPPORTED;
        if (!edited.equals(text)) write(geyserConfig, edited);
        return GeyserSeed.DONE;
    }

    /**
     * Keeps ViaVersion's {@code block-versions}: in a configuration Theatron owns ({@code INSTALLED}),
     * exactly the Set's list; in the operator's ({@code ADOPTED}: their ViaVersion, or a
     * configuration their earlier install left behind), only an exact entry equal to Geyser's Java
     * version is removed. An operator's range or {@code block-protocols} entry that still blocks
     * Geyser is theirs: it is never rewritten, only reported.
     *
     * @param geyserProtocol Geyser's Java protocol as the running Geyser reports it, when known
     */
    static synchronized ViaSync syncViaBlockVersions(Path viaConfig, Origin origin, BedrockSection section,
                                        OptionalInt geyserProtocol) throws IOException {
        if (origin == null || section == null || !Files.isRegularFile(viaConfig)) return ViaSync.NONE;
        String text = Files.readString(viaConfig, StandardCharsets.UTF_8);
        String edited;
        String problem = null;
        try {
            if (origin == Origin.INSTALLED) {
                if (section.viaBlockVersions() == null) return ViaSync.NONE;
                edited = YamlLines.replaceBlockVersions(text, section.viaBlockVersions());
            } else {
                String geyser = section.geyserJavaVersion();
                if (geyser == null) return ViaSync.NONE;
                edited = YamlLines.removeBlockedVersion(text, geyser);
                problem = stillBlocked(edited, geyser, geyserProtocol);
            }
        } catch (YamlLines.UnsupportedShape unsupported) {
            return new ViaSync(false, "ViaVersion config left unchanged: " + unsupported.getMessage());
        }
        if (edited.equals(text)) return new ViaSync(false, problem);
        write(viaConfig, edited);
        return new ViaSync(true, problem);
    }

    /** An operator entry that still blocks Geyser's Java client, named for the status card. */
    static String stillBlocked(String text, String geyser, OptionalInt geyserProtocol)
        throws YamlLines.UnsupportedShape {
        List<String> versions = YamlLines.values(text, "block-versions");
        for (String entry : versions == null ? List.<String>of() : versions) {
            if (entry.length() < 2 || (entry.charAt(0) != '<' && entry.charAt(0) != '>')) continue;
            int order = compare(geyser, entry.substring(1).strip());
            if (order == Integer.MIN_VALUE) continue;
            if (entry.charAt(0) == '<' ? order < 0 : order > 0) {
                return "ViaVersion block-versions \"" + entry + "\" blocks Geyser's " + geyser;
            }
        }
        List<String> protocols = YamlLines.values(text, "block-protocols");
        if (protocols != null && geyserProtocol.isPresent()) {
            for (String entry : protocols) {
                if (entry.equals(String.valueOf(geyserProtocol.getAsInt()))) {
                    return "ViaVersion block-protocols " + entry + " blocks Geyser's " + geyser;
                }
            }
        }
        return null;
    }

    /** Numeric dotted order; {@link Integer#MIN_VALUE} when either side is not a plain version. */
    private static int compare(String a, String b) {
        Matcher left = NUMBERS.matcher(a);
        Matcher right = NUMBERS.matcher(b);
        if (!left.matches() || !right.matches()) return Integer.MIN_VALUE;
        String[] l = a.split("\\.");
        String[] r = b.split("\\.");
        for (int i = 0; i < Math.max(l.length, r.length); i++) {
            BigInteger x = i < l.length ? new BigInteger(l[i]) : BigInteger.ZERO;
            BigInteger y = i < r.length ? new BigInteger(r[i]) : BigInteger.ZERO;
            if (x.compareTo(y) != 0) return x.compareTo(y);
        }
        return 0;
    }

    private static void write(Path file, String text) throws IOException {
        write(file, text.getBytes(StandardCharsets.UTF_8));
    }

    /** Replaces a file in a provider's folder in one step, so the provider never reads half of it. */
    static void write(Path file, byte[] bytes) throws IOException {
        Path part = file.resolveSibling(file.getFileName() + ".theatron.part");
        Files.write(part, bytes);
        try {
            Files.move(part, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException ignored) {
            Files.move(part, file, StandardCopyOption.REPLACE_EXISTING);
        }
    }
}
