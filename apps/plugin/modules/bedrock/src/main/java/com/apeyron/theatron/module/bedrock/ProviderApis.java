package com.apeyron.theatron.module.bedrock;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * The only calls into Geyser, Floodgate and ViaVersion. Each vendor lives in its own nested class,
 * so a missing plugin surfaces as a {@link LinkageError} on first use of that class only, which is
 * caught here and read as "unavailable": the module degrades instead of failing (ADR-0147).
 * Every call is an in-memory read, safe on the main thread, except a session's first offer of a
 * pack file, which Geyser reads on its own session thread.
 */
final class ProviderApis {
    private ProviderApis() {}

    /** What the running Geyser says about itself (spike §4). */
    record GeyserObservation(int listeningPort, List<String> bedrockVersions, String javaVersion, int javaProtocol) {
        GeyserObservation(int listeningPort, List<String> bedrockVersions, String javaVersion) {
            this(listeningPort, bedrockVersions, javaVersion, -1);
        }
    }

    static Optional<GeyserObservation> geyser() {
        try {
            return Optional.ofNullable(Geyser.observe());
        } catch (LinkageError | RuntimeException unavailable) {
            return Optional.empty();
        }
    }

    /** One Bedrock session choosing its packs at login (Geyser's {@code SessionLoadResourcePacksEvent}). */
    interface PackSession {
        String xuid();

        /** Offers a local {@code .mcpack}; a pack already in this session's list is skipped. */
        void offer(Path pack, int priority);
    }

    /**
     * Every Bedrock session's pack choice goes to {@code listener}, on Geyser's session thread, until
     * the returned handle runs. Empty while Geyser's API is not up.
     */
    static Optional<Runnable> onSessionPacks(Object owner, Consumer<PackSession> listener) {
        try {
            return Optional.ofNullable(Geyser.onSessionPacks(owner, listener));
        } catch (LinkageError | RuntimeException unavailable) {
            return Optional.empty();
        }
    }

    /** The running Geyser's own folder, where {@code config.yml} and {@code custom_mappings} live. */
    static Optional<Path> geyserFolder() {
        try {
            return Optional.ofNullable(Geyser.folder());
        } catch (LinkageError | RuntimeException unavailable) {
            return Optional.empty();
        }
    }

    static Optional<String> floodgateXuid(UUID player) {
        try {
            return Optional.ofNullable(Floodgate.xuid(player));
        } catch (LinkageError | RuntimeException unavailable) {
            return Optional.empty();
        }
    }

    static Optional<Boolean> floodgatePlayer(UUID player) {
        try {
            return Optional.of(Floodgate.isFloodgatePlayer(player));
        } catch (LinkageError | RuntimeException unavailable) {
            return Optional.empty();
        }
    }

    /** Whether the Floodgate player plays on a touch screen; empty when Floodgate cannot say. */
    static Optional<Boolean> floodgateTouch(UUID player) {
        try {
            return Optional.ofNullable(Floodgate.touch(player));
        } catch (LinkageError | RuntimeException unavailable) {
            return Optional.empty();
        }
    }

    static OptionalInt viaPlayerProtocol(UUID player) {
        try {
            return OptionalInt.of(Via.playerProtocol(player));
        } catch (LinkageError | RuntimeException unavailable) {
            return OptionalInt.empty();
        }
    }

    /** Paper's own protocol: what the server speaks without any translation. */
    @SuppressWarnings("deprecation")
    static OptionalInt paperProtocol() {
        try {
            return OptionalInt.of(org.bukkit.Bukkit.getUnsafe().getProtocolVersion());
        } catch (LinkageError | RuntimeException unavailable) {
            return OptionalInt.empty();
        }
    }

    static OptionalInt viaServerProtocol() {
        try {
            return OptionalInt.of(Via.serverProtocol());
        } catch (LinkageError | RuntimeException unavailable) {
            return OptionalInt.empty();
        }
    }

    private static final class Geyser {
        /** Geyser reads a path pack's manifest once; each file is served from the same pack. */
        private static final Map<Path, org.geysermc.geyser.api.pack.ResourcePack> PACKS = new ConcurrentHashMap<>();

        static Runnable onSessionPacks(Object owner, Consumer<PackSession> listener) {
            var api = org.geysermc.geyser.api.GeyserApi.api();
            if (api == null) return null;
            var bus = api.eventBus();
            org.geysermc.geyser.api.event.EventSubscriber<org.geysermc.geyser.api.event.EventRegistrar,
                org.geysermc.geyser.api.event.bedrock.SessionLoadResourcePacksEvent> subscriber = bus.subscribe(
                    org.geysermc.geyser.api.event.EventRegistrar.of(owner),
                    org.geysermc.geyser.api.event.bedrock.SessionLoadResourcePacksEvent.class,
                    event -> listener.accept(session(event)));
            return () -> bus.unsubscribe(subscriber);
        }

        private static PackSession session(org.geysermc.geyser.api.event.bedrock.SessionLoadResourcePacksEvent event) {
            return new PackSession() {
                @Override public String xuid() {
                    return event.connection().xuid();
                }

                @Override public void offer(Path file, int priority) {
                    var pack = PACKS.computeIfAbsent(file, path -> org.geysermc.geyser.api.pack.ResourcePack.create(
                        org.geysermc.geyser.api.pack.PackCodec.path(path)));
                    if (event.resourcePacks().stream().anyMatch(offered -> offered.uuid().equals(pack.uuid()))) return;
                    event.register(pack, org.geysermc.geyser.api.pack.option.PriorityOption.priority(priority));
                }
            };
        }

        static Path folder() {
            var api = org.geysermc.geyser.api.GeyserApi.api();
            return api == null ? null : api.configDirectory();
        }

        static GeyserObservation observe() {
            var api = org.geysermc.geyser.api.GeyserApi.api();
            if (api == null) return null;
            var listener = api.bedrockListener();
            var java = api.supportedJavaVersion();
            return new GeyserObservation(
                listener == null ? -1 : listener.port(),
                api.supportedBedrockVersions().stream()
                    .map(org.geysermc.geyser.api.util.MinecraftVersion::versionString)
                    .toList(),
                java == null ? null : java.versionString(),
                java == null ? -1 : java.protocolVersion());
        }
    }

    private static final class Floodgate {
        static boolean isFloodgatePlayer(UUID player) {
            return org.geysermc.floodgate.api.FloodgateApi.getInstance().isFloodgatePlayer(player);
        }

        static String xuid(UUID player) {
            var bedrock = org.geysermc.floodgate.api.FloodgateApi.getInstance().getPlayer(player);
            return bedrock == null ? null : bedrock.getXuid();
        }

        static Boolean touch(UUID player) {
            var bedrock = org.geysermc.floodgate.api.FloodgateApi.getInstance().getPlayer(player);
            return bedrock == null ? null : bedrock.getInputMode() == org.geysermc.floodgate.util.InputMode.TOUCH;
        }
    }

    private static final class Via {
        static int playerProtocol(UUID player) {
            var version = com.viaversion.viaversion.api.Via.getAPI().getPlayerProtocolVersion(player);
            return version == null || !version.isKnown() ? -1 : version.getVersion();
        }

        static int serverProtocol() {
            return com.viaversion.viaversion.api.Via.getAPI().getServerVersion().lowestSupportedVersion();
        }
    }
}
