package com.apeyron.theatron.module.content;

import com.apeyron.theatron.module.content.ContentBlockProfile.Orientation;
import com.apeyron.theatron.module.content.ContentBlockProfile.Shape;
import org.bukkit.Bukkit;
import org.bukkit.Material;
import org.bukkit.World;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.BlockType;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.Directional;
import org.bukkit.block.data.Orientable;
import org.bukkit.block.data.type.Stairs;
import org.bukkit.block.data.type.TrapDoor;
import org.bukkit.util.Vector;

import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.SortedMap;
import java.util.StringJoiner;
import java.util.TreeMap;

/**
 * What each shape is on its native backing: which backings can carry it on the exact target, which properties its profile
 * declares, which its placement sets from the click, which may change without changing the instance (its fingerprint's
 * tolerance), and the placement rules. The one entry point for every shape; string and chorus hand over to
 * {@link ContentBlockSupportShapes}, slab and door to {@link ContentBlockDoorSlabShapes}. Placement follows the backing's native
 * placement, except that the declared state wins where the native one would read the world (redstone next to a trapdoor).
 */
final class ContentBlockShapes {
    private ContentBlockShapes() {}

    /** A placement's click: the block and face, where on it ({@code hit}, relative; null when unknown), and the player's look. */
    record Aim(Block clicked, BlockFace face, Vector hit, float yaw, float pitch) {
        Aim { Objects.requireNonNull(face, "face"); }

        double hitY() { return hit == null ? 0 : hit.getY(); }
    }

    /** Values a profile may declare for properties shapes leave to their state. {@code waterlogged} and {@code powered} are only
     * false: a native placement in air is never waterlogged. What water and redstone change later is the profile's physics. */
    static final Map<String, Set<String>> DECLARED_VALUES = Map.of(
        "waterlogged", Set.of("false"), "powered", Set.of("false"), "open", Set.of("false", "true"), "lit", Set.of("false", "true"));

    private static final Set<BlockFace> HORIZONTAL_FACES = EnumSet.of(BlockFace.NORTH, BlockFace.SOUTH, BlockFace.EAST, BlockFace.WEST);
    private static final Set<BlockFace> ALL_FACES = EnumSet.of(BlockFace.NORTH, BlockFace.SOUTH, BlockFace.EAST, BlockFace.WEST,
        BlockFace.UP, BlockFace.DOWN);

    static List<Orientation> orientations(Shape shape) {
        return switch (shape) {
            case FULL -> List.of(Orientation.FIXED, Orientation.AXIS, Orientation.HORIZONTAL, Orientation.FACING);
            case STAIR, TRAPDOOR, DOOR -> List.of(Orientation.HORIZONTAL);
            case STRING, CHORUS, GRATE, BULB, SLAB -> List.of(Orientation.FIXED);
        };
    }

    /** The name every shaped backing carries (a full block's none); a trapdoor's {@code _trapdoor} never ends in {@code _door}. */
    static String suffix(Shape shape) {
        return switch (shape) {
            case STAIR -> "_stairs";
            case SLAB -> "_slab";
            case DOOR -> "_door";
            case TRAPDOOR -> "_trapdoor";
            case GRATE -> "_grate";
            case BULB -> "_bulb";
            default -> null;
        };
    }

    static Set<String> requiredState(Shape shape) {
        return switch (shape) {
            case STAIR, GRATE -> Set.of("waterlogged");
            case TRAPDOOR -> Set.of("open", "powered", "waterlogged");
            case BULB -> Set.of("lit", "powered");
            case FULL, STRING, CHORUS, SLAB, DOOR -> Set.of();
        };
    }

    static Set<String> optionalState(Shape shape, Orientation orientation) {
        if (shape != Shape.FULL) return Set.of();
        return switch (orientation) {
            case FACING -> Set.of("powered");
            case FIXED -> Set.of("lit");
            case AXIS, HORIZONTAL -> Set.of();
        };
    }

    /** Fixed full backings whose one property is {@code lit}: the redstone lamp, whose light Paper asks about through
     * {@code BlockRedstoneEvent} on both targets. Redstone ores are not: a touch lights them with no event to guard. */
    static final Set<String> LIT_FULL_BACKINGS = Set.of("minecraft:redstone_lamp");

    static Set<String> placedProperties(Shape shape, Orientation orientation) {
        return switch (shape) {
            case FULL -> switch (orientation) {
                case FIXED -> Set.of();
                case AXIS -> Set.of("axis");
                case HORIZONTAL, FACING -> Set.of("facing");
            };
            case STAIR -> Set.of("facing", "half", "shape");
            case TRAPDOOR -> Set.of("facing", "half");
            case STRING, CHORUS -> ContentBlockSupportShapes.connections(shape);
            case SLAB, DOOR -> ContentBlockDoorSlabShapes.placedProperties(shape);
            case GRATE, BULB -> Set.of();
        };
    }

    /** What may change on an owned cell without changing its instance, by backing: what neighbours or redstone change that no
     * guard can stop without a physics listener. A stair's {@code shape}; a trapdoor's {@code powered} (1.21.4 follows power
     * without an event); a bulb's {@code lit} and {@code powered} (1.21.4 raises no event). Others tolerate their own. */
    static Set<String> tolerated(String backing) {
        if (backing.endsWith("_stairs")) return Set.of("shape");
        if (backing.endsWith("_trapdoor")) return Set.of("powered");
        if (backing.endsWith("_bulb")) return Set.of("lit", "powered");
        return Set.of();
    }

    /** Whether the backing has a hand use a profile may allow: a trapdoor's and a door's; elsewhere {@code allow} is refused. */
    static boolean hasNativeUse(Shape shape) {
        return shape == Shape.TRAPDOOR || shape == Shape.DOOR;
    }

    /** What an allowed native use changes, tolerated by the fingerprint: {@code open}. A door tolerates {@code open} and
     * {@code powered} under either policy anyway: a villager opens a wooden door without any event. */
    static Set<String> nativeUseChanges(Shape shape) {
        return hasNativeUse(shape) ? Set.of("open") : Set.of();
    }

    static boolean nativeRedstone(Material material) {
        return material.getKey().getKey().endsWith("_bulb");
    }

    static String declarationProblem(Shape shape, Orientation orientation, String backing, Map<String, String> state) {
        if (!orientations(shape).contains(orientation))
            return "A " + shape.wireName() + " block is placed " + names(orientations(shape)) + ", not " + orientation.wireName();
        if (ContentBlockSupportShapes.dependsOnSupport(shape)) return null;
        String suffix = suffix(shape);
        if (suffix != null && !backing.endsWith(suffix)) return "A " + shape.wireName() + " block's backing is a *" + suffix + " block";
        for (Shape other : Shape.values()) {
            String its = suffix(other);
            if (other != shape && its != null && backing.endsWith(its))
                return "A *" + its + " backing is a " + other.wireName() + " block, not a " + shape.wireName() + " block";
        }
        if (ContentBlockDoorSlabShapes.handles(shape)) return null;
        Set<String> allowed = new HashSet<>(requiredState(shape));
        allowed.addAll(optionalState(shape, orientation));
        for (var entry : state.entrySet()) {
            if (!allowed.contains(entry.getKey())) return "A " + shape.wireName() + " block does not declare " + entry.getKey();
            if (!DECLARED_VALUES.get(entry.getKey()).contains(entry.getValue()))
                return "A " + shape.wireName() + " block is not placed with " + entry.getKey() + "=" + entry.getValue();
        }
        for (String required : requiredState(shape)) {
            if (!state.containsKey(required)) return "A " + shape.wireName() + " block declares " + required;
        }
        return null;
    }

    static String backingProblem(Shape shape, Orientation orientation, Material material) {
        BlockType type = material.asBlockType();
        if (type == null) return "it is not a block";
        BlockData defaults = material.createBlockData();
        Set<String> properties = ContentBlockProfileContract.properties(material);
        String key = material.getKey().toString();
        String suffix = suffix(shape);
        if (suffix != null && !key.endsWith(suffix)) return "a " + shape.wireName() + " block's backing is a *" + suffix + " block";
        return switch (shape) {
            case FULL -> fullProblem(orientation, key, type, defaults, properties);
            case STAIR -> defaults instanceof Stairs && properties.equals(Set.of("facing", "half", "shape", "waterlogged"))
                && !type.hasGravity() ? null : "it must be a native stair";
            case TRAPDOOR -> defaults instanceof TrapDoor && properties.equals(Set.of("facing", "half", "open", "powered", "waterlogged"))
                && !type.hasGravity() ? null : "it must be a native trapdoor";
            case GRATE -> properties.equals(Set.of("waterlogged")) && placedStill(type)
                ? null : "it must be a native grate, whose only state is waterlogged";
            case BULB -> properties.equals(Set.of("lit", "powered")) && placedStill(type)
                ? null : "it must be a native bulb, whose only state is lit and powered";
            case STRING, CHORUS -> ContentBlockSupportShapes.backingProblem(shape, material);
            case SLAB, DOOR -> ContentBlockDoorSlabShapes.backingProblem(shape, material);
        };
    }

    /** A full cube: solid, not falling, no native use, and occluding unless six-way: Bukkit's occluding means "conducts
     * redstone", which the observer, a full opaque cube, never does. A six-way backing may carry a {@code powered} flag. */
    private static String fullProblem(Orientation orientation, String key, BlockType type, BlockData defaults, Set<String> properties) {
        return switch (orientation) {
            case FIXED -> placedStill(type) && type.isOccluding()
                && (properties.isEmpty() || LIT_FULL_BACKINGS.contains(key) && properties.equals(Set.of("lit")))
                ? null : "it must be solid, occluding, stateless (a redstone lamp's lit aside), not falling and without a native use";
            case AXIS -> placedStill(type) && type.isOccluding() && properties.equals(Set.of("axis"))
                && defaults instanceof Orientable pillar && pillar.getAxes().size() == 3
                ? null : "it must be a solid, occluding pillar without a native use whose only state is its axis on all three axes";
            case HORIZONTAL -> placedStill(type) && type.isOccluding() && properties.equals(Set.of("facing"))
                && defaults instanceof Directional facing && facing.getFaces().equals(HORIZONTAL_FACES)
                ? null : "it must be a solid, occluding block without a native use whose only state is a horizontal facing";
            case FACING -> placedStill(type) && properties.contains("facing") && Set.of("facing", "powered").containsAll(properties)
                && defaults instanceof Directional facing && facing.getFaces().equals(ALL_FACES)
                ? null : "it must be a solid block without a native use that faces all six directions, with at most a redstone flag";
        };
    }

    private static boolean placedStill(BlockType type) {
        return type.isSolid() && !type.hasGravity() && !type.isInteractable();
    }

    /** The native data a placement makes, one per cell from {@code target} upward: the declared state, oriented and connected. */
    static List<BlockData> placed(ContentBlockProfile profile, Aim aim, Block target) {
        SortedMap<String, String> properties = new TreeMap<>(ContentBlockStates.placedState(profile));
        switch (profile.shape()) {
            case FULL -> {
                switch (profile.orientation()) {
                    case FIXED -> { }
                    // A log: its axis is the clicked face's.
                    case AXIS -> properties.put("axis", axis(aim.face()));
                    // Glazed terracotta, a furnace: its front faces the player.
                    case HORIZONTAL -> properties.put("facing", name(horizontal(aim.yaw()).getOppositeFace()));
                    // An observer: its face looks where the player looks, up or down included.
                    case FACING -> properties.put("facing", name(nearestLooking(aim.yaw(), aim.pitch())));
                }
            }
            case STAIR -> {
                // Its back faces the player; its half is the top when placed under something or high on a side.
                properties.put("facing", name(horizontal(aim.yaw())));
                properties.put("half", upperHalf(aim) ? "top" : "bottom");
                properties.put("shape", "straight");
            }
            case TRAPDOOR -> {
                // On a side: it hangs from that side, in the half the click was in. On a top or bottom: it opens away from
                // the player, on the half it was placed against.
                if (HORIZONTAL_FACES.contains(aim.face())) {
                    properties.put("facing", name(aim.face()));
                    properties.put("half", aim.hitY() > 0.5 ? "top" : "bottom");
                } else {
                    properties.put("facing", name(horizontal(aim.yaw()).getOppositeFace()));
                    properties.put("half", aim.face() == BlockFace.UP ? "bottom" : "top");
                }
            }
            case GRATE, BULB -> { }
            case STRING, CHORUS -> { return List.of(ContentBlockSupportShapes.placementData(profile, target)); }
            case SLAB, DOOR -> { return ContentBlockDoorSlabShapes.placed(profile, aim, target); }
        }
        return List.of(connected(data(format(profile.backing(), properties)), target));
    }

    /** Whether a click places a half-height block high: under a ceiling, or on a side above its middle; never on a floor. */
    static boolean upperHalf(Aim aim) {
        return aim.face() == BlockFace.DOWN || aim.face() != BlockFace.UP && aim.hitY() > 0.5;
    }

    static BlockData connected(BlockData data, Block at) {
        if (!(data instanceof Stairs stairs)) return data;
        Stairs connected = (Stairs) stairs.clone();
        connected.setShape(stairShape(connected, at));
        return connected;
    }

    /** Vanilla's stair connection: a perpendicular stair of the same half in front makes an outer corner, behind an inner one. */
    private static Stairs.Shape stairShape(Stairs stair, Block at) {
        BlockFace facing = stair.getFacing();
        if (neighbour(at, facing) instanceof Stairs front && front.getHalf() == stair.getHalf()) {
            BlockFace turned = front.getFacing();
            if (horizontalAxis(turned) != horizontalAxis(facing) && canTakeShape(stair, at, turned.getOppositeFace()))
                return turned == counterClockwise(facing) ? Stairs.Shape.OUTER_LEFT : Stairs.Shape.OUTER_RIGHT;
        }
        if (neighbour(at, facing.getOppositeFace()) instanceof Stairs back && back.getHalf() == stair.getHalf()) {
            BlockFace turned = back.getFacing();
            if (horizontalAxis(turned) != horizontalAxis(facing) && canTakeShape(stair, at, turned))
                return turned == counterClockwise(facing) ? Stairs.Shape.INNER_LEFT : Stairs.Shape.INNER_RIGHT;
        }
        return Stairs.Shape.STRAIGHT;
    }

    private static boolean canTakeShape(Stairs stair, Block at, BlockFace side) {
        return !(neighbour(at, side) instanceof Stairs other) || other.getFacing() != stair.getFacing()
            || other.getHalf() != stair.getHalf();
    }

    /** The neighbour's data, or null when its chunk is not loaded: a placement never loads a chunk. */
    static BlockData neighbour(Block at, BlockFace face) {
        World world = at.getWorld();
        int x = at.getX() + face.getModX();
        int z = at.getZ() + face.getModZ();
        if (!world.isChunkLoaded(x >> 4, z >> 4)) return null;
        return world.getBlockAt(x, at.getY() + face.getModY(), z).getBlockData();
    }

    private static boolean horizontalAxis(BlockFace face) { return face == BlockFace.EAST || face == BlockFace.WEST; }

    static BlockFace counterClockwise(BlockFace face) {
        return switch (face) {
            case NORTH -> BlockFace.WEST;
            case WEST -> BlockFace.SOUTH;
            case SOUTH -> BlockFace.EAST;
            case EAST -> BlockFace.NORTH;
            default -> face;
        };
    }

    private static String axis(BlockFace face) {
        return switch (face) {
            case UP, DOWN -> "y";
            case NORTH, SOUTH -> "z";
            default -> "x";
        };
    }

    /** The direction a player faces horizontally, as Minecraft reads it from yaw: 0 is south, 90 west. */
    static BlockFace horizontal(float yaw) {
        return switch (Math.floorMod((int) Math.floor(yaw / 90.0 + 0.5), 4)) {
            case 0 -> BlockFace.SOUTH;
            case 1 -> BlockFace.WEST;
            case 2 -> BlockFace.NORTH;
            default -> BlockFace.EAST;
        };
    }

    /** The direction nearest to where a player looks, as Minecraft orders directions: up or down wins past the steeper side. */
    static BlockFace nearestLooking(float yaw, float pitch) {
        double pitchRadians = Math.toRadians(pitch);
        double yawRadians = Math.toRadians(-yaw);
        double sinPitch = Math.sin(pitchRadians);
        double cosPitch = Math.cos(pitchRadians);
        double sinYaw = Math.sin(yawRadians);
        double cosYaw = Math.cos(yawRadians);
        BlockFace vertical = sinPitch < 0 ? BlockFace.UP : BlockFace.DOWN;
        double x = Math.abs(sinYaw);
        double y = Math.abs(sinPitch);
        double z = Math.abs(cosYaw);
        if (x > z) return y > x * cosPitch ? vertical : sinYaw > 0 ? BlockFace.EAST : BlockFace.WEST;
        return y > z * cosPitch ? vertical : cosYaw > 0 ? BlockFace.SOUTH : BlockFace.NORTH;
    }

    private static String name(BlockFace face) { return face.name().toLowerCase(Locale.ROOT); }

    record Native(String key, SortedMap<String, String> properties) {
        static Native parse(String data) {
            int open = data.indexOf('[');
            SortedMap<String, String> properties = new TreeMap<>();
            if (open < 0) return new Native(data, properties);
            if (!data.endsWith("]")) throw new IllegalArgumentException("Invalid native state: " + data);
            for (String entry : data.substring(open + 1, data.length() - 1).split(",")) {
                int equals = entry.indexOf('=');
                if (equals > 0) properties.put(entry.substring(0, equals), entry.substring(equals + 1));
            }
            return new Native(data.substring(0, open), properties);
        }
    }

    static String format(String key, Map<String, String> properties) {
        if (properties.isEmpty()) return key;
        StringJoiner joiner = new StringJoiner(",", key + "[", "]");
        new TreeMap<>(properties).forEach((property, value) -> joiner.add(property + "=" + value));
        return joiner.toString();
    }

    static BlockData data(String nativeData) {
        Native wanted = Native.parse(nativeData);
        Material material = Objects.requireNonNull(Material.matchMaterial(wanted.key()), "backing");
        BlockData defaults = material.createBlockData();
        return Native.parse(defaults.getAsString()).equals(wanted) ? defaults : Bukkit.createBlockData(nativeData);
    }

    /** What a placed cell records: its whole native state; a string, chorus, door half or slab only what nothing rewrites. */
    static String fingerprint(ContentBlockProfile profile, BlockData placed) {
        if (ContentBlockSupportShapes.dependsOnSupport(profile.shape())) return ContentBlockSupportShapes.fingerprint(profile);
        if (ContentBlockDoorSlabShapes.handles(profile.shape())) return ContentBlockDoorSlabShapes.fingerprint(profile.shape(), placed);
        return placed.getAsString();
    }

    /** What a commit writes to a reserved cell: the state oriented at the click, connected to its neighbours as they are now; a
     * string's or chorus's connections and a door's or slab's state are made again from the profile. */
    static BlockData committing(ContentBlockProfile profile, String pending, Block target) {
        if (ContentBlockSupportShapes.dependsOnSupport(profile.shape())) return ContentBlockSupportShapes.placementData(profile, target);
        if (ContentBlockDoorSlabShapes.handles(profile.shape())) return ContentBlockDoorSlabShapes.committing(profile, pending);
        return connected(data(pending), target);
    }

    /** Whether an observed cell still holds the instance placed as {@code fingerprint}: every property equal but those tolerated. */
    static boolean holds(String fingerprint, BlockData observed) {
        return holds(fingerprint, observed, Set.of());
    }

    /** {@link #holds(String, BlockData)}, also tolerating what the profile's allowed native use and physics change. */
    static boolean holds(ContentBlockProfile profile, String fingerprint, BlockData observed) {
        Set<String> also = new HashSet<>(profile.physics().tolerated());
        if (profile.nativeUse() == ContentBlockProfile.NativeUse.ALLOW) also.addAll(nativeUseChanges(profile.shape()));
        return holds(fingerprint, observed, also) && profile.physics().keeps(observed);
    }

    private static boolean holds(String fingerprint, BlockData observed, Set<String> alsoTolerated) {
        if (observed == null) return false;
        Native expected = Native.parse(fingerprint);
        if (ContentBlockSupportShapes.backs(expected.key())) return ContentBlockSupportShapes.holds(fingerprint, observed);
        if (ContentBlockDoorSlabShapes.backs(expected.key())) return ContentBlockDoorSlabShapes.holds(fingerprint, observed);
        Native actual = Native.parse(observed.getAsString());
        if (!expected.key().equals(actual.key())) return false;
        Set<String> tolerated = new HashSet<>(tolerated(expected.key()));
        tolerated.addAll(alsoTolerated);
        Set<String> names = new HashSet<>(expected.properties().keySet());
        names.addAll(actual.properties().keySet());
        for (String name : names) {
            if (!tolerated.contains(name) && !Objects.equals(expected.properties().get(name), actual.properties().get(name))) return false;
        }
        return true;
    }

    /** Whether {@code profile} still places what {@code fingerprint} was, whatever its revision: its backing and declared state. */
    static boolean places(ContentBlockProfile profile, String fingerprint) {
        return places(profile, profile.state(), fingerprint);
    }

    static boolean places(ContentBlockProfile profile, Map<String, String> declaredState, String fingerprint) {
        if (ContentBlockSupportShapes.dependsOnSupport(profile.shape())) return ContentBlockSupportShapes.fingerprint(profile).equals(fingerprint);
        if (ContentBlockDoorSlabShapes.handles(profile.shape())) return ContentBlockDoorSlabShapes.places(profile, fingerprint);
        Native placed = Native.parse(fingerprint);
        if (!placed.key().equals(profile.backing())) return false;
        for (var declared : declaredState.entrySet()) {
            if (!declared.getValue().equals(placed.properties().get(declared.getKey()))) return false;
        }
        return true;
    }

    /** Whether {@code support} supports an instance: the filters decide; a string's or chorus's must be there, a door's solid. */
    static boolean supports(ContentBlockProfile profile, Block support) {
        return profile.shape() == Shape.DOOR ? ContentBlockDoorSlabShapes.supportsDoor(profile, support)
            : ContentBlockSupportShapes.supports(profile, support);
    }

    static boolean standsOnSupport(Shape shape) {
        return ContentBlockSupportShapes.dependsOnSupport(shape) || shape == Shape.DOOR;
    }

    static BlockFace facing(BlockData data) {
        String facing = Native.parse(data.getAsString()).properties().get("facing");
        if (facing == null) return null;
        try {
            return BlockFace.valueOf(facing.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException unknown) {
            return null;
        }
    }

    private static String names(List<Orientation> orientations) {
        return String.join(" or ", orientations.stream().map(Orientation::wireName).toList());
    }
}
