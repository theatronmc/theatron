package com.apeyron.theatron.module.world;


import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.World;

/**
 * One authored POINT as deployed to this server — the half of the world map that is not a
 * rectangle: where players appear, and places worth arriving at.
 *
 * <p>Built from protected runtime resources and held by {@link PointRuntime}. Kept deliberately
 * parallel to {@link com.apeyron.theatron.plugin.region.DeployedRegion}: one shape and one parser.
 *
 * <p>{@code y} is a nullable {@link Integer} and not an {@code int}. Null MEANS "put it on the
 * ground" — a top-down map knows X and Z, and only the machine holding the world knows where the
 * surface is at that column. A primitive would collapse that into 0, which is bedrock.
 */
public final class DeployedPoint {

    /** What a point is. Anything else on the wire is dropped rather than guessed at. */
    public enum Kind {
        /** Where players appear. Sets the world's spawn point. */
        SPAWN,
        /** A place: it announces itself when a player arrives. */
        POI;

        public static Kind from(String raw) {
            if (raw == null) return null;
            return switch (raw.toLowerCase(java.util.Locale.ROOT)) {
                case "spawn" -> SPAWN;
                case "poi" -> POI;
                default -> null;
            };
        }

        public String wire() {
            return name().toLowerCase(java.util.Locale.ROOT);
        }
    }

    public final String key;
    public final Kind kind;
    public final String label;
    public final String world;
    public final int x;
    public final int z;
    /** Authored height, or {@code null} for "on the ground". */
    public final Integer y;
    /** The kind's own settings, read by whoever executes that kind. */
    public final JsonObject config;

    public DeployedPoint(
        String key, Kind kind, String label, String world, int x, int z, Integer y, JsonObject config
    ) {
        this.key = key;
        this.kind = kind;
        this.label = label;
        this.world = world;
        this.x = x;
        this.z = z;
        this.y = y;
        this.config = config == null ? new JsonObject() : config;
    }

    /**
     * Where this point actually is, resolving the world and the ground.
     *
     * <p>The +0.5 on X and Z puts it in the MIDDLE of the block rather than on its corner, which is
     * where a character standing on a one-block pillar has to be to not fall off it, and where a
     * player's spawn reads as "in the square" rather than "against the wall".
     *
     * @return the location, or {@code null} if the named world is not loaded and there is no
     *     default to fall back to
     */
    public Location resolve() {
        World w = world != null ? Bukkit.getWorld(world) : null;
        if (w == null) w = Bukkit.getWorlds().isEmpty() ? null : Bukkit.getWorlds().get(0);
        if (w == null) return null;
        // `getHighestBlockYAt` LOADS the chunk if it is not loaded. That is intended here — a point
        // is applied on a deploy or a boot sweep, not on a tick — but it is the reason this method
        // is main-thread only like everything else that touches the world (ADR-0012).
        int resolvedY = y != null ? y : w.getHighestBlockYAt(x, z) + 1;
        return new Location(w, x + 0.5, resolvedY, z + 0.5);
    }

    /** Serialise to the runtime JSON shape used by persistence and materializers. */
    public JsonObject toJson() {
        JsonObject o = new JsonObject();
        o.addProperty("key", key);
        o.addProperty("kind", kind.wire());
        o.addProperty("label", label);
        o.addProperty("world", world);
        o.addProperty("x", x);
        o.addProperty("z", z);
        if (y != null) o.addProperty("y", y);
        o.add("config", config);
        return o;
    }

    /**
     * Parse one point from the runtime JSON shape, or {@code null} when it carries no
     * key or a kind this jar does not know.
     *
     * <p>An unknown kind is DROPPED rather than guessed at, and that is the version-skew answer: a
     * newer dashboard that learns to place a portal must not make an older jar do something
     * arbitrary with it. The caller logs what it dropped so an operator can see why their new toy
     * did nothing on this server.
     */
    public static DeployedPoint fromJson(JsonObject o) {
        String key = Frames.string(o, "key", null);
        if (key == null || key.isBlank()) return null;
        Kind kind = Kind.from(Frames.string(o, "kind", null));
        if (kind == null) return null;

        JsonObject config = o.has("config") && o.get("config").isJsonObject()
            ? o.getAsJsonObject("config") : new JsonObject();

        return new DeployedPoint(
            key,
            kind,
            Frames.string(o, "label", key),
            Frames.string(o, "world", null),
            Frames.integer(o, "x", 0),
            Frames.integer(o, "z", 0),
            Frames.has(o, "y") ? Frames.integer(o, "y", 0) : null,
            config);
    }
}

