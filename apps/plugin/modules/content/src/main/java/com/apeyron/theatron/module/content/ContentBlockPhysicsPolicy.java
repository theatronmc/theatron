package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.module.content.ContentBlockProfile.Shape;
import com.google.gson.JsonObject;
import org.bukkit.Material;
import org.bukkit.block.data.BlockData;

import java.util.Arrays;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

import static com.apeyron.theatron.module.content.ContentContractValues.bool;
import static com.apeyron.theatron.module.content.ContentContractValues.invalid;
import static com.apeyron.theatron.module.content.ContentContractValues.object;
import static com.apeyron.theatron.module.content.ContentContractValues.oneOf;
import static com.apeyron.theatron.module.content.ContentContractValues.rejectUnknown;
import static com.apeyron.theatron.module.content.ContentContractValues.string;

/**
 * A block profile's {@code physics}: one explicit policy per native force, and every Java layer's check of it (the record by
 * shape, the contract by shape and, for fire, against the exact target, and the parser); {@code block-physics.ts} is the shared
 * TypeScript validator and {@link ContentBlockPhysics} applies it. Every default keeps the instance as placed except
 * {@code blastResistant}, false by default as in the reference and vanilla (an explosion destroys it). Every other removal or
 * native change is an opt-in, only where the shape's backing undergoes it natively: a piston destroying a string, chorus or door;
 * a fluid washing a string or chorus away, or waterlogging a stair, slab, trapdoor or grate; fire; redstone opening a door or
 * trapdoor. A bulb's redstone is always native: 1.21.4 raises no event before toggling one.
 */
record ContentBlockPhysicsPolicy(boolean immovable, Fluids fluids, boolean blastResistant, boolean flammable, Redstone redstone) {
    static final Set<String> FIELDS = Set.of("immovable", "fluids", "blastResistant", "flammable", "redstone");

    enum Fluids {
        RESIST, BREAK, WATERLOG;

        String wireName() { return name().toLowerCase(Locale.ROOT); }
    }

    enum Redstone {
        DENY, ALLOW;

        String wireName() { return name().toLowerCase(Locale.ROOT); }
    }

    private static final Set<String> FLUIDS = Arrays.stream(Fluids.values()).map(Fluids::wireName).collect(Collectors.toUnmodifiableSet());
    private static final Set<String> REDSTONE = Arrays.stream(Redstone.values()).map(Redstone::wireName).collect(Collectors.toUnmodifiableSet());

    ContentBlockPhysicsPolicy {
        Objects.requireNonNull(fluids, "fluids");
        Objects.requireNonNull(redstone, "redstone");
    }

    /** A shape's policies when it states none: the instance stays as placed under every force but an explosion. */
    static ContentBlockPhysicsPolicy defaults(Shape shape) {
        return new ContentBlockPhysicsPolicy(true, Fluids.RESIST, false, false, shape == Shape.BULB ? Redstone.ALLOW : Redstone.DENY);
    }

    /** Whether a piston destroys the shape's backing natively (a tripwire, a chorus plant, a door) rather than moving it. */
    static boolean pistonDestroys(Shape shape) {
        return shape == Shape.STRING || shape == Shape.CHORUS || shape == Shape.DOOR;
    }

    /** The fluid policies a shape may state: what a fluid can natively do to its backing, or resist it. */
    static Set<Fluids> fluids(Shape shape) {
        return switch (shape) {
            case STRING, CHORUS -> EnumSet.of(Fluids.RESIST, Fluids.BREAK);
            case STAIR, SLAB, TRAPDOOR, GRATE -> EnumSet.of(Fluids.RESIST, Fluids.WATERLOG);
            case FULL, DOOR, BULB -> EnumSet.of(Fluids.RESIST);
        };
    }

    /** The redstone policies a shape may state: a door or trapdoor either, a bulb only native, everything else denied. */
    static Set<Redstone> redstone(Shape shape) {
        return switch (shape) {
            case DOOR, TRAPDOOR -> EnumSet.of(Redstone.DENY, Redstone.ALLOW);
            case BULB -> EnumSet.of(Redstone.ALLOW);
            default -> EnumSet.of(Redstone.DENY);
        };
    }

    String problem(Shape shape) {
        String problem = immovableProblem(shape);
        if (problem == null) problem = fluidsProblem(shape);
        return problem != null ? problem : redstoneProblem(shape);
    }

    private String immovableProblem(Shape shape) {
        return immovable || pistonDestroys(shape) ? null
            : "A piston moves a " + shape.wireName() + " block and its identity cannot move with it: it stays immovable";
    }

    private String fluidsProblem(Shape shape) {
        return fluids(shape).contains(fluids) ? null : "A fluid cannot " + fluids.wireName() + " a " + shape.wireName() + " block";
    }

    private String redstoneProblem(Shape shape) {
        if (redstone(shape).contains(redstone)) return null;
        return shape == Shape.BULB ? "A bulb keeps its native redstone: 1.21.4 raises no event a denial could hold"
            : "A " + shape.wireName() + " block has no native redstone change to allow";
    }

    /** What these policies let a cell change and stay its instance: {@code waterlogged}, or a door's {@code open}/{@code powered}. */
    Set<String> tolerated() {
        Set<String> tolerated = new HashSet<>();
        if (fluids == Fluids.WATERLOG) tolerated.add("waterlogged");
        if (redstone == Redstone.ALLOW) {
            tolerated.add("open");
            tolerated.add("powered");
        }
        return Set.copyOf(tolerated);
    }

    /** Whether {@code observed} is dry where no water may enter: a slab's fingerprint names only its type. */
    boolean keeps(BlockData observed) {
        return fluids == Fluids.WATERLOG
            || !"true".equals(ContentBlockShapes.Native.parse(observed.getAsString()).properties().get("waterlogged"));
    }

    /** The published {@code physics} object: every policy stated, each one the shape may take; fire only for a backing that burns. */
    static void validate(RuntimeResourceView resource, JsonObject config, String path, Shape shape, Material backing)
        throws InvalidRuntimeResourceException {
        String at = path + ".physics";
        JsonObject physics = object(resource, config, "physics", at);
        rejectUnknown(resource, physics, at, FIELDS);
        boolean immovable = bool(resource, physics, "immovable", at + ".immovable");
        String fluids = string(resource, physics, "fluids", at + ".fluids", 16);
        oneOf(resource, fluids, at + ".fluids", FLUIDS);
        boolean blastResistant = bool(resource, physics, "blastResistant", at + ".blastResistant");
        boolean flammable = bool(resource, physics, "flammable", at + ".flammable");
        String redstone = string(resource, physics, "redstone", at + ".redstone", 16);
        oneOf(resource, redstone, at + ".redstone", REDSTONE);
        var policy = new ContentBlockPhysicsPolicy(immovable, Fluids.valueOf(fluids.toUpperCase(Locale.ROOT)), blastResistant, flammable,
            Redstone.valueOf(redstone.toUpperCase(Locale.ROOT)));
        String problem = policy.immovableProblem(shape);
        if (problem != null) throw invalid(resource, at + ".immovable", problem);
        problem = policy.fluidsProblem(shape);
        if (problem != null) throw invalid(resource, at + ".fluids", problem);
        problem = policy.redstoneProblem(shape);
        if (problem != null) throw invalid(resource, at + ".redstone", problem);
        // Fire burns only what the target's fire burns: flammable on stone could change nothing, so it is refused.
        if (flammable && !backing.isBurnable())
            throw invalid(resource, at + ".flammable", "fire never burns this backing on this exact target: flammable would change nothing");
    }

    static ContentBlockPhysicsPolicy parse(JsonObject config) {
        JsonObject physics = config.getAsJsonObject("physics");
        return new ContentBlockPhysicsPolicy(physics.get("immovable").getAsBoolean(),
            Fluids.valueOf(physics.get("fluids").getAsString().toUpperCase(Locale.ROOT)),
            physics.get("blastResistant").getAsBoolean(), physics.get("flammable").getAsBoolean(),
            Redstone.valueOf(physics.get("redstone").getAsString().toUpperCase(Locale.ROOT)));
    }
}
