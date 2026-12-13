package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataType;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class StatefulContentFixture {
    private static final NamespacedKey CONTENT_KEY = new NamespacedKey("theatron", "stateful_test_item");

    /** Runs on the calling thread; for tests, which drive events on the thread that owns them. */
    static final MainThread IMMEDIATE = new MainThread() {
        @Override public void execute(Runnable task) { task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { throw new UnsupportedOperationException(); }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
    };

    private StatefulContentFixture() {}

    /**
     * The Item package pins {@code theatron:custom-block-events} (Sprint 134 Ticket 05): a graph test that activates it but
     * roots no custom block interaction provides this, which refuses any subscription.
     */
    static com.apeyron.theatron.api.content.CustomBlockEventsContract unusedCustomBlockEvents() {
        return (kind, item, listener) -> { throw new AssertionError("Unexpected custom block subscription"); };
    }

    /** The Item package also pins {@code theatron:furniture-events}: the same stand-in for graph tests rooting on no furniture. */
    static com.apeyron.theatron.api.content.FurnitureEventsContract unusedFurnitureEvents() {
        return (kind, item, listener) -> { throw new AssertionError("Unexpected furniture subscription"); };
    }

    /**
     * Every standard handler, each doing nothing. For deployment tests that are not about mechanics:
     * any plan with items requires the recipe matcher, so an empty registry would refuse to prepare.
     */
    static ContentMechanicRegistry inertMechanics() {
        return new ContentMechanicRegistry(ContentMechanicRegistry.standardHandlers((id, plan) ->
            new ContentMechanicRegistry.PreparedMechanicHandler() {
                @Override public void apply() {}
                @Override public void close() {}
            }));
    }

    static ContentPlan plan(ContentPlan.CapabilityDefinition capability) throws Exception {
        ContentPlan source = ContentRuntimeFixture.plan();
        ContentPlan.ItemDefinition original = source.items().get("theatron:lightning_sword");
        ContentPlan.ItemDefinition item = new ContentPlan.ItemDefinition(
            original.key(), original.carrierMaterial(), original.presentation(), original.components(),
            List.of(capability), original.persistentData());
        return new ContentPlan(source.presentationInputHash(), Map.of(item.key(), item), Map.of());
    }

    static ContentItemFactory items() {
        return new ContentItemFactory() {
            @Override
            public ItemStack create(ContentPlan.ItemDefinition definition, int amount) {
                ItemStack stack = new ItemStack(Material.PAPER, amount);
                var metadata = stack.getItemMeta();
                metadata.getPersistentDataContainer().set(
                    CONTENT_KEY, PersistentDataType.STRING, definition.key());
                stack.setItemMeta(metadata);
                return stack;
            }

            @Override
            public String itemKey(ItemStack stack) {
                return stack == null || !stack.hasItemMeta() ? null
                    : stack.getItemMeta().getPersistentDataContainer().get(
                        CONTENT_KEY, PersistentDataType.STRING);
            }

            /** MockBukkit has no custom_model_data component: the open model is kept where {@link #showsStorageOpen} reads it. */
            @Override
            public ItemStack furnitureDisplay(ItemStack shown, boolean storageOpen) {
                if (showsStorageOpen(shown) == storageOpen) return shown;
                ItemStack changed = shown.clone();
                var metadata = changed.getItemMeta();
                if (storageOpen) metadata.getPersistentDataContainer().set(SHOWN_OPEN_KEY, PersistentDataType.BOOLEAN, true);
                else metadata.getPersistentDataContainer().remove(SHOWN_OPEN_KEY);
                changed.setItemMeta(metadata);
                return changed;
            }
        };
    }

    private static final NamespacedKey SHOWN_OPEN_KEY = new NamespacedKey("theatron", "stateful_test_storage_open");

    /** Whether {@link #items()} put the storage-open model on a display item. */
    static boolean showsStorageOpen(ItemStack stack) {
        return stack != null && stack.hasItemMeta()
            && stack.getItemMeta().getPersistentDataContainer().has(SHOWN_OPEN_KEY, PersistentDataType.BOOLEAN);
    }

    /** Real target factory and metadata, except MockBukkit's unsupported presentation-only setter. */
    static ContentItemFactory paperItems() {
        return new PaperContentItemFactory(material -> {
            var stack = org.mockito.Mockito.spy(new ItemStack(material));
            var metadata = org.mockito.Mockito.spy(stack.getItemMeta());
            org.mockito.Mockito.doNothing().when(metadata).setItemModel(org.mockito.Mockito.any());
            org.mockito.Mockito.doReturn(metadata).when(stack).getItemMeta();
            return stack;
        });
    }

    static final class MemoryBackpackStore implements ContentBackpackStateStore {
        private final Map<UUID, BackpackState> values = new HashMap<>();
        private final Map<UUID, Long> revisions = new HashMap<>();
        private final java.util.Set<UUID> quarantined = new java.util.HashSet<>();

        @Override
        public BackpackState load(UUID backpackId) {
            if (quarantined.contains(backpackId)) throw new ContentBackpackConflict(backpackId);
            BackpackState state = values.get(backpackId);
            return state == null ? null : new BackpackState(
                state.itemKey(), cloneContents(state.contents()), state.revision(), state.rows());
        }

        @Override
        public long save(UUID backpackId, String itemKey, ItemStack[] contents, int rows) {
            return commit(backpackId, itemKey, contents, rows);
        }

        @Override
        public void quarantineConflict(UUID backpackId, String context) {
            quarantined.add(backpackId);
        }

        private final Map<UUID, Long> markers = new HashMap<>();
        private final Map<UUID, Long> clearedAt = new HashMap<>();
        boolean failMarkers;

        @Override
        public java.util.concurrent.CompletionStage<Void> markDirty(UUID backpackId, String itemKey, UUID viewer,
                                                                    long admittedRevision) {
            if (failMarkers) {
                return java.util.concurrent.CompletableFuture.failedFuture(new java.io.IOException("marker write failed"));
            }
            markers.put(backpackId, admittedRevision);
            return java.util.concurrent.CompletableFuture.completedFuture(null);
        }

        @Override
        public void clearDirtyWhenDurable(UUID backpackId, long closingRevision) {
            clearedAt.put(backpackId, closingRevision);
            markers.remove(backpackId);
        }

        @Override
        public void abandonDirty(UUID backpackId) {
            markers.remove(backpackId);
        }

        boolean dirty(UUID backpackId) {
            return markers.containsKey(backpackId);
        }

        Long clearedAt(UUID backpackId) {
            return clearedAt.get(backpackId);
        }

        boolean quarantined(UUID backpackId) {
            return quarantined.contains(backpackId);
        }

        private long commit(UUID backpackId, String itemKey, ItemStack[] contents, int rows) {
            if (quarantined.contains(backpackId)) throw new ContentBackpackConflict(backpackId);
            BackpackState previous = values.get(backpackId);
            int granted = rows > 0 ? rows : previous == null ? 0 : previous.rows();
            long revision = revisions.merge(backpackId, 1L, Long::sum);
            values.put(backpackId, new BackpackState(itemKey, cloneContents(contents), revision, granted));
            return revision;
        }

        private static ItemStack[] cloneContents(ItemStack[] source) {
            if (source == null) return new ItemStack[0];
            ItemStack[] copy = new ItemStack[source.length];
            for (int index = 0; index < source.length; index++) {
                copy[index] = source[index] == null ? null : source[index].clone();
            }
            return copy;
        }
    }
}
