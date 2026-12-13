package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.imageio.ImageIO;
import net.kyori.adventure.key.Key;
import org.geysermc.pack.bedrock.resource.BedrockResourcePack;
import org.geysermc.pack.bedrock.resource.Manifest;
import org.geysermc.pack.bedrock.resource.sounds.sounddefinitions.SoundDefinitions;
import org.geysermc.pack.converter.pipeline.ActionListener;
import org.geysermc.pack.converter.pipeline.AssetConverters;
import org.geysermc.pack.converter.pipeline.ConversionContext;
import org.geysermc.pack.converter.type.texture.TextureConverter;
import org.geysermc.pack.converter.util.JsonMappings;
import org.geysermc.pack.converter.util.LogListener;
import team.unnamed.creative.ResourcePack;
import team.unnamed.creative.base.Writable;
import team.unnamed.creative.serialize.minecraft.MinecraftResourcePackReader;
import team.unnamed.creative.serialize.minecraft.fs.FileTreeReader;
import team.unnamed.creative.sound.SoundEntry;
import team.unnamed.creative.sound.SoundEvent;
import team.unnamed.creative.sound.SoundRegistry;
import team.unnamed.creative.texture.Texture;

/**
 * The server's uploaded Java pack as the lowest layer of the Bedrock Pack (ADR-0152 §8, Sprint 200): converted by GeyserMC
 * PackConverter's texture, sound and sound-registry converters against the lane's pre-installed vanilla pack. Only files
 * derived from the upload are kept: whatever converting a pack of nothing also produces comes from vanilla alone and is
 * dropped. Bounded in time and output size. A failure the input decides (too large, no vanilla pack on the worker, too many
 * unreadable files) is its report's; a cut at its time budget throws, since how far it got depends on the worker's load.
 */
final class BedrockConversion {
    static final Duration BUDGET = Duration.ofSeconds(40);
    static final long MAX_OUTPUT_BYTES = 64L * 1024 * 1024;
    /** creative gives up on a whole pack at one file it cannot parse; this many are left out before the conversion is. */
    static final int MAX_UNREADABLE_FILES = 8;
    static final String TOOK_TOO_LONG = "the uploaded pack's conversion took too long";
    static final String FLIPBOOKS = "textures/flipbook_textures.json";
    private static final String PACK_NAME = "Theatron";
    private static final String PACK_METADATA = "pack.mcmeta";

    record Limits(Duration budget, long maxOutputBytes) {
        static final Limits DEFAULT = new Limits(BUDGET, MAX_OUTPUT_BYTES);
    }

    /** A build with Bedrock Support on and an uploaded pack: its files, the lane and the worker's vanilla packs. */
    record Request(Map<String, byte[]> uploaded, TargetSpec target, Path vanillaPacks, Limits limits) {}

    /** The converted layer, what was left out of it, and why it failed when it did. */
    record Result(Map<String, byte[]> files, List<BedrockOutput.Skipped> skipped, int flipbooks, String failure) {
        static Result failed(String failure) {
            return new Result(Map.of(), List.of(), 0, failure);
        }

        /** Counted once `overridden`, the paths the Bedrock Pack's own files hold, are no longer this layer's. */
        BedrockOutput.Conversion report(Set<String> overridden) {
            int textures = 0, sounds = 0, glyphs = 0;
            for (String path : files.keySet()) {
                if (overridden.contains(path)) continue;
                if (path.startsWith("textures/") && (path.endsWith(".png") || path.endsWith(".tga"))) textures++;
                else if (path.startsWith("sounds/") && path.endsWith(".ogg")) sounds++;
                else if (path.startsWith("font/") && path.endsWith(".png")) glyphs++;
            }
            List<BedrockOutput.Skipped> listed = skipped.stream().sorted(Comparator.comparing(BedrockOutput.Skipped::path))
                .limit(BedrockOutput.SKIPPED_LIST_LIMIT).toList();
            return new BedrockOutput.Conversion(
                new BedrockOutput.Converted(textures, sounds, glyphs, overridden.contains(FLIPBOOKS) ? 0 : flipbooks),
                listed, skipped.size(), failure);
        }
    }

    private static final class Failed extends Exception {
        Failed(String message) {
            super(message, null, false, false);
        }
    }

    private BedrockConversion() {}

    /**
     * Converts on a thread of its own so an overrun is cut at the deadline: PackConverter cannot be interrupted, and the
     * managed compiler would otherwise stop the whole compile, Java pack included. The cut throws a `TimeoutException`.
     */
    static Result convert(Request request, Instant deadline) throws TimeoutException, InterruptedException {
        Instant due = Collections.min(List.of(Instant.now().plus(request.limits().budget()), deadline));
        long remaining = Duration.between(Instant.now(), due).toMillis();
        if (remaining <= 0) throw new TimeoutException(TOOK_TOO_LONG);
        FutureTask<Result> conversion = new FutureTask<>(() -> run(request));
        Thread thread = new Thread(conversion, "bedrock-conversion");
        // An abandoned conversion must not keep the JVM alive once the compile has written its result.
        thread.setDaemon(true);
        thread.start();
        try {
            return conversion.get(remaining, TimeUnit.MILLISECONDS);
        } catch (TimeoutException late) {
            throw new TimeoutException(TOOK_TOO_LONG);
        } catch (ExecutionException failure) {
            Throwable cause = failure.getCause();
            return Result.failed(BedrockOutput.failure(cause instanceof Failed ? "" : "The conversion failed: ", cause));
        } finally {
            // An abandoned conversion stops at its next check, or at its next file write, which the interrupt closes.
            conversion.cancel(true);
        }
    }

    private static Result run(Request request) throws Exception {
        String version = request.target().minecraftVersion();
        Path vanillaPack = request.vanillaPacks() == null ? null : VanillaPacks.path(request.vanillaPacks(), version);
        if (vanillaPack == null || !Files.isRegularFile(vanillaPack)) {
            throw new Failed("The vanilla pack for " + version + " is not installed on the build worker.");
        }
        UploadedPackSanitizer.Sanitized sanitized = UploadedPackSanitizer.sanitize(request.uploaded(), request.target());
        requireRunning();
        List<BedrockOutput.Skipped> skipped = new ArrayList<>(sanitized.skipped());
        ImageIO.scanForPlugins();
        ResourcePack vanilla = read(unzip(vanillaPack));
        try (Workspace workspace = new Workspace()) {
            long limit = request.limits().maxOutputBytes();
            Map<String, byte[]> baseline = convert(read(UploadedPackSanitizer.empty(request.target()).files()), vanilla, workspace.resolve("baseline"), limit);
            requireRunning();
            Map<String, byte[]> converted = convert(readUploaded(sanitized, skipped), vanilla, workspace.resolve("pack"), limit);
            converted.entrySet().removeIf(entry -> Arrays.equals(entry.getValue(), baseline.get(entry.getKey())));
            int flipbooks = addFlipbooks(converted, sanitized.flipbooks());
            if (converted.values().stream().mapToLong(bytes -> bytes.length).sum() > limit) throw tooLarge(limit);
            return new Result(converted, skipped, flipbooks, null);
        }
    }

    /**
     * Where PackConverter writes, in the system's temporary directory rather than the compile's output: a conversion cut
     * at its deadline may still be writing when the compile ends. Deleted when closed, or at the JVM's exit when the
     * conversion is still running then.
     */
    private static final class Workspace implements AutoCloseable {
        private final Path directory;
        private final Thread cleanup;

        Workspace() throws IOException {
            Path directory = Files.createTempDirectory("theatron-bedrock-conversion-");
            this.directory = directory;
            this.cleanup = new Thread(() -> ResourcePackCompiler.deleteQuietly(directory));
            Runtime.getRuntime().addShutdownHook(cleanup);
        }

        Path resolve(String name) {
            return directory.resolve(name);
        }

        @Override
        public void close() {
            ResourcePackCompiler.deleteQuietly(directory);
            try {
                Runtime.getRuntime().removeShutdownHook(cleanup);
            } catch (IllegalStateException exiting) {
                // The hook is running already.
            }
        }
    }

    /** The upload as creative reads it; a file it gives up on is left out as unreadable and the pack read again. */
    private static ResourcePack readUploaded(UploadedPackSanitizer.Sanitized sanitized, List<BedrockOutput.Skipped> skipped) throws Failed {
        Map<String, byte[]> files = new TreeMap<>(sanitized.files());
        for (int removed = 0; ; removed++) {
            EntriesReader reader = new EntriesReader(files);
            try {
                return MinecraftResourcePackReader.minecraft().read(reader);
            } catch (RuntimeException unreadable) {
                String path = reader.current();
                if (path == null || !sanitized.origins().containsKey(path)) throw unreadable;
                if (removed == MAX_UNREADABLE_FILES) throw new Failed("More than " + MAX_UNREADABLE_FILES + " files of the pack could not be read.");
                files.remove(path);
                skipped.add(new BedrockOutput.Skipped(sanitized.origins().get(path), BedrockOutput.SkipReason.UNREADABLE));
            }
        }
    }

    private static ResourcePack read(Map<String, byte[]> files) {
        return MinecraftResourcePackReader.minecraft().read(new EntriesReader(files));
    }

    private static Map<String, byte[]> convert(ResourcePack java, ResourcePack vanilla, Path directory, long limit)
        throws IOException, Failed, InterruptedException {
        BedrockResourcePack bedrock = new BedrockResourcePack(directory);
        Optional<ResourcePack> fallback = Optional.of(vanilla);
        AssetConverters.TEXTURE.convert(java, fallback, bedrock, PACK_NAME, null, QUIET);
        requireRunning();
        AssetConverters.SOUND.convert(java, fallback, bedrock, PACK_NAME, null, QUIET);
        AssetConverters.SOUND_REGISTRY.withActionListener(new JavaSoundNames()).convert(java, fallback, bedrock, PACK_NAME, null, QUIET);
        // The Bedrock Pack's manifest is Theatron's; this one only satisfies `export`.
        bedrock.manifest(new Manifest());
        Files.createDirectories(directory);
        bedrock.export();
        requireRunning();
        return collect(directory, limit);
    }

    /** Every file PackConverter wrote, JSON in one canonical form so the same pack always gives the same bytes. */
    private static Map<String, byte[]> collect(Path directory, long limit) throws IOException, Failed {
        Map<String, byte[]> files = new TreeMap<>();
        long total = 0;
        try (var paths = Files.walk(directory)) {
            for (Path file : paths.filter(Files::isRegularFile).sorted().toList()) {
                String path = directory.relativize(file).toString().replace(file.getFileSystem().getSeparator(), "/");
                if (path.equals("manifest.json")) continue;
                total += Files.size(file);
                if (total > limit) throw tooLarge(limit);
                byte[] bytes = Files.readAllBytes(file);
                files.put(path, path.endsWith(".json") ? Json.canonical(Json.parse(bytes)) : bytes);
            }
        }
        return files;
    }

    /** One flipbook per animated block texture that reached the pack, at the Bedrock texture PackConverter wrote it to. */
    private static int addFlipbooks(Map<String, byte[]> converted, List<UploadedPackSanitizer.Flipbook> flipbooks) throws Exception {
        JsonArray entries = new JsonArray();
        ConversionContext context = new ConversionContext(PACK_NAME, QUIET);
        for (UploadedPackSanitizer.Flipbook flipbook : flipbooks.stream().sorted(Comparator.comparing(UploadedPackSanitizer.Flipbook::texture)).toList()) {
            Texture texture = Texture.texture(Key.key(UploadedPackSanitizer.MINECRAFT, flipbook.texture() + ".png"), Writable.EMPTY);
            for (String output : TextureConverter.INSTANCE.convert(texture, context).output().stream().sorted().toList()) {
                String path = "textures/" + output.substring(0, output.length() - ".png".length());
                if (!converted.containsKey(path + ".png") && !converted.containsKey(path + ".tga")) continue;
                JsonObject entry = new JsonObject();
                entry.addProperty("flipbook_texture", path);
                // Bedrock's terrain atlas names a block texture by its file name.
                entry.addProperty("atlas_tile", path.substring(path.lastIndexOf('/') + 1));
                entry.addProperty("ticks_per_frame", flipbook.ticksPerFrame());
                if (flipbook.frames() != null) {
                    JsonArray frames = new JsonArray();
                    flipbook.frames().forEach(frames::add);
                    entry.add("frames", frames);
                }
                entry.addProperty("blend_frames", flipbook.blend());
                entries.add(entry);
            }
        }
        if (!entries.isEmpty()) converted.put(FLIPBOOKS, Json.canonical(entries));
        return entries.size();
    }

    /**
     * Sound events under the name Geyser sends a Bedrock player (`minecraft:` dropped, any other namespace kept), each
     * sound at the file PackConverter wrote: a `minecraft` sound where its rename table puts it, a custom one under its
     * namespace. PackConverter's own registry keeps the namespace and names every file as if it were `minecraft`'s.
     */
    private static final class JavaSoundNames implements ActionListener<SoundRegistry, Map<String, SoundDefinitions>> {
        @Override
        public Map<String, SoundDefinitions> postConvert(SoundRegistry registry, Map<String, SoundDefinitions> converted, ConversionContext context) {
            Map<String, SoundDefinitions> named = new HashMap<>();
            for (SoundEvent event : registry.sounds()) {
                SoundDefinitions definition = converted.get(event.key().asString());
                if (definition == null) continue;
                List<SoundEntry> entries = event.sounds();
                for (int index = 0; index < entries.size() && index < definition.sounds().size(); index++) {
                    Key file = entries.get(index).key();
                    definition.sounds().get(index).name("sounds/" + (file.namespace().equals(UploadedPackSanitizer.MINECRAFT)
                        ? JsonMappings.getMapping("sounds").map(file.value()).get(0) : file.namespace() + "/" + file.value()));
                }
                named.put(event.key().namespace().equals(UploadedPackSanitizer.MINECRAFT) ? event.key().value() : event.key().asString(), definition);
            }
            return named;
        }
    }

    /**
     * creative reads a pack from these entries, `pack.mcmeta` first as it needs, then in their order; the entry being read
     * when it gives up is `current`.
     */
    private static final class EntriesReader implements FileTreeReader {
        private final Iterator<Map.Entry<String, byte[]>> entries;
        private Map.Entry<String, byte[]> current;

        EntriesReader(Map<String, byte[]> files) {
            List<Map.Entry<String, byte[]>> ordered = new ArrayList<>(files.entrySet());
            ordered.sort(Comparator.comparing(entry -> !entry.getKey().equals(PACK_METADATA)));
            this.entries = ordered.iterator();
        }

        String current() {
            return current == null ? null : current.getKey();
        }

        @Override
        public boolean hasNext() {
            return entries.hasNext();
        }

        @Override
        public String next() {
            current = entries.next();
            return current.getKey();
        }

        @Override
        public InputStream stream() {
            return new ByteArrayInputStream(current.getValue());
        }

        @Override
        public void close() {}
    }

    private static final LogListener QUIET = new LogListener() {
        @Override
        public void debugUnchecked(String message) {}

        @Override
        public void info(String message) {}

        @Override
        public void warn(String message) {}

        @Override
        public void error(String message) {}

        @Override
        public void error(String message, Throwable exception) {}

        @Override
        public boolean isDebugEnabled() {
            return false;
        }
    };

    private static Map<String, byte[]> unzip(Path zip) throws IOException {
        Map<String, byte[]> files = new TreeMap<>();
        try (ZipInputStream input = new ZipInputStream(Files.newInputStream(zip))) {
            for (ZipEntry entry; (entry = input.getNextEntry()) != null;) {
                if (!entry.isDirectory()) files.put(entry.getName(), input.readAllBytes());
            }
        }
        return files;
    }

    private static void requireRunning() throws InterruptedException {
        if (Thread.interrupted()) throw new InterruptedException();
    }

    private static Failed tooLarge(long limit) {
        return new Failed("The converted pack is larger than " + limit / (1024 * 1024) + " MiB.");
    }
}
