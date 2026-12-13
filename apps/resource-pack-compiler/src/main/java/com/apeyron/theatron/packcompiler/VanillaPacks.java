package com.apeyron.theatron.packcompiler;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFileAttributeView;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.geysermc.pack.converter.type.texture.transformer.type.OverlayTransformer;
import org.geysermc.pack.converter.type.texture.transformer.type.entity.SheepTransformer;

/**
 * The vanilla pack PackConverter reads, one per Minecraft version: {@code <directory>/<version>.zip}. It is built once
 * per build worker image by {@code prepare-vanilla}, from Mojang's client jar verified against both the SHA-1 and size
 * Mojang publishes and the ones pinned in {@code vanilla-clients.json}, so a jar Mojang republishes fails the preparation
 * instead of changing the Bedrock output. A compile only ever reads it and never downloads.
 */
final class VanillaPacks {
    static final String DIRECTORY_VARIABLE = "THEATRON_VANILLA_PACKS_DIR";
    static final String COMMAND = "prepare-vanilla";
    private static final String PINS = "/vanilla-clients.json";
    private static final URI VERSION_MANIFEST = URI.create("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");
    private static final Duration TIMEOUT = Duration.ofMinutes(5);
    /**
     * Every image build downloads the jars again, and one connection to Mojang that cannot be opened
     * failed the whole build: a network failure is asked for again, a wrong answer never is.
     */
    private static final int GET_ATTEMPTS = 3;
    private static final Duration GET_BACKOFF = Duration.ofSeconds(2);
    private static final String TEXTURES = "assets/minecraft/textures/";

    /** A client jar as Theatron pinned it. */
    record Pin(String sha1, long size) {}

    private VanillaPacks() {}

    /** The pinned client jar of each Minecraft version. */
    static Map<String, Pin> pins() throws IOException {
        try (InputStream input = VanillaPacks.class.getResourceAsStream(PINS)) {
            Map<String, Pin> pins = new TreeMap<>();
            Json.object(input.readAllBytes()).asMap().forEach((version, pin) -> pins.put(version,
                new Pin(pin.getAsJsonObject().get("sha1").getAsString(), pin.getAsJsonObject().get("size").getAsLong())));
            return pins;
        }
    }

    /** The worker's directory, or null when it has none: every conversion then reports its vanilla pack missing. */
    static Path configuredDirectory() {
        String directory = System.getenv(DIRECTORY_VARIABLE);
        return directory == null || directory.isBlank() ? null : Path.of(directory).toAbsolutePath().normalize();
    }

    static Path path(Path directory, String minecraftVersion) {
        return directory.resolve(minecraftVersion + ".zip");
    }

    /** {@code prepare-vanilla <directory> <minecraft-version>...}; a version already prepared is kept. */
    static int run(String[] args, PrintStream log) throws IOException, InterruptedException {
        if (args.length < 2) throw new IllegalArgumentException("usage: compiler " + COMMAND + " <directory> <minecraft-version>...");
        Path directory = Path.of(args[0]).toAbsolutePath().normalize();
        HttpClient http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NORMAL).connectTimeout(Duration.ofSeconds(30)).build();
        for (int index = 1; index < args.length; index++) {
            Path pack = path(directory, args[index]);
            if (Files.isRegularFile(pack)) {
                log.println("Vanilla pack " + args[index] + " already prepared: " + pack);
                continue;
            }
            prepare(http, directory, args[index]);
            log.println("Vanilla pack " + args[index] + " prepared: " + pack);
        }
        return 0;
    }

    private static void prepare(HttpClient http, Path directory, String version) throws IOException, InterruptedException {
        Pin pin = pins().get(version);
        if (pin == null) throw new IOException("No client jar is pinned for Minecraft " + version + " in vanilla-clients.json");
        JsonObject listed = null;
        for (JsonElement entry : Json.object(get(http, VERSION_MANIFEST)).getAsJsonArray("versions")) {
            if (entry.getAsJsonObject().get("id").getAsString().equals(version)) listed = entry.getAsJsonObject();
        }
        if (listed == null) throw new IOException("Mojang publishes no Minecraft version " + version);
        byte[] versionJson = get(http, URI.create(listed.get("url").getAsString()));
        requireSha1(versionJson, listed.get("sha1").getAsString(), version + " version manifest");
        JsonObject client = Json.object(versionJson).getAsJsonObject("downloads").getAsJsonObject("client");
        if (!new Pin(client.get("sha1").getAsString(), client.get("size").getAsLong()).equals(pin)) {
            throw new IOException("Mojang now publishes another " + version + " client jar than the one pinned in vanilla-clients.json");
        }
        byte[] jar = get(http, URI.create(client.get("url").getAsString()));
        if (jar.length != pin.size()) throw new IOException("The " + version + " client jar has the wrong size");
        requireSha1(jar, pin.sha1(), version + " client jar");
        Files.createDirectories(directory);
        Path temporary = Files.createTempFile(directory, "." + version + "-", ".zip");
        try {
            DeterministicZip.write(strip(jar, version), temporary);
            // Readable by a worker that runs as another user than the one that prepared it.
            if (Files.getFileStore(temporary).supportsFileAttributeView(PosixFileAttributeView.class)) {
                Files.setPosixFilePermissions(temporary, PosixFilePermissions.fromString("rw-r--r--"));
            }
            ResourcePackCompiler.moveCompletedPack(temporary, path(directory, version));
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    /**
     * What PackConverter's `VanillaPackProvider` keeps of a client jar for the converters Theatron runs: the textures its
     * texture transformers fall back to and the font textures, with a `pack.mcmeta` from `version.json`. Its own
     * processing cannot be used: it downloads the jar without checking it, and at the pinned build it reads only the
     * `version.json` of Minecraft 1.21.9 and later. The models and blockstates it also keeps feed only its model
     * converter, which Theatron does not run.
     */
    private static Map<String, byte[]> strip(byte[] jar, String version) throws IOException {
        Set<String> fallbacks = new HashSet<>(List.of(
            SheepTransformer.SHEEP, SheepTransformer.SHEEP_WOOL, SheepTransformer.SHEEP_UNDERCOAT, "misc/unknown_pack.png"));
        for (OverlayTransformer.OverlayData overlay : OverlayTransformer.OVERLAYS) {
            fallbacks.add(overlay.javaName());
            fallbacks.add(overlay.overlay());
        }
        Map<String, byte[]> kept = new TreeMap<>();
        JsonObject packVersion = null;
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(jar))) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                String name = entry.getName();
                if (name.equals("version.json")) {
                    packVersion = Json.object(zip.readAllBytes()).getAsJsonObject("pack_version");
                } else if (!entry.isDirectory() && name.startsWith(TEXTURES)
                    && (name.startsWith(TEXTURES + "font/") || fallbacks.contains(name.substring(TEXTURES.length())))) {
                    kept.put(name, zip.readAllBytes());
                }
            }
        }
        if (packVersion == null) throw new IOException("The " + version + " client jar has no version.json");
        JsonObject pack = new JsonObject();
        pack.add("pack_format", packVersion.has("resource_major") ? packVersion.get("resource_major") : packVersion.get("resource"));
        pack.addProperty("description", "Minecraft " + version);
        JsonObject metadata = new JsonObject();
        metadata.add("pack", pack);
        kept.put("pack.mcmeta", Json.bytes(metadata));
        return kept;
    }

    static byte[] get(HttpClient http, URI uri) throws IOException, InterruptedException {
        HttpResponse<byte[]> response;
        for (int attempt = 1; ; attempt++) {
            try {
                response = http.send(HttpRequest.newBuilder(uri).timeout(TIMEOUT).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
                break;
            } catch (IOException error) {
                if (attempt >= GET_ATTEMPTS) throw error;
                Thread.sleep(GET_BACKOFF.multipliedBy(attempt));
            }
        }
        if (response.statusCode() != 200) throw new IOException(uri + " answered " + response.statusCode());
        return response.body();
    }

    private static void requireSha1(byte[] bytes, String expected, String what) throws IOException {
        if (!ResourcePackCompiler.hash(bytes, "SHA-1").equals(expected)) throw new IOException("The " + what + " does not match its SHA-1");
    }
}
