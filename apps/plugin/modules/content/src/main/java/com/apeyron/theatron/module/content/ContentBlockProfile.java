package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import org.bukkit.Material;
import org.bukkit.block.BlockFace;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.StringJoiner;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;

/**
 * {@code theatron:block}: a Custom Item placed as a custom block. Collision and form come from an ordinary native
 * {@code backing} placed in its declared {@code state}; Content owns the identity as a local record per cell, never a block-state
 * palette. {@code revision} is the SHA-256 of the capability's canonical JSON, so editing the Item's name, lore or recipes keeps
 * its instances on the same revision. It also holds the break rules, interaction bindings and native-use policy, a slab's
 * {@code mergeable}, one physics policy per native force and the states; each is validated here, without the target.
 */
record ContentBlockProfile(
    String id,
    Shape shape,
    Orientation orientation,
    String backing,
    Map<String, String> state,
    Set<Face> faces,
    List<SupportFilter> supportFilters,
    Breaking breaking,
    List<Interaction> interactions,
    NativeUse nativeUse,
    ContentBlockStates.Definition states,
    String revision,
    boolean mergeable,
    ContentBlockPhysicsPolicy physics
) implements ContentPlan.CapabilityDefinition {
    static final String ID = "theatron:block";
    static final int MAX_SUPPORT_FILTERS = 8;
    static final int MAX_STATE_PROPERTIES = 16;
    static final int MAX_BREAK_RULES = 16;
    /** Interaction bindings per profile. */
    static final int MAX_INTERACTIONS = 32;
    /** Drop entries across every rule and the fallback of one profile. */
    static final int MAX_DROP_ENTRIES = 32;
    /** Units one break drops: the sum of the selected rule's amounts. */
    static final int MAX_DROP_UNITS = 256;
    static final int MAX_DROP_AMOUNT = 64;
    /** Vanilla destroy-time units; obsidian is 50. Zero breaks at once. */
    static final double MAX_HARDNESS = 100;
    static final int MAX_TOOL_DAMAGE = 10_000;
    /** Cells one instance owns: a door two, every other shape one. */
    static final int MAX_FOOTPRINT = 8;
    private static final Pattern NATIVE_KEY = Pattern.compile("minecraft:[a-z0-9_./-]{1,95}");
    private static final Pattern PROPERTY = Pattern.compile("[a-z0-9_]{1,32}");
    /** A qualified key: a tool class or a Custom Item. */
    private static final Pattern QUALIFIED_KEY = Pattern.compile("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}");
    /** Backings a hoe tills: Paper raises no event for tilling, so an owned one would change unguarded. Refused for every shape,
     * as the reference's backings cannot be tilled either. */
    static final Set<String> TILLABLE_BACKINGS = Set.of("minecraft:dirt", "minecraft:coarse_dirt", "minecraft:rooted_dirt",
        "minecraft:grass_block", "minecraft:dirt_path");
    /** Golem heads: completing a golem removes one with no event naming the cell, leaving an ownerless record. Refused. */
    static final Set<String> GOLEM_HEAD_BACKINGS = Set.of("minecraft:carved_pumpkin", "minecraft:jack_o_lantern");

    enum Shape {
        FULL, STRING, CHORUS, STAIR, SLAB, DOOR, TRAPDOOR, GRATE, BULB;

        boolean available() {
            return switch (this) {
                case FULL, STRING, CHORUS, STAIR, SLAB, DOOR, TRAPDOOR, GRATE, BULB -> true;
            };
        }

        String wireName() { return name().toLowerCase(Locale.ROOT); }
    }

    /** How a placement orients the block: not at all, along the clicked face, by where the player faces, or where they look. */
    enum Orientation {
        FIXED, AXIS, HORIZONTAL, FACING;

        String wireName() { return name().toLowerCase(Locale.ROOT); }
    }

    /** The side of its support a block is placed against: the top (floor), a side (wall) or the bottom (ceiling). */
    enum Face { FLOOR, WALL, CEILING }

    enum Effect { ALLOW, DENY }

    /** One support rule over the block clicked against: a native block, or a block tag resolved on this target. */
    record SupportFilter(Effect effect, Optional<String> block, Optional<String> tag, Set<String> matches) {
        SupportFilter {
            Objects.requireNonNull(effect, "effect");
            Objects.requireNonNull(block, "block");
            Objects.requireNonNull(tag, "tag");
            matches = Set.copyOf(matches);
            if (block.isPresent() == tag.isPresent())
                throw new IllegalArgumentException("A support filter names exactly one block or one block tag");
            if (!NATIVE_KEY.matcher(block.orElseGet(tag::get)).matches())
                throw new IllegalArgumentException("A support filter names a native block or tag");
            if (matches.isEmpty()) throw new IllegalArgumentException("A support filter matches no block");
            if (block.isPresent() && !matches.equals(Set.of(block.get())))
                throw new IllegalArgumentException("A block support filter matches only its block");
        }

        String target() { return block.orElseGet(tag::get); }
    }

    /** How a break rule names a tool, most specific first: every class rule is tried, then materials, then tags. */
    enum ToolKind {
        CLASS, MATERIAL, TAG;

        String wireName() { return name().toLowerCase(Locale.ROOT); }
    }

    /** One rule's tool: a tool class, a native item material, or an item tag whose members on this target are read when the plan
     * is prepared, so two tag rules sharing an item are refused. A held tool is matched through {@link ToolIdentity}. */
    record ToolMatcher(ToolKind kind, String key, Set<String> members) {
        ToolMatcher {
            Objects.requireNonNull(kind, "kind");
            members = Set.copyOf(members);
            if (key == null) throw new IllegalArgumentException("A tool matcher names a key");
            boolean valid = switch (kind) {
                case CLASS -> QUALIFIED_KEY.matcher(key).matches() && !key.startsWith("minecraft:") && members.isEmpty();
                case MATERIAL -> NATIVE_KEY.matcher(key).matches() && members.equals(Set.of(key));
                case TAG -> NATIVE_KEY.matcher(key).matches() && !members.isEmpty();
            };
            if (!valid) throw new IllegalArgumentException("Invalid " + kind.wireName() + " tool matcher: " + key);
        }

        boolean matches(ToolIdentity tool) {
            return switch (kind) {
                case CLASS -> tool.toolClass().filter(key::equals).isPresent();
                case MATERIAL -> key.equals(tool.nativeMaterial());
                case TAG -> tool.nativeItemTags().contains(key);
            };
        }
    }

    /** A drop entry's own Silk Touch requirement; unrelated to {@link BreakOutcome#silkTouch}, which replaces every entry. */
    enum SilkTouchRequirement {
        REQUIRED, FORBIDDEN, EITHER;

        String wireName() { return name().toLowerCase(Locale.ROOT); }

        boolean matches(boolean present) {
            return switch (this) {
                case REQUIRED -> present;
                case FORBIDDEN -> !present;
                case EITHER -> true;
            };
        }
    }

    /** One probabilistic drop: a Custom Item of the plan or a native material, an amount range, a chance, its Silk Touch
     * requirement and whether Fortune scales it. Sampling is {@link ContentBlockBreaks}'s: it needs the tool's live enchantments. */
    record Drop(Optional<String> item, Optional<String> material, int amountMin, int amountMax, double chance,
                SilkTouchRequirement silkTouch, boolean fortune) {
        Drop {
            Objects.requireNonNull(item, "item");
            Objects.requireNonNull(material, "material");
            Objects.requireNonNull(silkTouch, "silkTouch");
            if (item.isPresent() == material.isPresent())
                throw new IllegalArgumentException("A drop names exactly one Custom Item or one native material");
            if (item.isPresent() && (!QUALIFIED_KEY.matcher(item.get()).matches() || item.get().startsWith("minecraft:")))
                throw new IllegalArgumentException("A dropped Item is a Custom Item key");
            if (material.isPresent() && !NATIVE_KEY.matcher(material.get()).matches())
                throw new IllegalArgumentException("A dropped material is a native key");
            if (amountMin < 1 || amountMin > MAX_DROP_AMOUNT)
                throw new IllegalArgumentException("A drop's minimum amount is between 1 and " + MAX_DROP_AMOUNT);
            if (amountMax < 1 || amountMax > MAX_DROP_AMOUNT)
                throw new IllegalArgumentException("A drop's maximum amount is between 1 and " + MAX_DROP_AMOUNT);
            if (amountMax < amountMin) throw new IllegalArgumentException("A drop's maximum amount cannot be less than its minimum");
            if (!(chance >= 0 && chance <= 1)) throw new IllegalArgumentException("Chance is between 0 and 1");
        }
    }

    /** What a break under one rule, or the fallback, does. {@code MAX_DROP_UNITS} bounds the amounts before Fortune; the total
     * after Fortune is capped by {@link ContentBlockBreaks}, since a record cannot see the tool. */
    record BreakOutcome(double hardness, int toolDamage, boolean silkTouch, List<Drop> drops) {
        BreakOutcome {
            if (!(hardness >= 0 && hardness <= MAX_HARDNESS)) throw new IllegalArgumentException("Hardness is between 0 and " + MAX_HARDNESS);
            if (toolDamage < 0 || toolDamage > MAX_TOOL_DAMAGE) throw new IllegalArgumentException("Tool damage is between 0 and " + MAX_TOOL_DAMAGE);
            drops = List.copyOf(drops);
            if (drops.stream().mapToInt(Drop::amountMax).sum() > MAX_DROP_UNITS)
                throw new IllegalArgumentException("One break drops at most " + MAX_DROP_UNITS + " units before Fortune");
        }
    }

    record BreakRule(ToolMatcher tool, BreakOutcome outcome) {
        BreakRule {
            Objects.requireNonNull(tool, "tool");
            Objects.requireNonNull(outcome, "outcome");
        }
    }

    /** The rule that applies ({@code -1} for the fallback) and what it does. */
    record Selection(int rule, BreakOutcome outcome) {}

    /** Break rules and an optional fallback. The first class rule matching, else the material's, else a tag's, else the fallback;
     * equal matchers are refused, so rule order never decides. No rule and no fallback: the backing's time, no drops, Paper's wear. */
    record Breaking(List<BreakRule> rules, Optional<BreakOutcome> fallback) {
        static final Breaking NONE = new Breaking(List.of(), Optional.empty());

        Breaking {
            rules = List.copyOf(rules);
            Objects.requireNonNull(fallback, "fallback");
            if (rules.size() > MAX_BREAK_RULES) throw new IllegalArgumentException("At most " + MAX_BREAK_RULES + " break rules");
            if (rules.stream().map(rule -> rule.tool().kind() + ":" + rule.tool().key()).distinct().count() != rules.size())
                throw new IllegalArgumentException("Two break rules of the same kind name the same tool");
            List<ToolMatcher> tags = rules.stream().map(BreakRule::tool).filter(tool -> tool.kind() == ToolKind.TAG).toList();
            for (int first = 0; first < tags.size(); first++) {
                for (int second = first + 1; second < tags.size(); second++) {
                    if (!Collections.disjoint(tags.get(first).members(), tags.get(second).members()))
                        throw new IllegalArgumentException("Two tool tag rules share an item: " + tags.get(first).key() + ", " + tags.get(second).key());
                }
            }
            int entries = rules.stream().mapToInt(rule -> rule.outcome().drops().size()).sum()
                + fallback.map(outcome -> outcome.drops().size()).orElse(0);
            if (entries > MAX_DROP_ENTRIES) throw new IllegalArgumentException("At most " + MAX_DROP_ENTRIES + " drop entries");
        }

        Optional<Selection> select(ToolIdentity tool) {
            for (ToolKind kind : ToolKind.values()) {
                for (int index = 0; index < rules.size(); index++) {
                    BreakRule rule = rules.get(index);
                    if (rule.tool().kind() == kind && rule.tool().matches(tool)) return Optional.of(new Selection(index, rule.outcome()));
                }
            }
            return fallback.map(outcome -> new Selection(-1, outcome));
        }
    }

    /** The backing's own hand use on an owned cell: denied by default; allowed only where the shape has one (trapdoor, door). */
    enum NativeUse {
        ALLOW, DENY;

        String wireName() { return name().toLowerCase(Locale.ROOT); }
    }

    /** Which click a binding answers: left, right or either. */
    enum Click {
        LEFT, RIGHT, ANY;

        String wireName() { return name().toLowerCase(Locale.ROOT); }

        boolean matches(Click click) { return this == ANY || this == click; }
    }

    /** Whether a binding answers a sneaking player's click, a standing one's, or either. */
    enum Sneaking {
        ANY, SNEAKING, STANDING;

        String wireName() { return name().toLowerCase(Locale.ROOT); }

        boolean matches(boolean sneaking) { return this == ANY || (this == SNEAKING) == sneaking; }
    }

    /** One interaction binding: a stable id a Flow graph roots on, the click it answers and its sneaking filter. */
    record Interaction(String id, Click click, Sneaking sneaking) {
        Interaction {
            if (id == null || !com.apeyron.theatron.api.content.CustomBlockEventsContract.BINDING_ID.matcher(id).matches())
                throw new IllegalArgumentException("Invalid interaction binding id");
            Objects.requireNonNull(click, "click");
            Objects.requireNonNull(sneaking, "sneaking");
        }

        boolean matches(Click clicked, boolean sneakingNow) { return click.matches(clicked) && sneaking.matches(sneakingNow); }
    }

    /** No interaction binding, the backing's native use denied, no slab merging. */
    ContentBlockProfile(String id, Shape shape, Orientation orientation, String backing, Map<String, String> state, Set<Face> faces,
                        List<SupportFilter> supportFilters, Breaking breaking, String revision) {
        this(id, shape, orientation, backing, state, faces, supportFilters, breaking, List.of(), NativeUse.DENY, revision);
    }

    /** Any shape but a mergeable slab: no states, no light. */
    ContentBlockProfile(String id, Shape shape, Orientation orientation, String backing, Map<String, String> state, Set<Face> faces,
                        List<SupportFilter> supportFilters, Breaking breaking, List<Interaction> interactions, NativeUse nativeUse,
                        String revision) {
        this(id, shape, orientation, backing, state, faces, supportFilters, breaking, interactions, nativeUse, revision, false);
    }

    /** With the slab option: no states, no light, every physics policy at its shape's default. */
    ContentBlockProfile(String id, Shape shape, Orientation orientation, String backing, Map<String, String> state, Set<Face> faces,
                        List<SupportFilter> supportFilters, Breaking breaking, List<Interaction> interactions, NativeUse nativeUse,
                        String revision, boolean mergeable) {
        this(id, shape, orientation, backing, state, faces, supportFilters, breaking, interactions, nativeUse, revision, mergeable,
            ContentBlockPhysicsPolicy.defaults(shape));
    }

    /** With physics, without states or light. */
    ContentBlockProfile(String id, Shape shape, Orientation orientation, String backing, Map<String, String> state, Set<Face> faces,
                        List<SupportFilter> supportFilters, Breaking breaking, List<Interaction> interactions, NativeUse nativeUse,
                        String revision, boolean mergeable, ContentBlockPhysicsPolicy physics) {
        this(id, shape, orientation, backing, state, faces, supportFilters, breaking, interactions, nativeUse,
            ContentBlockStates.Definition.NONE, revision, mergeable, physics);
    }

    /** Any shape but a mergeable slab, with states and light, every physics policy at its default. */
    ContentBlockProfile(String id, Shape shape, Orientation orientation, String backing, Map<String, String> state, Set<Face> faces,
                        List<SupportFilter> supportFilters, Breaking breaking, List<Interaction> interactions, NativeUse nativeUse,
                        ContentBlockStates.Definition states, String revision) {
        this(id, shape, orientation, backing, state, faces, supportFilters, breaking, interactions, nativeUse, states, revision, false);
    }

    /** With states, light and the slab option, every physics policy at its shape's default. */
    ContentBlockProfile(String id, Shape shape, Orientation orientation, String backing, Map<String, String> state, Set<Face> faces,
                        List<SupportFilter> supportFilters, Breaking breaking, List<Interaction> interactions, NativeUse nativeUse,
                        ContentBlockStates.Definition states, String revision, boolean mergeable) {
        this(id, shape, orientation, backing, state, faces, supportFilters, breaking, interactions, nativeUse, states, revision, mergeable,
            ContentBlockPhysicsPolicy.defaults(shape));
    }

    ContentBlockProfile {
        if (!ID.equals(id)) throw new IllegalArgumentException("Invalid block profile id");
        Objects.requireNonNull(shape, "shape");
        if (!shape.available()) throw new IllegalArgumentException("Block shape is not available yet: " + shape.wireName());
        Objects.requireNonNull(orientation, "orientation");
        if (backing == null || !NATIVE_KEY.matcher(backing).matches())
            throw new IllegalArgumentException("Invalid block backing");
        if (TILLABLE_BACKINGS.contains(backing)) throw new IllegalArgumentException("A hoe tills this backing: " + backing);
        if (GOLEM_HEAD_BACKINGS.contains(backing)) throw new IllegalArgumentException("A golem pattern takes this backing: " + backing);
        state = Collections.unmodifiableMap(new TreeMap<>(state));
        if (state.size() > MAX_STATE_PROPERTIES || state.entrySet().stream().anyMatch(entry ->
            !PROPERTY.matcher(entry.getKey()).matches() || entry.getValue() == null
                || !PROPERTY.matcher(entry.getValue()).matches()))
            throw new IllegalArgumentException("Invalid native block state");
        String problem = ContentBlockShapes.declarationProblem(shape, orientation, backing, state);
        if (problem != null) throw new IllegalArgumentException(problem);
        if (faces.isEmpty()) throw new IllegalArgumentException("A block profile allows at least one face");
        faces = Collections.unmodifiableSet(EnumSet.copyOf(faces));
        supportFilters = List.copyOf(supportFilters);
        if (supportFilters.size() > MAX_SUPPORT_FILTERS || supportFilters.stream()
            .map(filter -> (filter.block().isPresent() ? "block:" : "tag:") + filter.target())
            .distinct().count() != supportFilters.size())
            throw new IllegalArgumentException("Invalid block support filters");
        Objects.requireNonNull(breaking, "breaking");
        // A string's or chorus's backing, state, floor face, support and hardness.
        ContentBlockSupportShapes.requireRecord(shape, backing, state, faces, supportFilters, breaking);
        // The footprint bound, a door's or slab's backing, state and faces, and the slab's own option.
        ContentBlockDoorSlabShapes.requireRecord(shape, backing, state, faces, mergeable);
        interactions = List.copyOf(interactions);
        if (interactions.size() > MAX_INTERACTIONS)
            throw new IllegalArgumentException("At most " + MAX_INTERACTIONS + " interaction bindings");
        if (interactions.stream().map(Interaction::id).distinct().count() != interactions.size())
            throw new IllegalArgumentException("Two interaction bindings share an id");
        Objects.requireNonNull(nativeUse, "nativeUse");
        if (nativeUse == NativeUse.ALLOW && !ContentBlockShapes.hasNativeUse(shape))
            throw new IllegalArgumentException("A " + shape.wireName() + " block's backing has no native use to allow");
        // Each physics policy is one the shape's backing can undergo natively.
        Objects.requireNonNull(physics, "physics");
        String physicsProblem = physics.problem(shape);
        if (physicsProblem != null) throw new IllegalArgumentException(physicsProblem);
        // States, light and binding transitions; a state never overrides what the physics lets redstone change.
        Objects.requireNonNull(states, "states");
        ContentBlockStates.requireRecord(shape, state, nativeUse, physics, interactions, states);
        if (revision == null || !revision.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("Invalid block profile revision");
    }

    /** The ids of every binding a click answers, in the profile's order: one INTERACT each; empty when none. */
    List<String> bindings(Click clicked, boolean sneaking) {
        List<String> ids = new ArrayList<>();
        for (Interaction interaction : interactions) if (interaction.matches(clicked, sneaking)) ids.add(interaction.id());
        return List.copyOf(ids);
    }

    /** The top of a support is a floor, its bottom a ceiling and any side a wall; anything else is no face. */
    static Face face(BlockFace clicked) {
        return switch (clicked) {
            case UP -> Face.FLOOR;
            case DOWN -> Face.CEILING;
            case NORTH, SOUTH, EAST, WEST -> Face.WALL;
            default -> null;
        };
    }

    boolean allowsFace(BlockFace clicked) {
        Face face = face(clicked);
        return face != null && faces.contains(face);
    }

    /** Deny filters win; allow filters, when there are any, form a closed list; their order never changes the answer. */
    boolean allowsSupport(String blockKey) { return allowsSupport(supportFilters, blockKey); }

    /** The one support rule, shared with the furniture profile. */
    static boolean allowsSupport(List<SupportFilter> supportFilters, String blockKey) {
        boolean anyAllow = false;
        boolean allowed = false;
        for (SupportFilter filter : supportFilters) {
            boolean matches = filter.matches().contains(blockKey);
            if (filter.effect() == Effect.DENY) {
                if (matches) return false;
            } else {
                anyAllow = true;
                allowed |= matches;
            }
        }
        return !anyAllow || allowed;
    }

    /** The backing with its declared state ({@code minecraft:stone}), before a placement orients it. */
    String nativeData() {
        if (state.isEmpty()) return backing;
        StringJoiner joiner = new StringJoiner(",", backing + "[", "]");
        state.forEach((property, value) -> joiner.add(property + "=" + value));
        return joiner.toString();
    }

    /** Reads a published capability the contract already validated; its support tags resolve on this exact target. */
    static ContentBlockProfile parse(JsonObject capability, RecipeTagResolver tags) {
        JsonObject config = capability.getAsJsonObject("config");
        Map<String, String> state = new TreeMap<>();
        for (var entry : config.getAsJsonObject("state").entrySet()) state.put(entry.getKey(), entry.getValue().getAsString());
        return new ContentBlockProfile(
            capability.get("id").getAsString(),
            Shape.valueOf(config.get("shape").getAsString().toUpperCase(Locale.ROOT)),
            Orientation.valueOf(config.get("orientation").getAsString().toUpperCase(Locale.ROOT)),
            config.get("backing").getAsString(),
            state,
            faces(config),
            supportFilters(config, tags),
            breaking(config, tags),
            interactions(config),
            NativeUse.valueOf(config.get("nativeUse").getAsString().toUpperCase(Locale.ROOT)),
            ContentBlockStates.parse(config),
            revision(capability),
            config.has("mergeable") && config.get("mergeable").getAsBoolean(),
            ContentBlockPhysicsPolicy.parse(config));
    }

    /** A validated config's {@code faces}; shared with the furniture profile. */
    static Set<Face> faces(JsonObject config) {
        JsonObject declaredFaces = config.getAsJsonObject("faces");
        EnumSet<Face> faces = EnumSet.noneOf(Face.class);
        for (Face face : Face.values()) {
            if (declaredFaces.get(face.name().toLowerCase(Locale.ROOT)).getAsBoolean()) faces.add(face);
        }
        return faces;
    }

    /** A validated config's {@code supportFilters}, each tag resolved on this exact target (an empty one is refused); shared
     * with the furniture profile. */
    static List<SupportFilter> supportFilters(JsonObject config, RecipeTagResolver tags) {
        List<SupportFilter> filters = new ArrayList<>();
        for (JsonElement raw : config.getAsJsonArray("supportFilters")) {
            JsonObject filter = raw.getAsJsonObject();
            Effect effect = Effect.valueOf(filter.get("effect").getAsString().toUpperCase(Locale.ROOT));
            if (filter.has("block")) {
                String block = filter.get("block").getAsString();
                filters.add(new SupportFilter(effect, Optional.of(block), Optional.empty(), Set.of(block)));
                continue;
            }
            String tag = filter.get("tag").getAsString();
            Set<String> members = new TreeSet<>();
            for (String material : tags.resolveSupportBlocks(tag)) {
                Material resolved = Material.matchMaterial(material);
                if (resolved == null || resolved.isAir() || !resolved.isBlock())
                    throw new IllegalArgumentException("block support tag contains a non-block material: " + tag);
                members.add(resolved.getKey().toString());
            }
            if (members.isEmpty()) throw new IllegalArgumentException("block support tag is empty on this exact target: " + tag);
            filters.add(new SupportFilter(effect, Optional.empty(), Optional.of(tag), members));
        }
        return filters;
    }

    private static List<Interaction> interactions(JsonObject config) {
        List<Interaction> interactions = new ArrayList<>();
        for (JsonElement raw : config.getAsJsonArray("interactions")) {
            JsonObject binding = raw.getAsJsonObject();
            interactions.add(new Interaction(binding.get("id").getAsString(),
                Click.valueOf(binding.get("click").getAsString().toUpperCase(Locale.ROOT)),
                Sneaking.valueOf(binding.get("sneaking").getAsString().toUpperCase(Locale.ROOT))));
        }
        return interactions;
    }

    private static Breaking breaking(JsonObject config, RecipeTagResolver tags) {
        List<BreakRule> rules = new ArrayList<>();
        for (JsonElement raw : config.getAsJsonArray("breakRules")) {
            JsonObject rule = raw.getAsJsonObject();
            JsonObject tool = rule.getAsJsonObject("tool");
            ToolKind kind = tool.has("class") ? ToolKind.CLASS : tool.has("material") ? ToolKind.MATERIAL : ToolKind.TAG;
            String key = tool.get(kind.wireName()).getAsString();
            Set<String> members = switch (kind) {
                case CLASS -> Set.of();
                case MATERIAL -> Set.of(key);
                case TAG -> toolTagMembers(key, tags);
            };
            rules.add(new BreakRule(new ToolMatcher(kind, key, members), outcome(rule)));
        }
        return new Breaking(rules, config.has("breakFallback")
            ? Optional.of(outcome(config.getAsJsonObject("breakFallback"))) : Optional.empty());
    }

    private static BreakOutcome outcome(JsonObject source) {
        List<Drop> drops = new ArrayList<>();
        for (JsonElement raw : source.getAsJsonArray("drops")) {
            JsonObject drop = raw.getAsJsonObject();
            drops.add(new Drop(
                drop.has("item") ? Optional.of(drop.get("item").getAsString()) : Optional.empty(),
                drop.has("material") ? Optional.of(drop.get("material").getAsString()) : Optional.empty(),
                drop.get("amountMin").getAsInt(),
                drop.get("amountMax").getAsInt(),
                drop.get("chance").getAsDouble(),
                SilkTouchRequirement.valueOf(drop.get("silkTouch").getAsString().toUpperCase(Locale.ROOT)),
                drop.get("fortune").getAsBoolean()));
        }
        return new BreakOutcome(source.get("hardness").getAsDouble(), source.get("toolDamage").getAsInt(),
            source.get("silkTouch").getAsBoolean(), drops);
    }

    /** The item materials a native item tag holds on this exact target; a tag the target does not have holds none. */
    static Set<String> toolTagMembers(String tag, RecipeTagResolver tags) {
        Set<String> members = new TreeSet<>();
        for (String material : tags.resolve(tag)) {
            Material resolved = Material.matchMaterial(material);
            if (resolved != null && !resolved.isLegacy() && resolved.isItem() && !resolved.isAir()) members.add(resolved.getKey().toString());
        }
        return Set.copyOf(members);
    }

    static boolean qualifiedKey(String key) { return QUALIFIED_KEY.matcher(key).matches(); }

    static String revision(JsonObject capability) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(CanonicalJson.serialize(capability).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("SHA-256 is unavailable", unavailable);
        }
    }
}
