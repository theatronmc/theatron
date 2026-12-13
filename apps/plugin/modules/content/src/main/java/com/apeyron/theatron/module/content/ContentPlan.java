package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.RuntimeDeploymentContext;
import com.google.gson.JsonElement;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;

/** Immutable, fully validated Content projection prepared from one Runtime Snapshot. */
record ContentPlan(
    String acquiredDeploymentId,
    String presentationInputHash,
    Map<String, ItemDefinition> items,
    Map<String, RecipeDefinition> recipes,
    List<ItemInteractionProgram> interactionPrograms
) {
    ContentPlan(String acquiredDeploymentId, String presentationInputHash, Map<String, ItemDefinition> items,
                Map<String, RecipeDefinition> recipes) {
        this(acquiredDeploymentId, presentationInputHash, items, recipes, List.of());
    }

    ContentPlan(
        String presentationInputHash,
        Map<String, ItemDefinition> items,
        Map<String, RecipeDefinition> recipes
    ) {
        this(RuntimeDeploymentContext.LOCAL_DEPLOYMENT_ID, presentationInputHash, items, recipes);
    }

    ContentPlan {
        if (acquiredDeploymentId == null || acquiredDeploymentId.isBlank()) {
            throw new IllegalArgumentException("acquired deployment id is required");
        }
        if (presentationInputHash == null || presentationInputHash.length() != 64) {
            throw new IllegalArgumentException("presentation input hash is required");
        }
        items = Collections.unmodifiableMap(new TreeMap<>(items));
        recipes = Collections.unmodifiableMap(new TreeMap<>(recipes));
        interactionPrograms = List.copyOf(interactionPrograms);
        for (Map.Entry<String, ItemDefinition> entry : items.entrySet()) {
            if (!entry.getKey().equals(entry.getValue().key())) {
                throw new IllegalArgumentException("item map key does not match definition");
            }
        }
        for (Map.Entry<String, RecipeDefinition> entry : recipes.entrySet()) {
            if (!entry.getKey().equals(entry.getValue().key())) {
                throw new IllegalArgumentException("recipe map key does not match definition");
            }
            if (!items.containsKey(entry.getValue().resultItemKey())) {
                throw new IllegalArgumentException("recipe result is not in the content plan");
            }
        }
    }

    static ContentPlan empty(String presentationInputHash) {
        return empty(RuntimeDeploymentContext.LOCAL_DEPLOYMENT_ID, presentationInputHash);
    }

    static ContentPlan empty(String acquiredDeploymentId, String presentationInputHash) {
        return new ContentPlan(acquiredDeploymentId, presentationInputHash, Map.of(), Map.of());
    }

    /** The Definition behind a key read off a stack; empty for a null key or one this plan does not hold. */
    Optional<ItemDefinition> item(String itemKey) {
        return itemKey == null ? Optional.empty() : Optional.ofNullable(items.get(itemKey));
    }

    /** One capability of the Definition behind {@code itemKey}; empty when the key, item or capability is absent. */
    <T extends CapabilityDefinition> Optional<T> capability(String itemKey, Class<T> type) {
        return item(itemKey).flatMap(definition -> definition.capability(type));
    }

    record ItemDefinition(
        String key,
        String carrierMaterial,
        Presentation presentation,
        List<ItemComponent> components,
        List<CapabilityDefinition> capabilities,
        List<PersistentValue> persistentData,
        List<InteractionBinding> interactionBindings
    ) {
        ItemDefinition(String key, String carrierMaterial, Presentation presentation, List<ItemComponent> components,
                       List<CapabilityDefinition> capabilities, List<PersistentValue> persistentData) {
            this(key, carrierMaterial, presentation, components, capabilities, persistentData, List.of());
        }
        ItemDefinition {
            components = List.copyOf(components);
            capabilities = List.copyOf(capabilities);
            persistentData = List.copyOf(persistentData);
            interactionBindings = List.copyOf(interactionBindings);
            if (interactionBindings.size() > 32 || interactionBindings.stream().map(InteractionBinding::id).distinct().count() != interactionBindings.size())
                throw new IllegalArgumentException("Item interaction bindings require bounded unique identities");
        }

        <T extends CapabilityDefinition> Optional<T> capability(Class<T> type) {
            return capabilities.stream().filter(type::isInstance).map(type::cast).findFirst();
        }

        /** Whether this Definition allocates a grant-time instance identity (theatron:item_instance). */
        boolean hasInstanceState() {
            return persistentData.stream().anyMatch(value -> "theatron:item_instance".equals(value.key()));
        }

        /**
         * Whether the stack only points at state kept elsewhere — a backpack's contents live in the
         * store, keyed by an id in persistent data. Any route that consumes or replaces the stack
         * orphans that record with no way back, whatever the item's vanilla policy says.
         */
        boolean holdsProtectedState() {
            return capability(BackpackCapability.class).isPresent();
        }
    }

    record InteractionBinding(String id, Optional<String> permission, int cooldownTicks, boolean consumeOne) {
        InteractionBinding {
            if (id == null || !id.matches("[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}") || permission == null
                || permission.filter(value -> !value.matches("[a-zA-Z0-9.*_-]{1,128}")).isPresent()
                || cooldownTicks < 0 || cooldownTicks > 72_000)
                throw new IllegalArgumentException("Invalid Item interaction binding policy");
        }
    }

    record Presentation(String key, String name, List<String> lore) {
        Presentation {
            lore = List.copyOf(lore);
        }
    }

    interface ItemComponent {
        String key();
    }

    record IntegerComponent(String key, int value) implements ItemComponent {}
    record FlagComponent(String key) implements ItemComponent {}
    record BooleanComponent(String key, boolean value) implements ItemComponent {}
    record RichTextComponent(String key, List<String> lines) implements ItemComponent {
        RichTextComponent { lines = List.copyOf(lines); }
    }
    record KeyComponent(String key, String value) implements ItemComponent {}
    record FoodComponent(String key, int nutrition, double saturation, boolean canAlwaysEat)
        implements ItemComponent {}
    record ConsumableComponent(String key, double consumeSeconds, UseAnimation animation, String sound,
                               boolean particles, List<ConsumeEffect> effects) implements ItemComponent {
        ConsumableComponent { effects = List.copyOf(effects); }
    }
    record UseRemainderComponent(String key, String itemKey) implements ItemComponent {}
    record UseCooldownComponent(String key, double seconds, Optional<String> group) implements ItemComponent {
        UseCooldownComponent { group = group == null ? Optional.empty() : group; }
    }
    interface ConsumeEffect {}
    record ApplyStatusEffects(List<StatusEffect> effects, double probability) implements ConsumeEffect {
        ApplyStatusEffects { effects = List.copyOf(effects); }
    }
    record RemoveStatusEffects(List<String> effects) implements ConsumeEffect {
        RemoveStatusEffects { effects = List.copyOf(effects); }
    }
    record ClearAllStatusEffects() implements ConsumeEffect {}
    record TeleportRandomly(double diameter) implements ConsumeEffect {}
    record PlaySound(String sound) implements ConsumeEffect {}
    record StatusEffect(String effect, int durationTicks, int amplifier, boolean ambient,
                        boolean particles, boolean icon) {}
    enum UseAnimation { NONE, EAT, DRINK, BLOCK, BOW, SPEAR, CROSSBOW, SPYGLASS, TOOT_HORN, BRUSH, BUNDLE }
    record EquippableComponent(String key, EquipmentSlot slot, Optional<String> model)
        implements ItemComponent {
        EquippableComponent { model = model == null ? Optional.empty() : model; }
    }
    record AttributeModifiersComponent(String key, List<AttributeModifier> modifiers)
        implements ItemComponent {
        AttributeModifiersComponent { modifiers = List.copyOf(modifiers); }
    }
    record EnchantmentsComponent(String key, Map<String, Integer> enchantments)
        implements ItemComponent {
        EnchantmentsComponent { enchantments = Collections.unmodifiableMap(new TreeMap<>(enchantments)); }
    }
    record ToolComponent(String key, double defaultMiningSpeed, int damagePerBlock, List<ToolRule> rules)
        implements ItemComponent {
        ToolComponent { rules = List.copyOf(rules); }
    }
    record ToolRule(List<String> blocks, List<String> tags, Optional<Double> speed,
                    Optional<Boolean> correctForDrops) {
        ToolRule {
            blocks = List.copyOf(blocks);
            tags = List.copyOf(tags);
            speed = speed == null ? Optional.empty() : speed;
            correctForDrops = correctForDrops == null ? Optional.empty() : correctForDrops;
        }
    }
    record RepairableComponent(String key, List<String> materials) implements ItemComponent {
        RepairableComponent {
            materials = List.copyOf(materials);
            if (materials.isEmpty() || materials.size() > 32)
                throw new IllegalArgumentException("Repairable materials require a bounded nonempty list");
        }
    }
    record AttributeModifier(String key, String attribute, double amount, AttributeOperation operation,
                             EquipmentSlot slot) {}

    enum AttributeOperation { ADD_VALUE, ADD_MULTIPLIED_BASE, ADD_MULTIPLIED_TOTAL }
    enum EquipmentSlot { ANY, MAIN_HAND, OFF_HAND, HEAD, CHEST, LEGS, FEET, BODY }

    interface CapabilityDefinition {
        String id();
    }

    record BackpackCapability(String id, int rows) implements CapabilityDefinition {}
    record RepairActionCapability(String id, String bindingId, String materialKey, int restoreAmount)
        implements CapabilityDefinition {
        RepairActionCapability {
            if (bindingId == null || !bindingId.matches("[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}")
                || materialKey == null || materialKey.isBlank()
                || restoreAmount < 1 || restoreAmount > 1_000_000)
                throw new IllegalArgumentException("Invalid Item repair action policy");
        }
    }
    /** Oraxen M.misc allow_in_vanilla_recipes: a custom carrier only satisfies a vanilla
     *  material or tag ingredient when its own item opts in. Default denies substitution.
     *  can_strip_logs, compostable and piglins_ignore_when_equipped are the same M.misc
     *  capability's world and equipment additions (coverage.md's G-MISC row); every default
     *  matches Oraxen's own (all false). */
    record VanillaPolicyCapability(
        String id,
        boolean allowInVanillaRecipes,
        boolean preventRenaming,
        boolean disableVanillaInteractions,
        boolean breaksFromCactus,
        boolean canStripLogs,
        boolean compostable,
        boolean piglinsIgnoreWhenEquipped,
        Set<VanillaTransformation> deniedTransformations
    ) implements CapabilityDefinition {
        VanillaPolicyCapability {
            deniedTransformations = deniedTransformations.isEmpty()
                ? java.util.EnumSet.noneOf(VanillaTransformation.class)
                : java.util.Collections.unmodifiableSet(java.util.EnumSet.copyOf(deniedTransformations));
        }

        boolean denies(VanillaTransformation transformation) {
            return deniedTransformations.contains(transformation);
        }
    }
    /** Vanilla stations whose transformation of a custom input a Creator may deny. */
    enum VanillaTransformation { ANVIL, SMITHING, GRINDSTONE, CRAFTING, STONECUTTING }
    /** Oraxen M.soulbound lose_chance as a probability in [0,1]; 0 keeps the item on every death. */
    record SoulboundCapability(String id, double loseChance) implements CapabilityDefinition {
        SoulboundCapability {
            if (!Double.isFinite(loseChance) || loseChance < 0 || loseChance > 1)
                throw new IllegalArgumentException("Invalid soulbound loss chance");
        }
    }
    /**
     * Oraxen M.smelting: a tool whose breaks drop their cooked result. v1 has no configuration; the
     * reference's play_sound is presentation and is not implemented.
     */
    record SmeltingCapability(String id) implements CapabilityDefinition {}
    /** Grant-time charges start full at maximum; theatron:item_charges is plugin-managed, never authored. */
    record ChargeCapability(String id, int maximum, ChargeExhaustion exhaustion) implements CapabilityDefinition {
        ChargeCapability {
            if (maximum < 1 || maximum > 1_000_000) throw new IllegalArgumentException("Invalid Item charge maximum");
            java.util.Objects.requireNonNull(exhaustion, "exhaustion");
        }
        ChargeCapability(String id, int maximum) { this(id, maximum, ChargeExhaustion.INERT); }
    }
    /** What spending the last charge does: nothing further, or consume the one instance that held them. */
    enum ChargeExhaustion { INERT, CONSUME }
    /**
     * Oraxen M.armor_effects, widened to held slots: potion effects this Item grants while it occupies
     * one of {@code slots}. A present {@code fullSet} also requires all four armor slots to hold Items
     * declaring that same set key; the reference derives a set from item-ID prefixes instead.
     */
    record EquippedEffectsCapability(
        String id, List<EquippedEffect> effects, Set<EquipmentSlot> slots, Optional<String> fullSet
    ) implements CapabilityDefinition {
        static final int MAX_EFFECTS = 8;
        static final Set<EquipmentSlot> ARMOR = Set.of(
            EquipmentSlot.HEAD, EquipmentSlot.CHEST, EquipmentSlot.LEGS, EquipmentSlot.FEET);
        EquippedEffectsCapability {
            effects = List.copyOf(effects);
            slots = slots.isEmpty() ? Set.of() : Collections.unmodifiableSet(java.util.EnumSet.copyOf(slots));
            java.util.Objects.requireNonNull(fullSet, "fullSet");
            if (effects.isEmpty() || effects.size() > MAX_EFFECTS
                || effects.stream().map(EquippedEffect::effect).distinct().count() != effects.size())
                throw new IllegalArgumentException("Invalid equipped effect list");
            if (slots.isEmpty() || slots.contains(EquipmentSlot.ANY) || slots.contains(EquipmentSlot.BODY))
                throw new IllegalArgumentException("Invalid equipped effect slots");
            if (fullSet.isPresent() && !ARMOR.containsAll(slots))
                throw new IllegalArgumentException("A full set is worn: its slots must be armor slots");
        }
    }
    /** One granted effect. Its duration is "while equipped", so none is authored. */
    record EquippedEffect(String effect, int amplifier, boolean ambient, boolean particles, boolean icon) {
        EquippedEffect {
            if (effect == null || effect.isBlank() || amplifier < 0 || amplifier > 255)
                throw new IllegalArgumentException("Invalid equipped effect");
        }
    }
    /**
     * Oraxen M.bedrockbreak, explicitly enabled per Item: this tool breaks the enabled blocks after
     * {@code breakTicks} of uninterrupted digging, only in {@code worlds}, inside one of {@code regions} when
     * any is named, never in the world's lowest {@code floorLayers} layers nor the {@code ceilingLayers} layers
     * under the top of its logical height (the nether roof), and pays {@code toolDamage} durability once the
     * break is real. {@code dropChance} is the exact probability of one bedrock item dropping.
     */
    record BedrockBreakingCapability(String id, Set<String> materials, int breakTicks, Set<String> worlds,
                                     Set<String> regions, int floorLayers, int ceilingLayers, double dropChance,
                                     int toolDamage) implements CapabilityDefinition {
        /** Blocks a tool may enable. Bedrock is the only one: nothing else in World's unbreakable set is ever broken. */
        static final Set<String> MATERIALS = Set.of("minecraft:bedrock");
        static final int MAX_BREAK_TICKS = 1_200;
        static final int MAX_WORLDS = 16;
        static final int MAX_REGIONS = 16;
        static final int MAX_LAYERS = 16;
        static final int MAX_TOOL_DAMAGE = 10_000;
        BedrockBreakingCapability {
            materials = Set.copyOf(materials);
            worlds = Set.copyOf(worlds);
            regions = Set.copyOf(regions);
            if (materials.isEmpty() || !MATERIALS.containsAll(materials))
                throw new IllegalArgumentException("Invalid bedrock-breaking materials");
            if (breakTicks < 1 || breakTicks > MAX_BREAK_TICKS) throw new IllegalArgumentException("Invalid bedrock break time");
            if (worlds.isEmpty() || worlds.size() > MAX_WORLDS || worlds.stream().anyMatch(String::isBlank))
                throw new IllegalArgumentException("Invalid bedrock-breaking worlds");
            if (regions.size() > MAX_REGIONS || regions.stream().anyMatch(String::isBlank))
                throw new IllegalArgumentException("Invalid bedrock-breaking regions");
            if (floorLayers < 0 || floorLayers > MAX_LAYERS || ceilingLayers < 0 || ceilingLayers > MAX_LAYERS)
                throw new IllegalArgumentException("Invalid protected bedrock layers");
            if (!Double.isFinite(dropChance) || dropChance < 0 || dropChance > 1)
                throw new IllegalArgumentException("Invalid bedrock drop chance");
            if (toolDamage < 0 || toolDamage > MAX_TOOL_DAMAGE) throw new IllegalArgumentException("Invalid bedrock tool damage");
        }
    }


    interface RecipeDefinition {
        String key();
        String resultItemKey();
        int resultAmount();
        /** Null when the recipe is ungated; a gated recipe requires a real player actor. */
        String permission();
    }

    record ShapedRecipeDefinition(
        String key,
        String resultItemKey,
        int resultAmount,
        String permission,
        List<String> shape,
        Map<Character, Ingredient> ingredients
    ) implements RecipeDefinition {
        ShapedRecipeDefinition {
            shape = List.copyOf(shape);
            ingredients = Collections.unmodifiableMap(new LinkedHashMap<>(ingredients));
        }
    }
    record ShapelessRecipeDefinition(
        String key,
        String resultItemKey,
        int resultAmount,
        String permission,
        List<Ingredient> ingredients
    ) implements RecipeDefinition {
        ShapelessRecipeDefinition { ingredients = List.copyOf(ingredients); }
    }
    record CookingRecipeDefinition(
        String key,
        String resultItemKey,
        int resultAmount,
        String permission,
        CookingStation station,
        Ingredient ingredient,
        double experience,
        int cookingTime
    ) implements RecipeDefinition {}
    record StonecuttingRecipeDefinition(
        String key,
        String resultItemKey,
        int resultAmount,
        String permission,
        Ingredient ingredient
    ) implements RecipeDefinition {}

    enum CookingStation { FURNACE, BLASTING, SMOKING, CAMPFIRE }

    interface Ingredient {
        int amount();
    }
    record MaterialIngredient(String material, int amount) implements Ingredient {}
    record ContentIngredient(String contentKey, int amount) implements Ingredient {}
    record TagIngredient(String tag, List<String> resolvedMaterials, int amount) implements Ingredient {
        TagIngredient { resolvedMaterials = List.copyOf(resolvedMaterials); }
    }

    record PersistentValue(String key, PersistentType type, JsonElement value) {
        PersistentValue {
            value = value.deepCopy();
        }

        @Override public JsonElement value() { return value.deepCopy(); }
    }
    enum PersistentType {
        BYTE, SHORT, INTEGER, LONG, FLOAT, DOUBLE, STRING, BYTE_ARRAY, INTEGER_ARRAY, LONG_ARRAY, UUID
    }

    /** One server may register at most this many owned recipes across every active item. */
    static final int MAX_ACTIVE_RECIPES = 128;

    static Map<String, RecipeDefinition> recipesFrom(List<ItemWithRecipes> sources) {
        Map<String, RecipeDefinition> recipes = new TreeMap<>();
        for (ItemWithRecipes source : sources) {
            for (RecipeDefinition recipe : source.recipes()) {
                if (!source.item().key().equals(recipe.resultItemKey())) {
                    throw new IllegalArgumentException("recipe result does not match owning item: " + recipe.key());
                }
                if (recipes.putIfAbsent(recipe.key(), recipe) != null) {
                    throw new IllegalArgumentException("duplicate recipe key: " + recipe.key());
                }
            }
        }
        if (recipes.size() > MAX_ACTIVE_RECIPES) {
            throw new IllegalArgumentException(
                "active recipe limit exceeded: " + recipes.size() + " > " + MAX_ACTIVE_RECIPES);
        }
        return recipes;
    }

    record ItemWithRecipes(ItemDefinition item, List<RecipeDefinition> recipes) {
        ItemWithRecipes { recipes = List.copyOf(recipes); }
    }
}
