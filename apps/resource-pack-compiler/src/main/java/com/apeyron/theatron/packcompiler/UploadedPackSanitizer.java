package com.apeyron.theatron.packcompiler;

import com.apeyron.theatron.packcompiler.BedrockOutput.SkipReason;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import org.geysermc.pack.converter.util.JsonMappings;

/**
 * The uploaded Java pack reduced to what PackConverter converts for Bedrock (Sprint 200.2): overlays flattened for the
 * lane, then `minecraft` textures, sounds and their registries, and the default font's bitmap pages. Every other file is
 * named with the reason Bedrock does not get it. creative, PackConverter's parser, gives up on the whole pack at one file
 * it cannot parse, so what would stop it is left out here as unreadable.
 */
final class UploadedPackSanitizer {
    /** A texture with more pixels is left out: decoding it alone would take 64 MB. */
    static final long MAX_TEXTURE_PIXELS = 4096L * 4096;
    /**
     * The largest side PackConverter gets of a texture, which is subsampled to fit: its transformers build atlases many
     * times one texture's size, and a heap exhausted there would stop the whole compile, Java pack included.
     */
    static final int MAX_TEXTURE_SIDE = 1024;
    /** A flipbook strip is subsampled, all its frames alike, to at most the pixels of the largest texture. */
    static final long MAX_FLIPBOOK_PIXELS = (long) MAX_TEXTURE_SIDE * MAX_TEXTURE_SIDE;
    /** PackConverter's particle sheet is a particle's side squared a side: 32 px particles make a 1024 px sheet. */
    static final int MAX_PARTICLE_SIDE = 32;
    /** Every clock and compass frame goes into one atlas. */
    static final int MAX_ATLAS_FRAME_SIDE = 256;
    /** A glyph page is sixteen of its largest glyph a side. */
    static final int MAX_GLYPH_SIDE = 128;
    static final String MINECRAFT = "minecraft";
    private static final String DEFAULT_FONT = "minecraft:default";
    private static final Png.Size READABILITY_PROBE = new Png.Size(16, 16);
    private static final Set<String> TEXTURE_METADATA = Set.of("animation", "texture", "villager", "gui");
    private static final Set<String> CONVERTED_FONT_PROVIDERS = Set.of("bitmap", "reference", "space");
    private static final Set<String> OPERATING_SYSTEM_FILES = Set.of(".DS_Store", "Thumbs.db", "desktop.ini");
    private static final Pattern NAMESPACE = Pattern.compile("[a-z0-9_.-]+");
    private static final Pattern RESOURCE_PATH = Pattern.compile("[a-z0-9_.-]+(?:/[a-z0-9_.-]+)*");
    private static final Pattern ATLAS_FRAME = Pattern.compile("item/(?:clock|compass|recovery_compass)_[0-9]+");

    /** An animated block texture as a Bedrock flipbook: `frames` null plays every frame in order. */
    record Flipbook(String texture, int ticksPerFrame, List<Integer> frames, boolean blend) {}

    /** What PackConverter reads; `origins` maps each file back to its path in the upload, inside its overlay when it came from one. */
    record Sanitized(Map<String, byte[]> files, Map<String, String> origins, List<BedrockOutput.Skipped> skipped, List<Flipbook> flipbooks) {}

    /** A file the lane's client reads, and where it is in the upload. */
    private record UploadedFile(String origin, byte[] bytes) {}

    /** A bitmap font provider's glyph columns and rows. */
    private record Grid(int columns, int rows) {
        Grid fewest(Grid other) {
            return new Grid(Math.min(columns, other.columns), Math.min(rows, other.rows));
        }
    }

    /** A frame of a Java animation and how many ticks it shows. */
    private record TimedFrame(int index, int ticks) {}

    /** A resource pack format; one without a minor in `pack.mcmeta` takes the one its bound implies. */
    private record Format(int major, int minor) implements Comparable<Format> {
        private static final Comparator<Format> ORDER = Comparator.comparingInt(Format::major).thenComparingInt(Format::minor);

        static Format of(JsonElement value, int absentMinor) {
            if (value.isJsonArray()) return new Format(value.getAsJsonArray().get(0).getAsInt(), value.getAsJsonArray().get(1).getAsInt());
            return new Format(value.getAsInt(), absentMinor);
        }

        @Override
        public int compareTo(Format other) {
            return ORDER.compare(this, other);
        }
    }

    private final TargetSpec target;
    private final Map<String, UploadedFile> laneFiles;
    private final Map<String, byte[]> kept = new TreeMap<>();
    private final Map<String, String> origins = new HashMap<>();
    private final List<BedrockOutput.Skipped> skipped = new ArrayList<>();
    private final List<Flipbook> flipbooks = new ArrayList<>();
    private final Set<String> defaultFonts = new HashSet<>();
    /** A default-font page's texture and its fewest glyph columns and rows. */
    private final Map<String, Grid> defaultFontTextures = new HashMap<>();
    private final Set<String> otherFontTextures = new HashSet<>();

    private UploadedPackSanitizer(Map<String, byte[]> uploaded, TargetSpec target) {
        this.target = target;
        this.laneFiles = laneFiles(uploaded, target);
    }

    static Sanitized sanitize(Map<String, byte[]> uploaded, TargetSpec target) {
        return new UploadedPackSanitizer(uploaded, target).sanitize();
    }

    /** A pack of nothing but its metadata: what converting it produces comes from the vanilla pack alone. */
    static Sanitized empty(TargetSpec target) {
        return new UploadedPackSanitizer(Map.of(), target).sanitize();
    }

    private Sanitized sanitize() {
        readFonts();
        laneFiles.forEach(this::classify);
        kept.put("pack.mcmeta", ResourcePackCompiler.packMetadata(target));
        return new Sanitized(kept, origins, skipped, flipbooks);
    }

    private void classify(String path, UploadedFile file) {
        String name = path.substring(path.lastIndexOf('/') + 1);
        if (path.equals("pack.mcmeta") || path.equals("pack.png") || path.startsWith("__MACOSX/") || OPERATING_SYSTEM_FILES.contains(name)) return;
        String[] parts = path.split("/", 4);
        if (parts.length < 3 || !parts[0].equals("assets")) {
            skip(file, SkipReason.OTHER);
            return;
        }
        String namespace = parts[1];
        if (!NAMESPACE.matcher(namespace).matches() || !RESOURCE_PATH.matcher(path.substring("assets/".length() + namespace.length() + 1)).matches()) {
            skip(file, SkipReason.UNREADABLE);
            return;
        }
        if (parts.length == 3) {
            if (parts[2].equals("sounds.json")) keepJson(path, file);
            else skip(file, SkipReason.OTHER);
            return;
        }
        String category = parts[2], rest = parts[3];
        switch (category) {
            case "shaders", "post_effect" -> skip(file, SkipReason.SHADER);
            case "textures" -> texture(path, namespace, rest, file);
            case "sounds" -> {
                if (!rest.endsWith(".ogg")) skip(file, SkipReason.OTHER);
                // Custom namespaces keep their name on Bedrock: `theatron:bell` plays `sounds/theatron/bell`.
                else keep(namespace.equals(MINECRAFT) ? path : "assets/minecraft/sounds/" + namespace + "/" + rest, file, file.bytes());
            }
            case "font" -> font(namespace, rest, file);
            case "models" -> skip(file, namespace.equals(MINECRAFT) && rest.startsWith("item/") ? SkipReason.TEXTURE_ONLY_MODEL : SkipReason.OTHER);
            case "items" -> skip(file, namespace.equals(MINECRAFT) ? SkipReason.TEXTURE_ONLY_MODEL : SkipReason.OTHER);
            default -> skip(file, SkipReason.OTHER);
        }
    }

    private void texture(String path, String namespace, String rest, UploadedFile file) {
        if (rest.endsWith(".png.mcmeta")) {
            // Read with its texture; alone, it describes nothing.
            if (!laneFiles.containsKey(path.substring(0, path.length() - ".mcmeta".length()))) skip(file, SkipReason.OTHER);
            return;
        }
        UploadedFile metadata = laneFiles.get(path + ".mcmeta");
        SkipReason reason = textureReason(path, namespace, rest, file.bytes());
        if (reason != null) {
            skip(file, reason);
            if (metadata != null) skip(metadata, reason);
            return;
        }
        String texture = rest.substring(0, rest.length() - ".png".length());
        Png.Size limit = sizeLimit(path, texture);
        JsonObject animation = metadata == null ? null : animation(metadata);
        byte[] fitted = animation == null ? fit(file.bytes(), limit, Long.MAX_VALUE) : null;
        if (animation != null && namespace.equals(MINECRAFT) && texture.startsWith("block/")) {
            Flipbook flipbook = flipbook(texture, animation, file.bytes());
            byte[] strip = flipbook == null ? null : fit(file.bytes(), new Png.Size(limit.width(), Integer.MAX_VALUE), MAX_FLIPBOOK_PIXELS);
            if (strip != null && sameShape(strip, file.bytes())) {
                flipbooks.add(flipbook);
                fitted = strip;
            }
        }
        if (animation != null && fitted == null) {
            // Bedrock animates block textures only: anything else shows its first frame, not the whole strip.
            byte[] firstFrame = firstFrame(animation, file.bytes());
            fitted = firstFrame == null ? null : fit(firstFrame, limit, Long.MAX_VALUE);
            if (fitted != null) skip(metadata, texture.startsWith("item/") ? SkipReason.ANIMATED_ITEM_TEXTURE : SkipReason.OTHER);
            else skip(metadata, SkipReason.UNREADABLE);
        }
        if (fitted == null) skip(file, SkipReason.UNREADABLE);
        else keep(path, file, fitted);
    }

    /** A default-font page keeps its glyphs within their limit; particles and clock or compass frames are held smaller. */
    private Png.Size sizeLimit(String path, String texture) {
        Grid grid = defaultFontTextures.get(path);
        if (grid != null) {
            return new Png.Size(Math.min(MAX_TEXTURE_SIDE, MAX_GLYPH_SIDE * grid.columns()), Math.min(MAX_TEXTURE_SIDE, MAX_GLYPH_SIDE * grid.rows()));
        }
        if (texture.startsWith("particle/")) return new Png.Size(MAX_PARTICLE_SIDE, MAX_PARTICLE_SIDE);
        if (ATLAS_FRAME.matcher(texture).matches()) return new Png.Size(MAX_ATLAS_FRAME_SIDE, MAX_ATLAS_FRAME_SIDE);
        return new Png.Size(MAX_TEXTURE_SIDE, MAX_TEXTURE_SIDE);
    }

    /** The texture subsampled to fit `max` and `maxPixels`; the same bytes when it already fits, null when unreadable. */
    private static byte[] fit(byte[] png, Png.Size max, long maxPixels) {
        try {
            int divisor = Png.divisor(Png.size(png), max, maxPixels);
            return divisor == 1 ? png : Png.encode(Png.decode(png, divisor));
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }

    /** A strip subsampled with its frames still square: its width divides its height as before. */
    private static boolean sameShape(byte[] fitted, byte[] original) {
        try {
            Png.Size after = Png.size(fitted), before = Png.size(original);
            return (long) after.height() * before.width() == (long) before.height() * after.width();
        } catch (IOException unreadable) {
            return false;
        }
    }

    private SkipReason textureReason(String path, String namespace, String rest, byte[] png) {
        if (!rest.endsWith(".png")) return SkipReason.OTHER;
        if (!namespace.equals(MINECRAFT)) {
            // PackConverter names Bedrock textures by path alone, so only a font page may come from another namespace.
            if (defaultFontTextures.containsKey(path)) return readable(png);
            return otherFontTextures.contains(path) ? SkipReason.NON_DEFAULT_FONT : SkipReason.OTHER;
        }
        String texture = rest.substring(0, rest.length() - ".png".length());
        if ((texture.startsWith("gui/container/") || texture.startsWith("gui/sprites/container/"))
            && JsonMappings.getMapping("textures").map(texture).equals(List.of(texture))) {
            return SkipReason.CUSTOM_GUI;
        }
        return readable(png);
    }

    /** Null when the texture decodes within the pixel limit; decoded subsampled, so a large one costs little memory. */
    private static SkipReason readable(byte[] png) {
        try {
            Png.Size size = Png.size(png);
            if (size.width() < 1 || size.height() < 1) return SkipReason.UNREADABLE;
            if (size.pixels() > MAX_TEXTURE_PIXELS) return SkipReason.OTHER;
            Png.decodeWithin(png, READABILITY_PROBE);
            return null;
        } catch (IOException | RuntimeException unreadable) {
            return SkipReason.UNREADABLE;
        }
    }

    /** The texture's `animation` section, or null; a metadata file creative or Bedrock cannot read is reported unreadable. */
    private JsonObject animation(UploadedFile metadata) {
        JsonObject root = Json.objectOrNull(metadata.bytes());
        if (root == null || !TEXTURE_METADATA.containsAll(root.keySet())) {
            skip(metadata, SkipReason.UNREADABLE);
            return null;
        }
        JsonElement animation = root.get("animation");
        return animation != null && animation.isJsonObject() ? animation.getAsJsonObject() : null;
    }

    /**
     * Square frames stacked in one strip, as Bedrock flipbooks require. Java's per-frame times become repeated frames at
     * the greatest common tick; null when the strip is not Bedrock's shape.
     */
    private static Flipbook flipbook(String texture, JsonObject animation, byte[] png) {
        try {
            Png.Size size = Png.size(png);
            Png.Size frame = frameSize(animation, size);
            if (frame.width() != size.width() || frame.height() != size.width() || size.height() % frame.height() != 0) return null;
            int count = size.height() / frame.height();
            int frametime = animation.has("frametime") ? animation.get("frametime").getAsInt() : 1;
            if (frametime < 1) return null;
            boolean blend = animation.has("interpolate") && animation.get("interpolate").getAsBoolean();
            if (!animation.has("frames")) return new Flipbook(texture, frametime, null, blend);
            List<TimedFrame> timed = new ArrayList<>();
            for (JsonElement element : animation.getAsJsonArray("frames")) {
                int index, ticks;
                if (element.isJsonObject()) {
                    index = element.getAsJsonObject().get("index").getAsInt();
                    ticks = element.getAsJsonObject().has("time") ? element.getAsJsonObject().get("time").getAsInt() : frametime;
                } else {
                    index = element.getAsInt();
                    ticks = frametime;
                }
                if (index < 0 || index >= count || ticks < 1) return null;
                timed.add(new TimedFrame(index, ticks));
            }
            if (timed.isEmpty()) return null;
            int ticksPerFrame = 0;
            for (TimedFrame entry : timed) ticksPerFrame = gcd(ticksPerFrame, entry.ticks());
            List<Integer> frames = new ArrayList<>();
            for (TimedFrame entry : timed) for (int repeat = 0; repeat < entry.ticks() / ticksPerFrame; repeat++) frames.add(entry.index());
            return new Flipbook(texture, ticksPerFrame, List.copyOf(frames), blend);
        } catch (IOException | RuntimeException malformed) {
            return null;
        }
    }

    /** Java's frame size: `width` and `height` when given, otherwise square frames of the texture's shorter side. */
    private static Png.Size frameSize(JsonObject animation, Png.Size size) {
        Integer width = animation.has("width") ? animation.get("width").getAsInt() : null;
        Integer height = animation.has("height") ? animation.get("height").getAsInt() : null;
        if (width == null && height == null) {
            int side = Math.min(size.width(), size.height());
            return new Png.Size(side, side);
        }
        return new Png.Size(width == null ? size.width() : width, height == null ? size.height() : height);
    }

    private static byte[] firstFrame(JsonObject animation, byte[] png) {
        try {
            BufferedImage image = Png.decode(png);
            Png.Size frame = frameSize(animation, new Png.Size(image.getWidth(), image.getHeight()));
            if (frame.width() < 1 || frame.height() < 1 || frame.width() > image.getWidth() || frame.height() > image.getHeight()) return null;
            return Png.encode(image.getSubimage(0, 0, frame.width(), frame.height()));
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }

    private static int gcd(int a, int b) {
        return b == 0 ? a : gcd(b, a % b);
    }

    /**
     * The default font and the fonts it references keep their bitmap, space and reference providers, which are what
     * PackConverter draws into Bedrock glyph pages; a provider it would fail on makes the font unreadable.
     */
    private void font(String namespace, String rest, UploadedFile file) {
        String key = namespace + ":" + rest.substring(0, Math.max(0, rest.length() - ".json".length()));
        if (!rest.endsWith(".json") || !defaultFonts.contains(key)) {
            skip(file, rest.endsWith(".json") && Json.objectOrNull(file.bytes()) == null ? SkipReason.UNREADABLE : SkipReason.NON_DEFAULT_FONT);
            return;
        }
        JsonObject font = Json.objectOrNull(file.bytes());
        JsonArray providers = new JsonArray();
        for (JsonElement provider : font.getAsJsonArray("providers")) {
            String type = string(provider, "type");
            if (type == null || !CONVERTED_FONT_PROVIDERS.contains(type)) continue;
            JsonObject entry = provider.getAsJsonObject();
            if (type.equals("bitmap") ? !drawable(entry) : type.equals("space") && !spacing(entry)) {
                skip(file, SkipReason.UNREADABLE);
                return;
            }
            providers.add(entry);
        }
        JsonObject drawn = new JsonObject();
        drawn.add("providers", providers);
        keep("assets/" + namespace + "/font/" + rest, file, Json.bytes(drawn));
    }

    /** A bitmap page whose texture is in the pack, with one row of characters per glyph row that fits the texture. */
    private boolean drawable(JsonObject provider) {
        String texture = texturePath(string(provider, "file"));
        UploadedFile file = texture == null ? null : laneFiles.get(texture);
        if (file == null || readable(file.bytes()) != null || !provider.has("chars")) return false;
        try {
            Png.Size size = Png.size(file.bytes());
            JsonArray rows = provider.getAsJsonArray("chars");
            if (rows.isEmpty() || rows.size() > size.height()) return false;
            int columns = rows.get(0).getAsString().length();
            if (columns < 1 || columns > size.width()) return false;
            for (JsonElement row : rows) if (row.getAsString().length() != columns) return false;
            return true;
        } catch (IOException | RuntimeException malformed) {
            return false;
        }
    }

    /** Every advance names a character, which PackConverter reads as the key's first. */
    private static boolean spacing(JsonObject provider) {
        return provider.get("advances") instanceof JsonObject advances && advances.keySet().stream().noneMatch(String::isEmpty);
    }

    /** Which fonts the default font reaches, and the bitmap textures of those and of every other font. */
    private void readFonts() {
        Map<String, JsonObject> fonts = new HashMap<>();
        laneFiles.forEach((path, file) -> {
            String[] parts = path.split("/", 4);
            if (parts.length == 4 && parts[0].equals("assets") && parts[2].equals("font") && parts[3].endsWith(".json")) {
                JsonObject font = Json.objectOrNull(file.bytes());
                if (font != null && font.has("providers") && font.get("providers").isJsonArray()) {
                    fonts.put(parts[1] + ":" + parts[3].substring(0, parts[3].length() - ".json".length()), font);
                }
            }
        });
        Deque<String> reachable = new ArrayDeque<>(List.of(DEFAULT_FONT));
        while (!reachable.isEmpty()) {
            String key = reachable.pop();
            JsonObject font = fonts.get(key);
            if (font == null || !defaultFonts.add(key)) continue;
            for (JsonElement provider : font.getAsJsonArray("providers")) {
                String id = string(provider, "id");
                if ("reference".equals(string(provider, "type")) && id != null) reachable.push(id.contains(":") ? id : MINECRAFT + ":" + id);
            }
        }
        fonts.forEach((key, font) -> {
            for (JsonElement provider : font.getAsJsonArray("providers")) {
                String texture = "bitmap".equals(string(provider, "type")) ? texturePath(string(provider, "file")) : null;
                if (texture == null) continue;
                if (!defaultFonts.contains(key)) {
                    otherFontTextures.add(texture);
                    continue;
                }
                defaultFontTextures.merge(texture, grid(provider), Grid::fewest);
            }
        });
    }

    /** A bitmap provider's glyph columns and rows, at least one each. */
    private static Grid grid(JsonElement provider) {
        JsonElement chars = provider.getAsJsonObject().get("chars");
        if (chars == null || !chars.isJsonArray() || chars.getAsJsonArray().isEmpty()) return new Grid(1, 1);
        JsonElement row = chars.getAsJsonArray().get(0);
        int columns = row.isJsonPrimitive() ? Math.max(1, row.getAsString().length()) : 1;
        return new Grid(columns, chars.getAsJsonArray().size());
    }

    /**
     * PackConverter reads a bitmap page's name from `font/` to `.png`; a page anywhere else is left out rather than let it
     * fail the whole texture conversion.
     */
    private static String texturePath(String file) {
        if (file == null) return null;
        int separator = file.indexOf(':');
        String namespace = separator < 0 ? MINECRAFT : file.substring(0, separator), path = file.substring(separator + 1);
        return path.startsWith("font/") && path.endsWith(".png") && path.length() > "font/.png".length()
            ? "assets/" + namespace + "/textures/" + path : null;
    }

    private void keepJson(String path, UploadedFile file) {
        if (Json.objectOrNull(file.bytes()) == null) skip(file, SkipReason.UNREADABLE);
        else keep(path, file, file.bytes());
    }

    private void keep(String path, UploadedFile file, byte[] bytes) {
        kept.put(path, bytes);
        origins.put(path, file.origin());
    }

    private void skip(UploadedFile file, SkipReason reason) {
        skipped.add(new BedrockOutput.Skipped(file.origin(), reason));
    }

    /**
     * The files the lane's client reads: the root, then each overlay whose formats include the lane, a later overlay over
     * an earlier one as Minecraft stacks them. Files of overlays for other versions are not this lane's and are not listed.
     */
    private static Map<String, UploadedFile> laneFiles(Map<String, byte[]> uploaded, TargetSpec target) {
        List<String> declared = new ArrayList<>(), applied = new ArrayList<>();
        JsonObject metadata = uploaded.containsKey("pack.mcmeta") ? Json.objectOrNull(uploaded.get("pack.mcmeta")) : null;
        JsonElement overlays = metadata == null || !metadata.has("overlays") ? null : metadata.get("overlays");
        if (overlays != null && overlays.isJsonObject() && overlays.getAsJsonObject().get("entries") instanceof JsonArray entries) {
            for (JsonElement element : entries) {
                String directory = element.isJsonObject() ? string(element, "directory") : null;
                if (directory == null || directory.isEmpty() || directory.contains("/")) continue;
                declared.add(directory);
                if (applies(element.getAsJsonObject(), target)) applied.add(directory);
            }
        }
        Map<String, UploadedFile> files = new TreeMap<>();
        uploaded.forEach((path, bytes) -> {
            if (!declared.contains(path.substring(0, Math.max(0, path.indexOf('/'))))) files.put(path, new UploadedFile(path, bytes));
        });
        for (String directory : applied) {
            uploaded.forEach((path, bytes) -> {
                if (path.startsWith(directory + "/")) files.put(path.substring(directory.length() + 1), new UploadedFile(path, bytes));
            });
        }
        return files;
    }

    /** An overlay's `formats` (before 1.21.9) or `min_format`/`max_format` (from 1.21.9) include the lane's format. */
    private static boolean applies(JsonObject overlay, TargetSpec target) {
        try {
            Format lane = new Format(target.packFormat(), target.packFormatMinor());
            if (overlay.has("min_format") || overlay.has("max_format")) {
                Format min = overlay.has("min_format") ? Format.of(overlay.get("min_format"), 0) : new Format(0, 0);
                Format max = overlay.has("max_format") ? Format.of(overlay.get("max_format"), Integer.MAX_VALUE) : new Format(Integer.MAX_VALUE, 0);
                return min.compareTo(lane) <= 0 && lane.compareTo(max) <= 0;
            }
            JsonElement formats = overlay.get("formats");
            int min, max;
            if (formats.isJsonPrimitive()) {
                min = max = formats.getAsInt();
            } else if (formats.isJsonArray()) {
                min = formats.getAsJsonArray().get(0).getAsInt();
                max = formats.getAsJsonArray().get(formats.getAsJsonArray().size() - 1).getAsInt();
            } else {
                min = formats.getAsJsonObject().get("min_inclusive").getAsInt();
                max = formats.getAsJsonObject().get("max_inclusive").getAsInt();
            }
            return min <= lane.major() && lane.major() <= max;
        } catch (RuntimeException malformed) {
            return false;
        }
    }

    private static String string(JsonElement object, String field) {
        JsonElement value = object.isJsonObject() ? object.getAsJsonObject().get(field) : null;
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString() ? value.getAsString() : null;
    }
}
