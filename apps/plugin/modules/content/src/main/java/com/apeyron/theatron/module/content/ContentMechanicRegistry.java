package com.apeyron.theatron.module.content;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Prepares focused mechanic lifecycles from typed Content definitions. */
final class ContentMechanicRegistry {
    // theatron:placeable is retired: the runtime contract refuses it, so no handler prepares it. Display placeables already
    // in worlds are removed by the module-scoped BukkitLegacyPlaceableRemover, never by a deployment.
    static final String FURNITURE = "theatron:furniture";
    static final String BACKPACK = "theatron:backpack";
    static final String SOULBOUND = "theatron:soulbound";
    /** Deployment-owned: it only reads this plan's recipes and ends with the generation, like soulbound. */
    static final String SMELTING = "theatron:smelting";
    /**
     * Synthetic handler: owned by the presence of any content item, not by an item capability or by
     * recipes. Every item refuses vanilla substitution by default, so a plan with no recipes of its
     * own still needs the matcher that enforces that at the bench, Crafter, stations and stonecutter.
     */
    static final String RECIPES = "theatron:recipes";
    /** Synthetic handler: owned by the vanilla policy and by protected containers. */
    static final String STATIONS = "theatron:stations";
    static final String EQUIPPED_EFFECTS = "theatron:equipped-effects";
    static final String CHARGES = "theatron:charges";
    static final String REPAIR_ACTION = "theatron:repair-action";
    static final String VANILLA_POLICY = "theatron:vanilla-policy";
    static final String BEDROCK_BREAKING = "theatron:bedrock-breaking";
    /** One qualified class key a Custom Item is classified as. No listener of its own. */
    static final String TOOL_CLASS = ToolClassCapability.ID;
    static final String BLOCK = ContentBlockProfile.ID;
    /**
     * Capabilities no deployment handler prepares. The module-scoped Item runtime applies equipped
     * effects, whose grants must outlive a generation swap, and applies charges and repair actions
     * through interaction admission. The vanilla policy is enforced by the synthetic {@link #STATIONS}
     * and {@link #RECIPES} handlers, which {@code requiredHandlers} adds for it. Bedrock breaking is read
     * from the active plan by the Item runtime's dig listener, which already retires every dig with its
     * generation. Tool class is read the same way, on demand, by the read-only tool identity resolver
     * that break rules consume; nothing needs to run while it is idle. Block profiles are read from the
     * active plan by Content's module-scoped block runtime: placed instances, their journal and the
     * owned-cell guard must outlive every generation, which a deployment handler would close. Furniture
     * profiles are read the same way by the module-scoped furniture runtime, for the same reason; the
     * furniture id carries nothing else (version 1 display furniture is retired). Any other capability id
     * still needs a handler of its own, or the plan is refused.
     */
    static final Set<String> MODULE_OWNED =
        Set.of(EQUIPPED_EFFECTS, CHARGES, REPAIR_ACTION, VANILLA_POLICY, BEDROCK_BREAKING, TOOL_CLASS, BLOCK, FURNITURE);

    private final Map<String, ContentMechanicHandler> handlers;

    ContentMechanicRegistry(List<ContentMechanicHandler> handlers) {
        Map<String, ContentMechanicHandler> indexed = new LinkedHashMap<>();
        for (ContentMechanicHandler handler : handlers) {
            if (indexed.putIfAbsent(handler.id(), handler) != null) {
                throw new IllegalArgumentException("duplicate content mechanic handler: " + handler.id());
            }
        }
        this.handlers = Map.copyOf(indexed);
    }

    PreparedContentMechanics prepare(ContentPlan plan) throws Exception {
        Set<String> required = requiredHandlers(plan);
        List<PreparedMechanicHandler> prepared = new ArrayList<>();
        for (String id : required.stream().sorted().toList()) {
            ContentMechanicHandler handler = handlers.get(id);
            if (handler == null) throw new IllegalArgumentException("missing content mechanic handler: " + id);
            prepared.add(handler.prepare(plan));
        }
        return new PreparedContentMechanics(prepared);
    }

    private static Set<String> requiredHandlers(ContentPlan plan) {
        Set<String> required = new HashSet<>();
        for (ContentPlan.ItemDefinition item : plan.items().values()) {
            for (ContentPlan.CapabilityDefinition capability : item.capabilities())
                if (!MODULE_OWNED.contains(capability.id())) required.add(capability.id());
        }
        if (!plan.items().isEmpty()) required.add(RECIPES);
        if (plan.items().values().stream().anyMatch(item ->
            item.capability(ContentPlan.VanillaPolicyCapability.class).isPresent()
                || item.holdsProtectedState())) {
            required.add(STATIONS);
        }
        return Set.copyOf(required);
    }

    static List<ContentMechanicHandler> standardHandlers(MechanicPlatform platform) {
        return List.of(
            new BackpackMechanicHandler(platform),
            new RecipeMatchingHandler(platform),
            new StationPolicyHandler(platform),
            new SoulboundMechanicHandler(platform),
            new SmeltingMechanicHandler(platform));
    }

    static final class PreparedContentMechanics implements AutoCloseable {
        private final List<PreparedMechanicHandler> prepared;
        private final List<PreparedMechanicHandler> compensationEligible = new ArrayList<>();
        private boolean closeRequested;
        private boolean closed;

        PreparedContentMechanics(List<PreparedMechanicHandler> prepared) {
            this.prepared = List.copyOf(prepared);
        }

        void apply() throws Exception {
            if (closed || closeRequested) throw new IllegalStateException("mechanic runtime is closed");
            if (!compensationEligible.isEmpty()) throw new IllegalStateException("mechanics are already applied");
            try {
                for (PreparedMechanicHandler handler : prepared) {
                    compensationEligible.add(handler);
                    handler.apply();
                }
            } catch (Exception error) {
                try {
                    close();
                } catch (Exception compensation) {
                    error.addSuppressed(compensation);
                }
                throw error;
            }
        }

        @Override
        public void close() throws Exception {
            if (closed) return;
            closeRequested = true;
            Exception failure = null;
            for (int index = compensationEligible.size() - 1; index >= 0; index--) {
                try {
                    compensationEligible.get(index).close();
                    compensationEligible.remove(index);
                } catch (Exception error) {
                    if (failure == null) failure = new Exception("content mechanic cleanup failed");
                    failure.addSuppressed(error);
                }
            }
            closed = compensationEligible.isEmpty();
            if (failure != null) throw failure;
        }
    }

    interface ContentMechanicHandler {
        String id();
        PreparedMechanicHandler prepare(ContentPlan plan) throws Exception;
    }

    interface PreparedMechanicHandler extends AutoCloseable {
        void apply() throws Exception;
        @Override void close() throws Exception;
    }

    interface MechanicPlatform {
        PreparedMechanicHandler prepare(String handlerId, ContentPlan plan) throws Exception;
    }

    private abstract static class PlatformHandler implements ContentMechanicHandler {
        private final String id;
        private final MechanicPlatform platform;

        PlatformHandler(String id, MechanicPlatform platform) {
            this.id = id;
            this.platform = platform;
        }

        @Override public String id() { return id; }

        @Override
        public PreparedMechanicHandler prepare(ContentPlan plan) throws Exception {
            return platform.prepare(id, plan);
        }
    }

    private static final class BackpackMechanicHandler extends PlatformHandler {
        BackpackMechanicHandler(MechanicPlatform platform) { super(BACKPACK, platform); }
    }
    private static final class RecipeMatchingHandler extends PlatformHandler {
        RecipeMatchingHandler(MechanicPlatform platform) { super(RECIPES, platform); }
    }
    private static final class StationPolicyHandler extends PlatformHandler {
        StationPolicyHandler(MechanicPlatform platform) { super(STATIONS, platform); }
    }
    private static final class SoulboundMechanicHandler extends PlatformHandler {
        SoulboundMechanicHandler(MechanicPlatform platform) { super(SOULBOUND, platform); }
    }
    private static final class SmeltingMechanicHandler extends PlatformHandler {
        SmeltingMechanicHandler(MechanicPlatform platform) { super(SMELTING, platform); }
    }
}
