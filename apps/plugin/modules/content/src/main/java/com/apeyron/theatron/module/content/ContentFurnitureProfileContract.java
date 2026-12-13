package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static com.apeyron.theatron.module.content.ContentContractValues.*;

/**
 * The plugin half of the {@code theatron:furniture} version 2 contract. Projection publishes every field and the shared TS
 * validator has checked its shape; this checks it again with the same bounds, and support blocks against the exact target
 * (support tags resolve when the plan is prepared, where an empty one is refused).
 */
final class ContentFurnitureProfileContract {
    private static final Set<String> FIELDS = Set.of("faces", "supportFilters", "rotation", "footprint", "blocking", "hitboxes",
        "seats", "beds", "access", "storage", "states", "initialState", "transitions");
    private static final Set<String> ACCESS_FIELDS = Set.of("permission", "region");
    private static final Set<String> STORAGE_FIELDS = Set.of("rows");
    private static final List<String> STATE_GATES = List.of("interaction", "seats", "storage");
    private static final Set<String> STATE_FIELDS = Set.of("key", "interaction", "seats", "storage");
    private static final Set<String> TRANSITION_FIELDS = Set.of("from", "to", "permission");
    /** The longest key {@code FurnitureEventsContract.STATE_KEY} allows. */
    private static final int MAX_STATE_KEY_LENGTH = 129;
    private static final Set<String> CELL_FIELDS = Set.of("x", "y", "z");
    private static final Set<String> HITBOX_FIELDS = Set.of("x", "y", "z", "width", "height");
    private static final Set<String> SEAT_FIELDS = Set.of("x", "y", "z", "facing");
    private static final Set<String> BED_FIELDS = Set.of("x", "y", "z", "facing", "skipNight", "resetPhantoms");
    private static final List<String> FACES = List.of("floor", "wall", "ceiling");
    private static final Set<String> ROTATIONS = Arrays.stream(ContentFurnitureProfile.Rotation.values())
        .map(ContentFurnitureProfile.Rotation::wireName).collect(Collectors.toUnmodifiableSet());
    /** The same sets as the shared TS validator's {@code FURNITURE_STATEFUL_*}. */
    private static final List<String> STATEFUL_CAPABILITIES = List.of("theatron:charges", "theatron:repair-action");
    private static final List<String> STATEFUL_COMPONENTS = List.of("minecraft:max_damage", "minecraft:damage");

    private ContentFurnitureProfileContract() {}

    static void validate(RuntimeResourceView resource, JsonObject config, String path) throws InvalidRuntimeResourceException {
        rejectUnknown(resource, config, path, FIELDS);
        JsonObject faces = object(resource, config, "faces", path + ".faces");
        rejectUnknown(resource, faces, path + ".faces", Set.copyOf(FACES));
        boolean anyFace = false;
        for (String face : FACES) anyFace |= bool(resource, faces, face, path + ".faces." + face);
        if (!anyFace) throw invalid(resource, path + ".faces", "at least one face must allow placement");
        ContentBlockProfileContract.validateSupportFilters(resource, config, path);
        String rotation = string(resource, config, "rotation", path + ".rotation", 16);
        oneOf(resource, rotation, path + ".rotation", ROTATIONS);

        // The anchor is the cell beside the clicked face; every other cell is an offset from it.
        List<ContentFurnitureProfile.Cell> footprint = cells(resource, config, "footprint", path);
        if (footprint.isEmpty()) throw invalid(resource, path + ".footprint", "a footprint holds at least its anchor cell");
        if (!footprint.contains(ContentFurnitureProfile.Cell.ANCHOR))
            throw invalid(resource, path + ".footprint", "a footprint holds its anchor cell {x: 0, y: 0, z: 0}");
        // The 4x4x4 bound is on the span along each axis, whatever the cells' offsets.
        for (String axis : CELL_FIELDS) {
            int min = Integer.MAX_VALUE;
            int max = Integer.MIN_VALUE;
            for (var cell : footprint) {
                int value = axis.equals("x") ? cell.x() : axis.equals("y") ? cell.y() : cell.z();
                min = Math.min(min, value);
                max = Math.max(max, value);
            }
            if (max - min + 1 > ContentFurnitureProfile.MAX_EXTENT)
                throw invalid(resource, path + ".footprint", "a footprint spans at most " + ContentFurnitureProfile.MAX_EXTENT
                    + " cells along " + axis);
        }
        Set<ContentFurnitureProfile.Cell> occupied = new HashSet<>(footprint);
        // A blocking cell becomes an owned native cell: only a cell the instance occupies can be one.
        List<ContentFurnitureProfile.Cell> blocking = cells(resource, config, "blocking", path);
        for (int index = 0; index < blocking.size(); index++) {
            if (!occupied.contains(blocking.get(index)))
                throw invalid(resource, path + ".blocking[" + index + "]", "a blocking cell is one of the footprint's cells");
        }

        // Hitboxes are native Interaction entities: axis-aligned, bounded, and inside the cells the instance occupies.
        JsonArray boxes = array(resource, config, "hitboxes", path + ".hitboxes");
        if (boxes.isEmpty()) throw invalid(resource, path + ".hitboxes", "furniture has at least one hitbox");
        if (boxes.size() > ContentFurnitureProfile.MAX_HITBOXES)
            throw invalid(resource, path + ".hitboxes", "furniture owns at most " + ContentFurnitureProfile.MAX_HELPERS
                + " helper entities: its display and " + ContentFurnitureProfile.MAX_HITBOXES + " hitboxes");
        List<ContentFurnitureProfile.Hitbox> hitboxes = new ArrayList<>();
        for (int index = 0; index < boxes.size(); index++) {
            String at = path + ".hitboxes[" + index + "]";
            JsonObject box = object(resource, boxes.get(index), at);
            rejectUnknown(resource, box, at, HITBOX_FIELDS);
            double x = decimal(resource, box, "x", at + ".x", -ContentFurnitureProfile.MAX_HITBOX_OFFSET, ContentFurnitureProfile.MAX_HITBOX_OFFSET);
            double y = decimal(resource, box, "y", at + ".y", -ContentFurnitureProfile.MAX_HITBOX_OFFSET, ContentFurnitureProfile.MAX_HITBOX_OFFSET);
            double z = decimal(resource, box, "z", at + ".z", -ContentFurnitureProfile.MAX_HITBOX_OFFSET, ContentFurnitureProfile.MAX_HITBOX_OFFSET);
            double width = decimal(resource, box, "width", at + ".width", 0, ContentFurnitureProfile.MAX_HITBOX_SIZE);
            double height = decimal(resource, box, "height", at + ".height", 0, ContentFurnitureProfile.MAX_HITBOX_SIZE);
            if (width <= 0) throw invalid(resource, at + ".width", "a hitbox's width is greater than 0");
            if (height <= 0) throw invalid(resource, at + ".height", "a hitbox's height is greater than 0");
            var hitbox = new ContentFurnitureProfile.Hitbox(x, y, z, width, height);
            for (var cell : hitbox.touched()) {
                if (cell == null || !occupied.contains(cell)) throw invalid(resource, at, "every cell a hitbox touches is one of the footprint's cells");
            }
            hitboxes.add(hitbox);
        }
        List<ContentFurnitureProfile.Seat> seats = seats(resource, config, path, occupied, boxes.size());
        // A bed cannot lie at 45 degrees, wherever it is.
        if (beds(resource, config, path, occupied) > 0 && rotation.equals("diagonal"))
            throw invalid(resource, path + ".rotation", "diagonal furniture has no beds");
        // Eighth turns apply to the display only: a grid cannot turn by 45 degrees.
        if (rotation.equals("diagonal") && (footprint.stream().anyMatch(cell -> cell.x() != 0 || cell.z() != 0)
            || hitboxes.stream().anyMatch(box -> box.x() != 0 || box.z() != 0)
            || seats.stream().anyMatch(seat -> seat.x() != 0 || seat.z() != 0)))
            throw invalid(resource, path + ".rotation", "diagonal furniture keeps its footprint, blocking cells, hitboxes and seats on"
                + " the anchor's vertical axis");
        if (config.has("access")) validateAccess(resource, object(resource, config, "access", path + ".access"), path + ".access");
        // Optional: the one container an instance owns, whole rows of nine, at most 54 slots.
        if (config.has("storage")) {
            JsonObject storage = object(resource, config, "storage", path + ".storage");
            rejectUnknown(resource, storage, path + ".storage", STORAGE_FIELDS);
            integer(resource, storage, "rows", path + ".storage.rows", 1, ContentFurnitureProfile.MAX_STORAGE_ROWS);
        }
        validateStates(resource, config, path);
    }

    /**
     * Optional: at most 16 named states, each stating what it switches on, exactly one of them initial, and click transitions
     * between them, at most one leaving each state. The initial state and the transitions exist only beside states.
     */
    private static void validateStates(RuntimeResourceView resource, JsonObject config, String path) throws InvalidRuntimeResourceException {
        Set<String> keys = null;
        if (config.has("states")) {
            JsonArray entries = array(resource, config, "states", path + ".states");
            if (entries.isEmpty()) throw invalid(resource, path + ".states", "furniture with states declares at least one");
            if (entries.size() > ContentFurnitureProfile.MAX_STATES)
                throw invalid(resource, path + ".states", "furniture has at most " + ContentFurnitureProfile.MAX_STATES + " states");
            keys = new HashSet<>();
            for (int index = 0; index < entries.size(); index++) {
                String at = path + ".states[" + index + "]";
                JsonObject state = object(resource, entries.get(index), at);
                rejectUnknown(resource, state, at, STATE_FIELDS);
                String key = stateKey(resource, state, "key", at + ".key");
                if (!keys.add(key)) throw invalid(resource, at + ".key", "state " + key + " is declared twice");
                for (String gate : STATE_GATES) bool(resource, state, gate, at + "." + gate);
            }
        }
        if (config.has("initialState")) {
            if (keys == null) throw invalid(resource, path + ".initialState", "only furniture with states names an initial state");
            if (!keys.contains(stateKey(resource, config, "initialState", path + ".initialState")))
                throw invalid(resource, path + ".initialState", "the initial state is one of the furniture's states");
        } else if (keys != null) {
            throw invalid(resource, path + ".initialState", "furniture with states names its initial state");
        }
        if (!config.has("transitions")) return;
        if (keys == null) throw invalid(resource, path + ".transitions", "only furniture with states has transitions");
        JsonArray entries = array(resource, config, "transitions", path + ".transitions");
        if (entries.size() > ContentFurnitureProfile.MAX_TRANSITIONS)
            throw invalid(resource, path + ".transitions", "furniture has at most " + ContentFurnitureProfile.MAX_TRANSITIONS + " transitions");
        Set<String> sources = new HashSet<>();
        for (int index = 0; index < entries.size(); index++) {
            String at = path + ".transitions[" + index + "]";
            JsonObject transition = object(resource, entries.get(index), at);
            rejectUnknown(resource, transition, at, TRANSITION_FIELDS);
            String from = stateKey(resource, transition, "from", at + ".from");
            String to = stateKey(resource, transition, "to", at + ".to");
            if (!keys.contains(from)) throw invalid(resource, at + ".from", "the transition's from is one of the furniture's states");
            if (!keys.contains(to)) throw invalid(resource, at + ".to", "the transition's to is one of the furniture's states");
            if (from.equals(to)) throw invalid(resource, at, "a transition changes the state");
            // One click, one transition: two leaving the same state would make the click choose.
            if (!sources.add(from)) throw invalid(resource, at, "state " + from + " already has a click transition");
            if (transition.has("permission") && !ContentFurnitureProfile.PERMISSION.matcher(string(resource, transition, "permission",
                at + ".permission", ContentFurnitureProfile.MAX_ACCESS_LENGTH)).matches())
                throw invalid(resource, at + ".permission", "a permission is 1-128 letters, digits, dots, underscores or hyphens");
        }
    }

    private static String stateKey(RuntimeResourceView resource, JsonObject source, String field, String path)
        throws InvalidRuntimeResourceException {
        String key = string(resource, source, field, path, MAX_STATE_KEY_LENGTH);
        if (!com.apeyron.theatron.api.content.FurnitureEventsContract.STATE_KEY.matcher(key).matches())
            throw invalid(resource, path, "a state key is a namespaced key");
        return key;
    }

    /**
     * Optional (none when absent): each seat is a point inside one of the footprint's cells with a facing in eighths of a turn, and
     * one owned entity, so the display, the hitboxes and the seats share the helper budget.
     */
    private static List<ContentFurnitureProfile.Seat> seats(RuntimeResourceView resource, JsonObject config, String path,
                                                            Set<ContentFurnitureProfile.Cell> occupied, int hitboxes)
        throws InvalidRuntimeResourceException {
        if (!config.has("seats")) return List.of();
        JsonArray entries = array(resource, config, "seats", path + ".seats");
        if (entries.size() > ContentFurnitureProfile.MAX_SEATS)
            throw invalid(resource, path + ".seats", "furniture has at most " + ContentFurnitureProfile.MAX_SEATS + " seats");
        if (1 + hitboxes + entries.size() > ContentFurnitureProfile.MAX_HELPERS)
            throw invalid(resource, path + ".seats", "furniture owns at most " + ContentFurnitureProfile.MAX_HELPERS
                + " helper entities: its display, its hitboxes and its seats");
        double bound = ContentFurnitureProfile.MAX_SEAT_OFFSET;
        List<ContentFurnitureProfile.Seat> seats = new ArrayList<>();
        for (int index = 0; index < entries.size(); index++) {
            String at = path + ".seats[" + index + "]";
            JsonObject entry = object(resource, entries.get(index), at);
            rejectUnknown(resource, entry, at, SEAT_FIELDS);
            var seat = new ContentFurnitureProfile.Seat(decimal(resource, entry, "x", at + ".x", -bound, bound),
                decimal(resource, entry, "y", at + ".y", -bound, bound), decimal(resource, entry, "z", at + ".z", -bound, bound),
                integer(resource, entry, "facing", at + ".facing", 0, ContentFurnitureProfile.SEAT_FACINGS - 1));
            var cell = seat.cell();
            if (cell == null || !occupied.contains(cell)) throw invalid(resource, at, "a seat lies inside one of the footprint's cells");
            for (var earlier : seats) {
                if (earlier.x() == seat.x() && earlier.y() == seat.y() && earlier.z() == seat.z())
                    throw invalid(resource, at, "two seats stand at this point");
            }
            seats.add(seat);
        }
        return seats;
    }

    /**
     * Optional (none when absent): at most four beds, each on its own footprint cell, its head toward a cardinal direction, with
     * both flags; how many there are. Beds own no entity, so they are outside the helper budget.
     */
    private static int beds(RuntimeResourceView resource, JsonObject config, String path, Set<ContentFurnitureProfile.Cell> occupied)
        throws InvalidRuntimeResourceException {
        if (!config.has("beds")) return 0;
        JsonArray entries = array(resource, config, "beds", path + ".beds");
        if (entries.size() > ContentFurnitureProfile.MAX_BEDS)
            throw invalid(resource, path + ".beds", "furniture has at most " + ContentFurnitureProfile.MAX_BEDS + " beds");
        int bound = ContentFurnitureProfile.MAX_OFFSET;
        Set<ContentFurnitureProfile.Cell> taken = new HashSet<>();
        for (int index = 0; index < entries.size(); index++) {
            String at = path + ".beds[" + index + "]";
            JsonObject entry = object(resource, entries.get(index), at);
            rejectUnknown(resource, entry, at, BED_FIELDS);
            var cell = new ContentFurnitureProfile.Cell(integer(resource, entry, "x", at + ".x", -bound, bound),
                integer(resource, entry, "y", at + ".y", -bound, bound), integer(resource, entry, "z", at + ".z", -bound, bound));
            if (integer(resource, entry, "facing", at + ".facing", 0, ContentFurnitureProfile.SEAT_FACINGS - 1) % 2 != 0)
                throw invalid(resource, at + ".facing", "a bed's head points along a cardinal direction: 0, 2, 4 or 6");
            bool(resource, entry, "skipNight", at + ".skipNight");
            bool(resource, entry, "resetPhantoms", at + ".resetPhantoms");
            if (!occupied.contains(cell)) throw invalid(resource, at, "a bed lies on one of the footprint's cells");
            if (!taken.add(cell)) throw invalid(resource, at, "two beds lie on this cell");
        }
        return entries.size();
    }

    /** Optional conditions on who may use an instance: an existing permission, an existing Regions region; never an owner. */
    private static void validateAccess(RuntimeResourceView resource, JsonObject access, String path) throws InvalidRuntimeResourceException {
        rejectUnknown(resource, access, path, ACCESS_FIELDS);
        if (access.isEmpty()) throw invalid(resource, path, "access names a permission, a region or both");
        if (access.has("permission")
            && !ContentFurnitureProfile.PERMISSION.matcher(string(resource, access, "permission", path + ".permission",
                ContentFurnitureProfile.MAX_ACCESS_LENGTH)).matches())
            throw invalid(resource, path + ".permission", "a permission is 1-128 letters, digits, dots, underscores or hyphens");
        if (access.has("region")
            && !ContentFurnitureProfile.REGION.matcher(string(resource, access, "region", path + ".region",
                ContentFurnitureProfile.MAX_ACCESS_LENGTH)).matches())
            throw invalid(resource, path + ".region", "region key is not valid");
    }

    /**
     * A furniture profile never shares its Item with per-stack state: removal gives back a fresh unit, so placing and removing
     * would refill charges, repair durability or mint a new instance identity. Version 1 display furniture is left as it was.
     */
    static void rejectStatefulCoexistence(RuntimeResourceView resource, JsonArray capabilities, JsonObject dataComponents,
                                          boolean instanceState) throws InvalidRuntimeResourceException {
        boolean profile = false;
        List<String> found = new ArrayList<>();
        for (var raw : capabilities) {
            JsonObject capability = raw.getAsJsonObject();
            String id = capability.get("id").getAsString();
            if (ContentFurnitureProfile.ID.equals(id) && capability.get("version").getAsInt() == ContentFurnitureProfile.VERSION) profile = true;
            if (STATEFUL_CAPABILITIES.contains(id)) found.add(id);
        }
        if (!profile) return;
        for (String component : STATEFUL_COMPONENTS) if (dataComponents.has(component)) found.add(component);
        if (instanceState) found.add("theatron:item_instance");
        if (!found.isEmpty()) throw invalid(resource, "body.capabilities", "furniture profile cannot be combined with per-stack state ("
            + String.join(", ", found) + "): its removal gives back a fresh unit");
    }

    /** A list of distinct integer cells, each within the offset bound of the anchor. */
    private static List<ContentFurnitureProfile.Cell> cells(RuntimeResourceView resource, JsonObject config, String field, String path)
        throws InvalidRuntimeResourceException {
        JsonArray entries = array(resource, config, field, path + "." + field);
        if (entries.size() > ContentFurnitureProfile.MAX_CELLS)
            throw invalid(resource, path + "." + field, "at most " + ContentFurnitureProfile.MAX_CELLS + " cells");
        List<ContentFurnitureProfile.Cell> cells = new ArrayList<>();
        for (int index = 0; index < entries.size(); index++) {
            String at = path + "." + field + "[" + index + "]";
            JsonObject cell = object(resource, entries.get(index), at);
            rejectUnknown(resource, cell, at, CELL_FIELDS);
            int bound = ContentFurnitureProfile.MAX_OFFSET;
            var parsed = new ContentFurnitureProfile.Cell(integer(resource, cell, "x", at + ".x", -bound, bound),
                integer(resource, cell, "y", at + ".y", -bound, bound), integer(resource, cell, "z", at + ".z", -bound, bound));
            if (cells.contains(parsed)) throw invalid(resource, at, "duplicate cell");
            cells.add(parsed);
        }
        return cells;
    }
}
