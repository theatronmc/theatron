package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.world.BlockPosition;
import com.google.gson.JsonObject;
import org.bukkit.Material;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.Bisected;
import org.bukkit.block.data.BlockData;
import org.bukkit.block.data.type.Door;
import org.bukkit.block.data.type.Slab;
import org.bukkit.util.Vector;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

import static com.apeyron.theatron.module.content.ContentContractValues.bool;
import static com.apeyron.theatron.module.content.ContentContractValues.invalid;

/**
 * The shapes whose instance is more than one native block state: a {@code door} owns its lower half (the root) and the half above
 * it, always in one chunk; a {@code slab} owns one cell whose {@code type} is bottom, top or double (two units of its Item).
 * {@link ContentBlockShapes} hands their rules here. Nothing is declared: the placement sets every property. The fingerprint names
 * only what nothing native rewrites (a door's facing, half and hinge; a slab's type); a door's {@code open} and {@code powered}
 * and a slab's {@code waterlogged} are tolerated, since a villager opens a wooden door without any event. A door stands on a
 * solid support its profile allows; a slab is checked against the clicked block at placement only.
 */
final class ContentBlockDoorSlabShapes {
    /** A door's two halves; every other shape owns one cell. */
    static final int DOOR_FOOTPRINT = 2;

    private static final Set<String> DOOR_PROPERTIES = Set.of("facing", "half", "hinge", "open", "powered");
    private static final Set<String> SLAB_PROPERTIES = Set.of("type", "waterlogged");
    /** The fingerprinted properties and the values each takes; every other native property is tolerated. */
    private static final Map<String, Set<String>> DOOR_ENFORCED = Map.of(
        "facing", Set.of("north", "south", "east", "west"), "half", Set.of("lower", "upper"), "hinge", Set.of("left", "right"));
    private static final Map<String, Set<String>> SLAB_ENFORCED = Map.of("type", Set.of("bottom", "top", "double"));
    private static final List<BlockFace> SIDES = List.of(BlockFace.NORTH, BlockFace.EAST, BlockFace.SOUTH, BlockFace.WEST);

    private ContentBlockDoorSlabShapes() {}

    static boolean handles(ContentBlockProfile.Shape shape) {
        return shape == ContentBlockProfile.Shape.DOOR || shape == ContentBlockProfile.Shape.SLAB;
    }

    static int footprint(ContentBlockProfile.Shape shape) {
        return shape == ContentBlockProfile.Shape.DOOR ? DOOR_FOOTPRINT : 1;
    }

    /** Whether a native block is a door ({@code _door}; a trapdoor's key ends in {@code _trapdoor}). */
    static boolean doorBacking(Material material) {
        return material.name().endsWith("_DOOR");
    }

    static boolean backs(String key) {
        return key.endsWith("_door") || key.endsWith("_slab");
    }

    static Set<String> placedProperties(ContentBlockProfile.Shape shape) {
        return shape == ContentBlockProfile.Shape.DOOR ? DOOR_PROPERTIES : SLAB_PROPERTIES;
    }

    /** Why {@code material} cannot back {@code shape} on this target, or null: a door by a door, a slab by a slab. */
    static String backingProblem(ContentBlockProfile.Shape shape, Material material) {
        boolean door = shape == ContentBlockProfile.Shape.DOOR;
        if (!material.getKey().toString().endsWith(door ? "_door" : "_slab"))
            return "a " + shape.wireName() + " block is backed by a " + shape.wireName() + " only";
        if (!ContentBlockProfileContract.properties(material).equals(placedProperties(shape)))
            return "it does not have the native states a " + shape.wireName() + " block needs on this exact target";
        return null;
    }

    /** A slab's {@code mergeable} and a door's faces (never from a ceiling); a door's hand use is the profile's {@code nativeUse}. */
    static void validateShape(RuntimeResourceView resource, JsonObject config, String path, ContentBlockProfile.Shape shape)
        throws InvalidRuntimeResourceException {
        option(resource, config, path, shape, "mergeable", ContentBlockProfile.Shape.SLAB);
        if (shape == ContentBlockProfile.Shape.DOOR && config.getAsJsonObject("faces").get("ceiling").getAsBoolean())
            throw invalid(resource, path + ".faces", "a door stands on its support: never placed from a ceiling");
    }

    private static void option(RuntimeResourceView resource, JsonObject config, String path, ContentBlockProfile.Shape shape,
                               String option, ContentBlockProfile.Shape owner) throws InvalidRuntimeResourceException {
        if (shape == owner) bool(resource, config, option, path + "." + option);
        else if (config.has(option))
            throw invalid(resource, path + "." + option, "only a " + owner.wireName() + " block states " + option);
    }

    static void requireRecord(ContentBlockProfile.Shape shape, String backing, Map<String, String> state,
                              Set<ContentBlockProfile.Face> faces, boolean mergeable) {
        if (footprint(shape) > ContentBlockProfile.MAX_FOOTPRINT)
            throw new IllegalArgumentException("A block instance owns at most " + ContentBlockProfile.MAX_FOOTPRINT + " cells");
        if (mergeable && shape != ContentBlockProfile.Shape.SLAB) throw new IllegalArgumentException("Only a slab block is mergeable");
        if (!handles(shape)) return;
        if (!backing.endsWith(shape == ContentBlockProfile.Shape.DOOR ? "_door" : "_slab"))
            throw new IllegalArgumentException("A " + shape.wireName() + " block is backed by a " + shape.wireName());
        if (!state.isEmpty()) throw new IllegalArgumentException("A " + shape.wireName() + " block declares no native state");
        if (shape == ContentBlockProfile.Shape.DOOR && faces.contains(ContentBlockProfile.Face.CEILING))
            throw new IllegalArgumentException("A door block is never placed from a ceiling");
    }

    static String fingerprint(ContentBlockProfile.Shape shape, BlockData placed) {
        String data = placed.getAsString();
        Map<String, String> kept = new TreeMap<>(ContentBlockSupportShapes.properties(data));
        kept.keySet().retainAll((shape == ContentBlockProfile.Shape.DOOR ? DOOR_ENFORCED : SLAB_ENFORCED).keySet());
        return ContentBlockSupportShapes.render(ContentBlockSupportShapes.blockKey(data), kept);
    }

    static boolean places(ContentBlockProfile profile, String fingerprint) {
        Map<String, Set<String>> enforced = profile.shape() == ContentBlockProfile.Shape.DOOR ? DOOR_ENFORCED : SLAB_ENFORCED;
        if (!ContentBlockSupportShapes.blockKey(fingerprint).equals(profile.backing())) return false;
        Map<String, String> named = ContentBlockSupportShapes.properties(fingerprint);
        if (!named.keySet().equals(enforced.keySet())) return false;
        for (var property : named.entrySet()) if (!enforced.get(property.getKey()).contains(property.getValue())) return false;
        return true;
    }

    /** Whether {@code observed} is the recorded cell: the same block, every enforced property equal, the tolerated ones anything. */
    static boolean holds(String fingerprint, BlockData observed) {
        return ContentBlockSupportShapes.holds(fingerprint, observed);
    }

    /** The instance's cells, root first: a door's lower and upper half, read from the record's root and form; otherwise its own. */
    static List<BlockPosition> cells(ContentBlockInstance record) {
        return cells(record.position(), record.root(), record.fingerprint());
    }

    static List<BlockPosition> cells(BlockPosition position, BlockPosition root, String fingerprint) {
        if (!ContentBlockSupportShapes.blockKey(fingerprint).endsWith("_door")
            || !ContentBlockSupportShapes.properties(fingerprint).containsKey("half")) return List.of(position);
        List<BlockPosition> cells = new ArrayList<>(DOOR_FOOTPRINT);
        for (int index = 0; index < DOOR_FOOTPRINT; index++)
            cells.add(new BlockPosition(root.worldId(), root.x(), root.y() + index, root.z()));
        return List.copyOf(cells);
    }

    /** Units of its Item a cell was made from: two for a double slab, one for every other cell. */
    static int units(ContentBlockInstance record) {
        String fingerprint = record.fingerprint();
        return ContentBlockSupportShapes.blockKey(fingerprint).endsWith("_slab")
            && "double".equals(ContentBlockSupportShapes.properties(fingerprint).get("type")) ? 2 : 1;
    }

    /** What a placement writes to each cell from {@code lower} upward: a door's halves facing the player, hinged by vanilla's
     * rule; a single slab in the half the click chose. Throws when the backing's data is not the shape's (never on Paper). */
    static List<BlockData> placed(ContentBlockProfile profile, ContentBlockShapes.Aim aim, Block lower) {
        if (profile.shape() == ContentBlockProfile.Shape.SLAB)
            return List.of(slab(profile, ContentBlockShapes.upperHalf(aim) ? Slab.Type.TOP : Slab.Type.BOTTOM));
        BlockFace facing = ContentBlockShapes.horizontal(aim.yaw());
        Door.Hinge hinge = hinge(lower, facing, aim.clicked(), aim.hit());
        return List.of(door(profile, facing, hinge, Bisected.Half.BOTTOM), door(profile, facing, hinge, Bisected.Half.TOP));
    }

    static BlockData merged(ContentBlockProfile profile) {
        return slab(profile, Slab.Type.DOUBLE);
    }

    /** What a commit writes: the enforced properties chosen at the click, closed, unpowered and dry; nothing is read again. */
    static BlockData committing(ContentBlockProfile profile, String pending) {
        Map<String, String> named = ContentBlockSupportShapes.properties(pending);
        if (profile.shape() == ContentBlockProfile.Shape.SLAB)
            return slab(profile, Slab.Type.valueOf(Objects.requireNonNull(named.get("type"), "type").toUpperCase(Locale.ROOT)));
        return door(profile, BlockFace.valueOf(Objects.requireNonNull(named.get("facing"), "facing").toUpperCase(Locale.ROOT)),
            Door.Hinge.valueOf(Objects.requireNonNull(named.get("hinge"), "hinge").toUpperCase(Locale.ROOT)),
            "upper".equals(named.get("half")) ? Bisected.Half.TOP : Bisected.Half.BOTTOM);
    }

    /** Vanilla's hinge: away from a neighbouring door's lower half, else the side with fewer occluding blocks, else the side the
     * click fell on. A neighbour in an unloaded chunk counts as neither: a placement never loads a chunk. */
    static Door.Hinge hinge(Block lower, BlockFace facing, Block clicked, Vector hit) {
        BlockFace left = ContentBlockShapes.counterClockwise(facing);
        BlockFace right = left.getOppositeFace();
        Block upper = lower.getRelative(BlockFace.UP);
        int side = (full(ContentBlockShapes.neighbour(lower, left)) ? -1 : 0) + (full(ContentBlockShapes.neighbour(upper, left)) ? -1 : 0)
            + (full(ContentBlockShapes.neighbour(lower, right)) ? 1 : 0) + (full(ContentBlockShapes.neighbour(upper, right)) ? 1 : 0);
        boolean leftDoor = lowerDoor(ContentBlockShapes.neighbour(lower, left));
        boolean rightDoor = lowerDoor(ContentBlockShapes.neighbour(lower, right));
        if (leftDoor && !rightDoor || side > 0) return Door.Hinge.RIGHT;
        if (rightDoor && !leftDoor || side < 0) return Door.Hinge.LEFT;
        double x = clicked.getX() + (hit == null ? 0.5 : hit.getX()) - lower.getX();
        double z = clicked.getZ() + (hit == null ? 0.5 : hit.getZ()) - lower.getZ();
        int stepX = facing.getModX();
        int stepZ = facing.getModZ();
        return (stepX >= 0 || !(z < 0.5)) && (stepX <= 0 || !(z > 0.5)) && (stepZ >= 0 || !(x > 0.5)) && (stepZ <= 0 || !(x < 0.5))
            ? Door.Hinge.LEFT : Door.Hinge.RIGHT;
    }

    /** Whether a click joins a single slab, as vanilla's: a bottom one from above or high on a side, a top one from below. */
    static boolean joinsClicked(ContentBlockInstance slab, BlockFace face, Vector hit) {
        String type = ContentBlockSupportShapes.properties(slab.fingerprint()).get("type");
        boolean upper = hit != null && hit.getY() > 0.5;
        boolean side = SIDES.contains(face);
        if ("bottom".equals(type)) return face == BlockFace.UP || upper && side;
        return "top".equals(type) && (face == BlockFace.DOWN || !upper && side);
    }

    /** What a door stands on: the cell under its lower half, there (not air, not a block a piston moves), solid, and allowed. */
    static boolean supportsDoor(ContentBlockProfile profile, Block support) {
        Material type = support.getType();
        return !type.isAir() && type != Material.MOVING_PISTON && type.isSolid() && profile.allowsSupport(type.getKey().toString());
    }

    private static BlockData door(ContentBlockProfile profile, BlockFace facing, Door.Hinge hinge, Bisected.Half half) {
        if (!(defaults(profile) instanceof Door door))
            throw new IllegalStateException(profile.backing() + " has no door data on this server");
        door.setFacing(facing);
        door.setHinge(hinge);
        door.setHalf(half);
        // Closed and unpowered: the door keeps what it is placed as.
        door.setOpen(false);
        door.setPowered(false);
        return door;
    }

    private static BlockData slab(ContentBlockProfile profile, Slab.Type type) {
        if (!(defaults(profile) instanceof Slab slab))
            throw new IllegalStateException(profile.backing() + " has no slab data on this server");
        slab.setType(type);
        // The cell is air (or a double slab, which is never waterlogged).
        slab.setWaterlogged(false);
        return slab;
    }

    private static BlockData defaults(ContentBlockProfile profile) {
        return Objects.requireNonNull(Material.matchMaterial(profile.backing()), "backing").createBlockData();
    }

    private static boolean full(BlockData data) {
        return data != null && data.getMaterial().isOccluding();
    }

    private static boolean lowerDoor(BlockData data) {
        return data instanceof Door door && door.getHalf() == Bisected.Half.BOTTOM;
    }
}
