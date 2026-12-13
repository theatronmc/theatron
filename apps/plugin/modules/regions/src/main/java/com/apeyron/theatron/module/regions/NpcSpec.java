package com.apeyron.theatron.module.regions;

import org.bukkit.Location;

/**
 * What Theatron asks for when it wants a character in the world.
 *
 * <p>Deliberately small, and deliberately said in Theatron's own words. Every field here is
 * something a scenario author decides; nothing here is something Citizens decides. That is
 * the line ADR-0017 draws: a scenario declares the {@code npc} capability and describes the
 * character, and what actually renders it is a provider we can replace without any scenario
 * noticing.
 *
 * <p>{@code skinUrl} is a URL rather than a Mojang username on purpose. The domain already
 * stores it that way — an NPC's skin is an uploaded asset (see {@code npcs.skin_url}), so a
 * character can look like something that is not an existing Minecraft account. A provider
 * that can only do usernames is expected to say so rather than silently render a Steve.
 *
 * <p>{@code externalId} is the engine's NPC uuid. It is what makes an apply idempotent: the
 * same id twice must update the existing character, not add a second one standing inside it.
 * Nothing in the world model is keyed by name — two NPCs may legitimately share one.
 */
public record NpcSpec(
    String externalId,
    String name,
    String skinUrl,
    Location location,
    /**
     * Whether the character wanders on its own. A single placed NPC stands still (false); a
     * member of a region's population roams (true). The provider decides HOW — the Citizens
     * adapter turns it into a wander waypoint provider — so this stays intent, not mechanism
     * (ADR-0017).
     */
    boolean wander,
    /**
     * The rectangle the character may wander within, or {@code null} to roam unbounded.
     *
     * <p>Intent, not mechanism: a region's population must STAY in the region ("non possono
     * uscire"), so the author's rectangle travels with the spec and the provider is responsible
     * for confining the character to it. How — Citizens bounds its wander goal to a set of
     * cuboids — is the provider's problem, not this record's (ADR-0017). Only meaningful when
     * {@link #wander} is true; ignored otherwise.
     */
    WanderArea wanderArea,
    /**
     * How long the character pauses between moves, in server ticks — the "ogni quanto si ferma".
     * A calm villager has a long delay, a busy one a short one. {@code <= 0} leaves the provider's
     * default. Only meaningful when {@link #wander} is true.
     */
    int wanderDelayTicks,
    /**
     * Walk-speed multiplier (1.0 is normal). The "velocità". {@code <= 0} leaves the default. The
     * provider maps it onto its navigator; like everything here it is intent, not mechanism.
     */
    double speed,
    /**
     * WHAT IT IS FOR — its objective toward the other things in the region. Never null;
     * {@link Goal#NONE} is "minds its own business", which is what a civilian is.
     */
    Goal goal,
    /**
     * What the character wears and holds. Never null — {@link Equipment#NONE} is the empty kit,
     * which the provider applies as "clear every slot" rather than "leave whatever is there".
     * That distinction is the whole reason it is not nullable: an apply is an UPSERT, so an
     * author who takes the sword off an inhabitant and re-publishes must end up with an unarmed
     * character, not one still holding yesterday's sword.
     */
    Equipment equipment,
    /**
     * What the character CARRIES, as opposed to what it wears. Never null; an empty bag is
     * applied as "empty every slot" for the same upsert reason {@link Equipment} is.
     */
    Inventory inventory,
    /**
     * COSMETIC / STANCE fields — look-close, pose, name plate. Never null;
     * {@link Appearance#NONE} is every default (no look-close, standing, name shown). An apply is an
     * UPSERT, so the provider clears what a re-published spec omits.
     */
    Appearance appearance
) {
    /**
     * A rectangular horizontal area, in Minecraft world X/Z. No world here — the character's
     * {@link NpcSpec#location} already carries it, and the area is by construction in that world.
     * No Y either: the rectangle is the map author's 2D region, and the vertical span is the
     * provider's to choose around the ground.
     */
    public record WanderArea(int minX, int minZ, int maxX, int maxZ) {}

    /**
     * A character's kit: six slots, each holding an ITEM KEY or {@code null} for empty.
     *
     * <p>A key and not a Bukkit {@code ItemStack}, and that is ADR-0017 again. What an author
     * writes is "this one carries {@code minecraft:iron_sword}" — a portable name that also
     * appears verbatim in the published package (ADR-0014), resolvable on a server that has
     * never heard of our database. Turning that name into whatever the renderer needs is the
     * provider's job, and a provider that is not Citizens might not have {@code ItemStack} at
     * all.
     *
     * <p>Namespaced or bare are both accepted ({@code minecraft:stone} and {@code stone}) — the
     * web authors namespaced, older stored configs may not, and the provider normalises.
     */
    public record Equipment(
        String hand, String offhand, String head, String chest, String legs, String feet
    ) {
        /** Every slot empty. The default, and NOT the same as "leave the slots alone". */
        public static final Equipment NONE = new Equipment(null, null, null, null, null, null);

        public boolean isEmpty() {
            return hand == null && offhand == null && head == null
                && chest == null && legs == null && feet == null;
        }

        /**
         * Item keys that make a character fight from a DISTANCE.
         *
         * <p>The WEAPON decides, not a separate setting: "an NPC with a bow shoots" is the whole
         * rule, so an author who hands one over does not also have to remember to tick something.
         * The same list is mirrored in the web's `inhabitant-model.ts` so the authoring sheet can
         * say what will happen before anyone publishes — change one and change the other.
         *
         * <p>Bare or namespaced are both accepted, like every other key here.
         */
        public static boolean isRanged(String itemKey) {
            if (itemKey == null) return false;
            String bare = itemKey.contains(":")
                ? itemKey.substring(itemKey.indexOf(':') + 1)
                : itemKey;
            return switch (bare.toLowerCase(java.util.Locale.ROOT)) {
                case "bow", "crossbow", "trident", "snowball", "egg" -> true;
                default -> false;
            };
        }

        /** Whether the character is holding something it would shoot rather than swing. */
        public boolean isRangedKit() {
            return isRanged(hand);
        }
    }

    /**
     * A character's BAG — what it carries, as opposed to what it wears.
     *
     * <p>Separate from {@link Equipment} because the two are different things in Minecraft and
     * reach a provider differently: equipment is the six visible slots, the bag is the thirty-six
     * a container shows. Positional, and stored SPARSELY — only the filled slots travel, so a
     * character carrying one lantern is one entry rather than thirty-five nulls.
     *
     * <p>Like everything else here it holds item KEYS, not stacks: a provider that is not Citizens
     * might not have {@code ItemStack} at all (ADR-0017), and a published package has to resolve
     * against the catalogue it lands in (ADR-0014).
     */
    public record Inventory(java.util.List<Entry> entries) {

        /** The player layout: nine hotbar slots, then three rows of nine. */
        public static final int SIZE = 36;

        /** One stack: where it sits, what it is, how many. */
        public record Entry(int slot, String key, int amount) {
            public Entry {
                if (amount <= 0) amount = 1;
            }

            /** Whether this entry could ever land somewhere — an out-of-range slot is dropped. */
            public boolean isPlaceable() {
                return slot >= 0 && slot < SIZE && key != null && !key.isBlank();
            }
        }

        /** An empty bag. NOT the same as "leave the bag alone" — an apply clears what it omits. */
        public static final Inventory NONE = new Inventory(java.util.List.of());

        public Inventory {
            entries = entries == null ? java.util.List.of() : java.util.List.copyOf(entries);
        }

        public boolean isEmpty() {
            return entries.isEmpty();
        }
    }

    /**
     * An OBJECTIVE — what the character does about the other things around it.
     *
     * <p>Intent, never mechanism (ADR-0017): "a guard that hunts zombies within 16 blocks and can
     * be hurt". How a provider pursues and hits is its own business, and a provider that is not
     * Citizens is free to do it differently.
     *
     * <p>{@code targets} holds SELECTORS, deliberately unexpanded: {@code any-hostile} stays the
     * string {@code any-hostile} rather than the 43 mob ids of whatever Minecraft the author
     * happened to use. A scenario sold to a server with newer mobs must keep meaning "whatever is
     * hostile"; the provider resolves it live (Bukkit's {@code Enemy} interface, which new hostile
     * mobs implement by construction). {@code player} is the same idea for a different kind of
     * target. Anything else is a mob id without a namespace, e.g. {@code zombie}.
     */
    public record Goal(
        Stance stance, java.util.List<String> targets, int rangeBlocks, boolean vulnerable,
        boolean respawnEnabled, int respawnSeconds
    ) {

        public enum Stance {
            /** Picks no fights. */
            IGNORE,
            /** Engages a target that comes within {@link #rangeBlocks} of it. */
            DEFEND,
            /** Actively seeks targets anywhere in its own region. */
            HUNT;

            /** Parse a wire value; anything unrecognised is the harmless one. */
            public static Stance from(String raw) {
                if (raw == null) return IGNORE;
                return switch (raw.toLowerCase(java.util.Locale.ROOT)) {
                    case "defend" -> DEFEND;
                    case "hunt" -> HUNT;
                    default -> IGNORE;
                };
            }
        }

        /** The selector meaning "anything hostile", resolved live rather than expanded. */
        public static final String ANY_HOSTILE = "any-hostile";
        /** The selector meaning "players". */
        public static final String PLAYERS = "player";

        /** Minds its own business. The default, and what a civilian is. */
        public static final Goal NONE = new Goal(
            Stance.IGNORE, java.util.List.of(), 12, false, false, 30);

        public Goal {
            targets = targets == null ? java.util.List.of() : java.util.List.copyOf(targets);
            if (rangeBlocks <= 0) rangeBlocks = 12;
            if (respawnSeconds < 1) respawnSeconds = 30;
            if (respawnSeconds > 3600) respawnSeconds = 3600;
        }

        /**
         * Whether this objective can ever make the character fight.
         *
         * <p>A stance with NO targets is inert, and that is not an oversight: turning a stance on
         * should not be enough to arm a town, so the two have to agree before anything happens.
         */
        public boolean isArmed() {
            return stance != Stance.IGNORE && !targets.isEmpty();
        }
    }

    /**
     * COSMETIC / STANCE fields (Report B batch 1). Intent, never mechanism (ADR-0017): "this one
     * sits, turns to look at players, floats, and shows two red lines above its head". A {@code null}
     * flag or a {@code STAND} pose means "the provider default"; an apply is an UPSERT, so
     * re-publishing an NPC that lost a field must revert it — the provider clears what it omits.
     *
     * <p>{@code Pose} names and the name-plate colour keys are hand-mirrored from the web/engine
     * {@code npc-kit} contract ({@code POSES}, {@code NAMEPLATE_COLORS}). Change one side and change
     * the other — the text-mirror test in the engine suite fails otherwise.
     */
    public record Appearance(Boolean lookClose, Pose pose, Nameplate nameplate) {

        public enum Pose {
            // No SIT: a Citizens player-type NPC has no sitting pose, so it renders as nothing.
            STAND, SLEEP, SNEAK;

            public static Pose from(String raw) {
                if (raw == null) return STAND;
                return switch (raw.toLowerCase(java.util.Locale.ROOT)) {
                    case "sleep" -> SLEEP;
                    case "sneak" -> SNEAK;
                    default -> STAND;
                };
            }

            /** Whether this pose pins the NPC in place (no wandering). */
            public boolean isStatic() {
                return this != STAND;
            }
        }

        /** One extra line above the head: text plus a colour key (mirrors NAMEPLATE_COLORS). */
        public record Line(String text, String color) {}

        /** The name plate: whether the NPC's own name shows, plus extra lines above it. */
        public record Nameplate(boolean visible, java.util.List<Line> lines) {
            public Nameplate {
                lines = lines == null ? java.util.List.of() : java.util.List.copyOf(lines);
            }
            public static final Nameplate DEFAULT = new Nameplate(true, java.util.List.of());
        }

        /** Everything default — no look-close, standing, name shown. */
        public static final Appearance NONE = new Appearance(null, Pose.STAND, Nameplate.DEFAULT);

        public Appearance {
            if (pose == null) pose = Pose.STAND;
            if (nameplate == null) nameplate = Nameplate.DEFAULT;
        }
    }

    public NpcSpec {
        if (externalId == null || externalId.isBlank()) {
            throw new IllegalArgumentException("externalId is required — it is what makes an apply idempotent");
        }
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("name is required");
        }
        if (location == null) {
            throw new IllegalArgumentException("location is required");
        }
        // Normalised here rather than defended against at every read: both are consumed by one
        // provider method each, which would otherwise need a null check per field.
        if (equipment == null) {
            equipment = Equipment.NONE;
        }
        if (goal == null) {
            goal = Goal.NONE;
        }
        if (inventory == null) {
            inventory = Inventory.NONE;
        }
        if (appearance == null) {
            appearance = Appearance.NONE;
        }
    }

    /**
     * The same character with a different bag — used by {@code carry}, which changes ONLY what a
     * character is holding and must not rewrite its wander, kit or orders from a spec that does
     * not know them.
     */
    public NpcSpec withInventory(Inventory bag) {
        return new NpcSpec(externalId, name, skinUrl, location, wander, wanderArea,
            wanderDelayTicks, speed, goal, equipment, bag, appearance);
    }

    /** A standing NPC — the common case for a single placed character. */
    public NpcSpec(String externalId, String name, String skinUrl, Location location) {
        this(externalId, name, skinUrl, location, false, null, 0, 0, Goal.NONE, Equipment.NONE,
            Inventory.NONE, Appearance.NONE);
    }

    /** A character that wanders UNBOUNDED — roams anywhere. Bound it with {@link WanderArea}. */
    public NpcSpec(String externalId, String name, String skinUrl, Location location, boolean wander) {
        this(externalId, name, skinUrl, location, wander, null, 0, 0, Goal.NONE, Equipment.NONE,
            Inventory.NONE, Appearance.NONE);
    }

    /** A bounded wanderer with the provider's default pace — the simple population case. */
    public NpcSpec(
        String externalId, String name, String skinUrl, Location location,
        boolean wander, WanderArea wanderArea
    ) {
        this(externalId, name, skinUrl, location, wander, wanderArea, 0, 0, Goal.NONE,
            Equipment.NONE, Inventory.NONE, Appearance.NONE);
    }

    /** A bounded wanderer with an authored pace, no orders and no kit. */
    public NpcSpec(
        String externalId, String name, String skinUrl, Location location,
        boolean wander, WanderArea wanderArea, int wanderDelayTicks, double speed
    ) {
        this(externalId, name, skinUrl, location, wander, wanderArea, wanderDelayTicks, speed,
            Goal.NONE, Equipment.NONE, Inventory.NONE, Appearance.NONE);
    }
}

