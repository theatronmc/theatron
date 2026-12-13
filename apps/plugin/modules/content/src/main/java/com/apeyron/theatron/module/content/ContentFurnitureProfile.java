package com.apeyron.theatron.module.content;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.block.BlockFace;

import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * {@code theatron:furniture} at config version 2: a Custom Item placed as a server-owned furniture instance. The faces and
 * supports it is placed against, how it turns toward the player, the cells it occupies around its anchor (the cell beside the
 * clicked face), which of them physically block as owned native cells, its axis-aligned hitboxes, its seats and its beds. The Item's own
 * presentation is what it displays; no model is read. {@code revision} is the SHA-256 of the capability's canonical JSON, as for
 * a block profile. Version 1 (empty display furniture) is retired: the runtime contract refuses it.
 */
record ContentFurnitureProfile(
    String id,
    Set<ContentBlockProfile.Face> faces,
    List<ContentBlockProfile.SupportFilter> supportFilters,
    Rotation rotation,
    List<Cell> footprint,
    List<Cell> blocking,
    List<Hitbox> hitboxes,
    String revision,
    Access access,
    List<Seat> seats,
    Optional<Storage> storage,
    Optional<States> states,
    List<Bed> beds
) implements ContentPlan.CapabilityDefinition {
    static final String ID = "theatron:furniture";
    /** Empty display furniture: no longer published, refused with the retired-capability message. */
    static final int RETIRED_VERSION = 1;
    static final int VERSION = 2;
    static final int MAX_EXTENT = 4;
    static final int MAX_OFFSET = 3;
    static final int MAX_CELLS = MAX_EXTENT * MAX_EXTENT * MAX_EXTENT;
    /** Owned entities: the display, every hitbox and every seat. */
    static final int MAX_HELPERS = 8;
    static final int MAX_HITBOXES = MAX_HELPERS - 1;
    static final double MAX_HITBOX_SIZE = 4;
    static final double MAX_HITBOX_OFFSET = 4;
    static final int MAX_SEATS = 8;
    static final double MAX_SEAT_OFFSET = 4;
    /** A seat faces one of eight directions, in eighths of a turn from the furniture's own facing. */
    static final int SEAT_FACINGS = 8;
    /** Beds spawn no entity: they are outside the helper budget. */
    static final int MAX_BEDS = 4;
    /** One container per instance: whole rows of nine, at most six (54 slots, a double chest). */
    static final int STORAGE_ROW_SLOTS = 9;
    static final int MAX_STORAGE_ROWS = 6;
    static final int MAX_STATES = 16;
    static final int MAX_TRANSITIONS = 32;

    static final int MAX_ACCESS_LENGTH = 128;
    static final java.util.regex.Pattern PERMISSION = java.util.regex.Pattern.compile("[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}");
    /** The spelling of a Regions key, as a bedrock tool's allowed regions. */
    static final java.util.regex.Pattern REGION = java.util.regex.Pattern.compile("[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}");

    /**
     * Who may use an instance, from conditions that already exist: a permission the player holds and a Regions region the player
     * stands in. Both are asked of the real player at each admission; neither creates an owner or a claim. None means anyone
     * protection lets through.
     */
    record Access(Optional<String> permission, Optional<String> region) {
        static final Access NONE = new Access(Optional.empty(), Optional.empty());

        Access {
            Objects.requireNonNull(permission, "permission");
            Objects.requireNonNull(region, "region");
            if (permission.isPresent() && !PERMISSION.matcher(permission.get()).matches())
                throw new IllegalArgumentException("Invalid furniture access permission");
            if (region.isPresent() && !REGION.matcher(region.get()).matches())
                throw new IllegalArgumentException("Invalid furniture access region");
        }
    }

    /** A profile without access conditions or seats. */
    ContentFurnitureProfile(String id, Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> supportFilters,
                            Rotation rotation, List<Cell> footprint, List<Cell> blocking, List<Hitbox> hitboxes, String revision) {
        this(id, faces, supportFilters, rotation, footprint, blocking, hitboxes, revision, Access.NONE);
    }

    /** A profile without seats. */
    ContentFurnitureProfile(String id, Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> supportFilters,
                            Rotation rotation, List<Cell> footprint, List<Cell> blocking, List<Hitbox> hitboxes, String revision,
                            Access access) {
        this(id, faces, supportFilters, rotation, footprint, blocking, hitboxes, revision, access, List.of());
    }

    /** A profile without storage. */
    ContentFurnitureProfile(String id, Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> supportFilters,
                            Rotation rotation, List<Cell> footprint, List<Cell> blocking, List<Hitbox> hitboxes, String revision,
                            Access access, List<Seat> seats) {
        this(id, faces, supportFilters, rotation, footprint, blocking, hitboxes, revision, access, seats, Optional.empty());
    }

    /** A profile without states. */
    ContentFurnitureProfile(String id, Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> supportFilters,
                            Rotation rotation, List<Cell> footprint, List<Cell> blocking, List<Hitbox> hitboxes, String revision,
                            Access access, List<Seat> seats, Optional<Storage> storage) {
        this(id, faces, supportFilters, rotation, footprint, blocking, hitboxes, revision, access, seats, storage, Optional.empty());
    }

    /** A profile without beds. */
    ContentFurnitureProfile(String id, Set<ContentBlockProfile.Face> faces, List<ContentBlockProfile.SupportFilter> supportFilters,
                            Rotation rotation, List<Cell> footprint, List<Cell> blocking, List<Hitbox> hitboxes, String revision,
                            Access access, List<Seat> seats, Optional<Storage> storage, Optional<States> states) {
        this(id, faces, supportFilters, rotation, footprint, blocking, hitboxes, revision, access, seats, storage, states, List.of());
    }

    /**
     * One named state and what it switches on while an instance is in it: Extensions' interaction (its {@code INTERACTED}
     * occurrence and {@code theatron:furniture-interactions}), its seats and its storage. Data only: a state runs no code.
     */
    record State(String key, boolean interaction, boolean seats, boolean storage) {
        State { requireStateKey(key); }

        /** A state its profile no longer declares: everything off and no way out, until a profile declares it again. */
        static State undeclared(String key) { return new State(key, false, false, false); }
    }

    /** A click moving an instance from one state to another, for a player holding {@code permission} when one is named. */
    record Transition(String from, String to, Optional<String> permission) {
        Transition {
            requireStateKey(from);
            requireStateKey(to);
            if (from.equals(to)) throw new IllegalArgumentException("A transition changes the state");
            Objects.requireNonNull(permission, "permission");
            if (permission.isPresent() && !PERMISSION.matcher(permission.get()).matches())
                throw new IllegalArgumentException("Invalid transition permission");
        }
    }

    /** At most 16 states with distinct keys, one of them initial, and at most one click transition leaving each state. */
    record States(List<State> states, String initial, List<Transition> transitions) {
        States {
            states = List.copyOf(states);
            transitions = List.copyOf(transitions);
            if (states.isEmpty() || states.size() > MAX_STATES) throw new IllegalArgumentException("Furniture has 1 to 16 states");
            Set<String> keys = new HashSet<>();
            for (State state : states) if (!keys.add(state.key())) throw new IllegalArgumentException("A state key is declared once");
            if (initial == null || !keys.contains(initial)) throw new IllegalArgumentException("The initial state is a declared state");
            if (transitions.size() > MAX_TRANSITIONS) throw new IllegalArgumentException("Furniture has at most 32 transitions");
            Set<String> sources = new HashSet<>();
            for (Transition transition : transitions) {
                if (!keys.contains(transition.from()) || !keys.contains(transition.to()))
                    throw new IllegalArgumentException("A transition names the furniture's own states");
                if (!sources.add(transition.from())) throw new IllegalArgumentException("At most one click transition leaves a state");
            }
        }

        Optional<State> state(String key) { return states.stream().filter(state -> state.key().equals(key)).findFirst(); }

        Optional<Transition> leaving(String key) {
            return transitions.stream().filter(transition -> transition.from().equals(key)).findFirst();
        }
    }

    private static void requireStateKey(String key) {
        if (key == null || !com.apeyron.theatron.api.content.FurnitureEventsContract.STATE_KEY.matcher(key).matches())
            throw new IllegalArgumentException("Invalid furniture state key");
    }

    /**
     * The one container an instance owns, in whole rows of nine. Its contents belong to the instance and live in Content's
     * container store; the rows are read from the active profile each time it opens and never cut off what it already holds.
     */
    record Storage(int rows) {
        Storage {
            if (rows < 1 || rows > MAX_STORAGE_ROWS) throw new IllegalArgumentException("Storage is 1 to 6 rows of nine slots");
        }

        int slots() { return rows * STORAGE_ROW_SLOTS; }
    }

    /** Eighths of a turn between orientations a rotation may snap to: never, quarter turns, eighth turns. */
    enum Rotation {
        FIXED(0), CARDINAL(2), DIAGONAL(1);

        final int step;

        Rotation(int step) { this.step = step; }

        String wireName() { return name().toLowerCase(Locale.ROOT); }
    }

    /** One cell's integer offset from the anchor; x and z turn with the orientation, y never does. */
    record Cell(int x, int y, int z) {
        static final Cell ANCHOR = new Cell(0, 0, 0);

        Cell {
            if (Math.abs(x) > MAX_OFFSET || Math.abs(y) > MAX_OFFSET || Math.abs(z) > MAX_OFFSET)
                throw new IllegalArgumentException("A furniture cell lies within " + MAX_OFFSET + " cells of its anchor");
        }

        /** The same offset turned by {@code quarters} quarter turns, as a yaw of 90° turns south (+z) to west (-x). */
        Cell turned(int quarters) {
            return switch (Math.floorMod(quarters, 4)) {
                case 1 -> new Cell(-z, y, x);
                case 2 -> new Cell(-x, y, -z);
                case 3 -> new Cell(z, y, -x);
                default -> this;
            };
        }

        /** The cell at these offsets, or null beyond the offset bound (outside every footprint). */
        static Cell at(int x, int y, int z) {
            return Math.abs(x) > MAX_OFFSET || Math.abs(y) > MAX_OFFSET || Math.abs(z) > MAX_OFFSET ? null : new Cell(x, y, z);
        }
    }

    /** An axis-aligned box: its bottom centre's offset from the anchor's bottom centre, its width (x and z) and height. */
    record Hitbox(double x, double y, double z, double width, double height) {
        Hitbox {
            for (double offset : new double[] {x, y, z}) {
                if (!(Math.abs(offset) <= MAX_HITBOX_OFFSET)) throw new IllegalArgumentException("A hitbox lies within 4 blocks of its anchor");
            }
            if (!(width > 0 && width <= MAX_HITBOX_SIZE) || !(height > 0 && height <= MAX_HITBOX_SIZE))
                throw new IllegalArgumentException("A hitbox's width and height are greater than 0 and at most 4");
        }

        Hitbox turned(int quarters) {
            return switch (Math.floorMod(quarters, 4)) {
                case 1 -> new Hitbox(-z, y, x, width, height);
                case 2 -> new Hitbox(-x, y, -z, width, height);
                case 3 -> new Hitbox(z, y, -x, width, height);
                default -> this;
            };
        }

        /** The cells whose inside the box overlaps; a box touching a neighbour's face only does not enter it. The shared TS
         * validator computes the same set. */
        List<Cell> touched() {
            List<Cell> cells = new ArrayList<>();
            for (int cx = -8; cx <= 8; cx++) {
                if (!(x - width / 2 < cx + 0.5 && x + width / 2 > cx - 0.5)) continue;
                for (int cy = -8; cy <= 8; cy++) {
                    if (!(y < cy + 1 && y + height > cy)) continue;
                    for (int cz = -8; cz <= 8; cz++) {
                        // A cell outside the offset bound is outside every footprint: reported as such rather than thrown.
                        if (z - width / 2 < cz + 0.5 && z + width / 2 > cz - 0.5) cells.add(Cell.at(cx, cy, cz));
                    }
                }
            }
            return cells;
        }
    }

    /**
     * A point a player sits at: its offset from the anchor's bottom centre (as a hitbox's) and the direction the seated player
     * faces, in eighths of a turn from the furniture's own facing. Each seat is one owned entity of the instance.
     */
    record Seat(double x, double y, double z, int facing) {
        Seat {
            // A turn negates a zero offset: one point, one value.
            x += 0.0;
            y += 0.0;
            z += 0.0;
            for (double offset : new double[] {x, y, z}) {
                if (!(Math.abs(offset) <= MAX_SEAT_OFFSET)) throw new IllegalArgumentException("A seat lies within 4 blocks of its anchor");
            }
            if (facing < 0 || facing >= SEAT_FACINGS) throw new IllegalArgumentException("A seat faces 0 to 7 eighths of a turn");
        }

        Seat turned(int quarters) {
            return switch (Math.floorMod(quarters, 4)) {
                case 1 -> new Seat(-z, y, x, facing);
                case 2 -> new Seat(-x, y, -z, facing);
                case 3 -> new Seat(z, y, -x, facing);
                default -> this;
            };
        }

        /** The cell the point lies in (a point on a face between two cells belongs to the one toward +x, +y or +z), as the shared
         * TS validator computes it; null beyond the offset bound. */
        Cell cell() {
            return Cell.at((int) Math.floor(x + 0.5), (int) Math.floor(y), (int) Math.floor(z + 0.5));
        }
    }

    /**
     * A cell a player sleeps in: one of the footprint's cells (the client snaps a sleeper to a block), the direction the sleeper's
     * head points in eighths of a turn from the furniture's own facing, cardinal only (0 is +z, as a seat's), whether its sleeper
     * counts toward skipping the night, and whether lying there resets the time since rest phantoms follow. Owns no entity.
     */
    record Bed(int x, int y, int z, int facing, boolean skipNight, boolean resetPhantoms) {
        Bed {
            if (Math.abs(x) > MAX_OFFSET || Math.abs(y) > MAX_OFFSET || Math.abs(z) > MAX_OFFSET)
                throw new IllegalArgumentException("A bed lies within " + MAX_OFFSET + " cells of its anchor");
            if (facing < 0 || facing >= SEAT_FACINGS || facing % 2 != 0)
                throw new IllegalArgumentException("A bed faces 0, 2, 4 or 6 eighths of a turn");
        }

        Bed turned(int quarters) {
            Cell turned = cell().turned(quarters);
            return new Bed(turned.x(), turned.y(), turned.z(), facing, skipNight, resetPhantoms);
        }

        Cell cell() { return new Cell(x, y, z); }
    }

    ContentFurnitureProfile {
        if (!ID.equals(id)) throw new IllegalArgumentException("Invalid furniture profile id");
        if (faces == null || faces.isEmpty()) throw new IllegalArgumentException("A furniture profile allows at least one face");
        faces = Collections.unmodifiableSet(EnumSet.copyOf(faces));
        supportFilters = List.copyOf(supportFilters);
        if (supportFilters.size() > ContentBlockProfile.MAX_SUPPORT_FILTERS || supportFilters.stream()
            .map(filter -> (filter.block().isPresent() ? "block:" : "tag:") + filter.target()).distinct().count() != supportFilters.size())
            throw new IllegalArgumentException("Invalid furniture support filters");
        Objects.requireNonNull(rotation, "rotation");
        footprint = List.copyOf(footprint);
        blocking = List.copyOf(blocking);
        hitboxes = List.copyOf(hitboxes);
        seats = List.copyOf(seats);
        beds = List.copyOf(beds);
        Set<Cell> occupied = new HashSet<>(footprint);
        if (footprint.isEmpty() || occupied.size() != footprint.size() || footprint.size() > MAX_CELLS)
            throw new IllegalArgumentException("A footprint lists between 1 and " + MAX_CELLS + " distinct cells");
        if (!occupied.contains(Cell.ANCHOR)) throw new IllegalArgumentException("A footprint holds its anchor cell");
        if (extent(footprint, Cell::x) > MAX_EXTENT || extent(footprint, Cell::y) > MAX_EXTENT || extent(footprint, Cell::z) > MAX_EXTENT)
            throw new IllegalArgumentException("A footprint fits " + MAX_EXTENT + "x" + MAX_EXTENT + "x" + MAX_EXTENT + " cells");
        if (new HashSet<>(blocking).size() != blocking.size() || !occupied.containsAll(blocking))
            throw new IllegalArgumentException("Blocking cells are distinct cells of the footprint");
        if (hitboxes.isEmpty() || hitboxes.size() > MAX_HITBOXES)
            throw new IllegalArgumentException("Furniture has between 1 and " + MAX_HITBOXES + " hitboxes (" + MAX_HELPERS + " helper entities)");
        for (Hitbox box : hitboxes) {
            for (Cell cell : box.touched()) {
                if (cell == null || !occupied.contains(cell)) throw new IllegalArgumentException("Every cell a hitbox touches is a footprint cell");
            }
        }
        if (seats.size() > MAX_SEATS) throw new IllegalArgumentException("Furniture has at most " + MAX_SEATS + " seats");
        if (1 + hitboxes.size() + seats.size() > MAX_HELPERS)
            throw new IllegalArgumentException("Furniture owns at most " + MAX_HELPERS + " helper entities: its display, hitboxes and seats");
        Set<List<Double>> points = new HashSet<>();
        for (Seat seat : seats) {
            Cell cell = seat.cell();
            if (cell == null || !occupied.contains(cell)) throw new IllegalArgumentException("A seat lies inside a footprint cell");
            if (!points.add(List.of(seat.x(), seat.y(), seat.z()))) throw new IllegalArgumentException("Two seats stand at one point");
        }
        if (beds.size() > MAX_BEDS) throw new IllegalArgumentException("Furniture has at most " + MAX_BEDS + " beds");
        Set<Cell> beddings = new HashSet<>();
        for (Bed bed : beds) {
            if (!occupied.contains(bed.cell())) throw new IllegalArgumentException("A bed lies on a footprint cell");
            if (!beddings.add(bed.cell())) throw new IllegalArgumentException("Two beds lie on one cell");
        }
        // A bed cannot lie at 45 degrees.
        if (rotation == Rotation.DIAGONAL && !beds.isEmpty()) throw new IllegalArgumentException("Diagonal furniture has no beds");
        // A grid cannot turn by an eighth: diagonal furniture keeps its geometry on the anchor's vertical axis.
        if (rotation == Rotation.DIAGONAL && (footprint.stream().anyMatch(cell -> cell.x() != 0 || cell.z() != 0)
            || hitboxes.stream().anyMatch(box -> box.x() != 0 || box.z() != 0)
            || seats.stream().anyMatch(seat -> seat.x() != 0 || seat.z() != 0)))
            throw new IllegalArgumentException("Diagonal furniture keeps its footprint, hitboxes and seats on the anchor's vertical axis");
        if (revision == null || !revision.matches("[a-f0-9]{64}")) throw new IllegalArgumentException("Invalid furniture profile revision");
        Objects.requireNonNull(access, "access");
        Objects.requireNonNull(storage, "storage");
        Objects.requireNonNull(states, "states");
    }

    /** The slots its container takes items into now; zero without storage. */
    int capacity() { return storage.map(Storage::slots).orElse(0); }

    private static int extent(List<Cell> cells, java.util.function.ToIntFunction<Cell> axis) {
        int min = Integer.MAX_VALUE;
        int max = Integer.MIN_VALUE;
        for (Cell cell : cells) {
            min = Math.min(min, axis.applyAsInt(cell));
            max = Math.max(max, axis.applyAsInt(cell));
        }
        return max - min + 1;
    }

    boolean allowsFace(BlockFace clicked) {
        ContentBlockProfile.Face face = ContentBlockProfile.face(clicked);
        return face != null && faces.contains(face);
    }

    boolean allowsSupport(String blockKey) { return ContentBlockProfile.allowsSupport(supportFilters, blockKey); }

    /**
     * The orientation, in eighths of a turn (0 faces south), a placement by a player looking along {@code yaw} takes: the
     * furniture faces the player, snapped to the rotation's steps; fixed furniture always faces south.
     */
    int orientation(float yaw) {
        if (rotation.step == 0) return 0;
        double facing = ((yaw + 180.0) % 360.0 + 360.0) % 360.0;
        long eighths = Math.round(facing / (45.0 * rotation.step)) * rotation.step;
        return (int) Math.floorMod(eighths, 8L);
    }

    /** The display's yaw for an orientation. */
    static float yaw(int orientation) { return orientation * 45.0f; }

    /** The yaw a seated player faces: the furniture's orientation turned by the seat's own facing. */
    static float seatYaw(int orientation, Seat seat) { return Math.floorMod(orientation + seat.facing(), 8) * 45.0f; }

    /** The way a sleeper's head points, as a yaw: the bed's facing turned with the furniture's (always a quarter turn). */
    static float bedYaw(int orientation, Bed bed) { return Math.floorMod(orientation + bed.facing(), 8) * 45.0f; }

    /** The whole quarter turns an orientation applies to the grid (a diagonal profile's geometry is on the axis). */
    private static int quarters(int orientation) { return orientation / 2; }

    List<Cell> occupied(int orientation) { return turned(footprint, orientation); }

    List<Cell> blocking(int orientation) { return turned(blocking, orientation); }

    List<Hitbox> hitboxes(int orientation) {
        List<Hitbox> turned = new ArrayList<>(hitboxes.size());
        for (Hitbox box : hitboxes) turned.add(box.turned(quarters(orientation)));
        return List.copyOf(turned);
    }

    List<Seat> seats(int orientation) {
        List<Seat> turned = new ArrayList<>(seats.size());
        for (Seat seat : seats) turned.add(seat.turned(quarters(orientation)));
        return List.copyOf(turned);
    }

    List<Bed> beds(int orientation) {
        List<Bed> turned = new ArrayList<>(beds.size());
        for (Bed bed : beds) turned.add(bed.turned(quarters(orientation)));
        return List.copyOf(turned);
    }

    /** Helper entities one instance owns: its display, a hitbox each and a seat each, spawned in that order. */
    int helpers() { return 1 + hitboxes.size() + seats.size(); }

    private static List<Cell> turned(List<Cell> cells, int orientation) {
        List<Cell> turned = new ArrayList<>(cells.size());
        for (Cell cell : cells) turned.add(cell.turned(quarters(orientation)));
        return List.copyOf(turned);
    }

    /** Reads a published capability the contract already validated; support tags resolve on this exact target. */
    static ContentFurnitureProfile parse(JsonObject capability, RecipeTagResolver tags) {
        JsonObject config = capability.getAsJsonObject("config");
        List<Hitbox> hitboxes = new ArrayList<>();
        for (JsonElement raw : config.getAsJsonArray("hitboxes")) {
            JsonObject box = raw.getAsJsonObject();
            hitboxes.add(new Hitbox(box.get("x").getAsDouble(), box.get("y").getAsDouble(), box.get("z").getAsDouble(),
                box.get("width").getAsDouble(), box.get("height").getAsDouble()));
        }
        // Optional: a profile published before seats existed has none.
        List<Seat> seats = new ArrayList<>();
        if (config.has("seats")) {
            for (JsonElement raw : config.getAsJsonArray("seats")) {
                JsonObject seat = raw.getAsJsonObject();
                seats.add(new Seat(seat.get("x").getAsDouble(), seat.get("y").getAsDouble(), seat.get("z").getAsDouble(),
                    seat.get("facing").getAsInt()));
            }
        }
        return new ContentFurnitureProfile(
            capability.get("id").getAsString(),
            ContentBlockProfile.faces(config),
            ContentBlockProfile.supportFilters(config, tags),
            Rotation.valueOf(config.get("rotation").getAsString().toUpperCase(Locale.ROOT)),
            cells(config, "footprint"),
            cells(config, "blocking"),
            hitboxes,
            ContentBlockProfile.revision(capability),
            access(config),
            seats,
            // Optional: a profile published before storage existed owns no container.
            config.has("storage") ? Optional.of(new Storage(config.getAsJsonObject("storage").get("rows").getAsInt())) : Optional.empty(),
            // Optional too: a profile published before states existed has none.
            config.has("states") ? Optional.of(states(config)) : Optional.empty(),
            beds(config));
    }

    /** Optional: a profile published before beds existed has none. */
    private static List<Bed> beds(JsonObject config) {
        List<Bed> beds = new ArrayList<>();
        if (!config.has("beds")) return beds;
        for (JsonElement raw : config.getAsJsonArray("beds")) {
            JsonObject bed = raw.getAsJsonObject();
            beds.add(new Bed(bed.get("x").getAsInt(), bed.get("y").getAsInt(), bed.get("z").getAsInt(), bed.get("facing").getAsInt(),
                bed.get("skipNight").getAsBoolean(), bed.get("resetPhantoms").getAsBoolean()));
        }
        return beds;
    }

    private static States states(JsonObject config) {
        List<State> states = new ArrayList<>();
        for (JsonElement raw : config.getAsJsonArray("states")) {
            JsonObject state = raw.getAsJsonObject();
            states.add(new State(state.get("key").getAsString(), state.get("interaction").getAsBoolean(), state.get("seats").getAsBoolean(),
                state.get("storage").getAsBoolean()));
        }
        List<Transition> transitions = new ArrayList<>();
        if (config.has("transitions")) {
            for (JsonElement raw : config.getAsJsonArray("transitions")) {
                JsonObject transition = raw.getAsJsonObject();
                transitions.add(new Transition(transition.get("from").getAsString(), transition.get("to").getAsString(),
                    optional(transition, "permission")));
            }
        }
        return new States(states, config.get("initialState").getAsString(), transitions);
    }

    private static Access access(JsonObject config) {
        if (!config.has("access")) return Access.NONE;
        JsonObject access = config.getAsJsonObject("access");
        return new Access(optional(access, "permission"), optional(access, "region"));
    }

    private static Optional<String> optional(JsonObject object, String field) {
        return object.has(field) ? Optional.of(object.get(field).getAsString()) : Optional.empty();
    }

    private static List<Cell> cells(JsonObject config, String field) {
        List<Cell> cells = new ArrayList<>();
        for (JsonElement raw : config.getAsJsonArray(field)) {
            JsonObject cell = raw.getAsJsonObject();
            cells.add(new Cell(cell.get("x").getAsInt(), cell.get("y").getAsInt(), cell.get("z").getAsInt()));
        }
        return cells;
    }
}
