package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.runtime.RuntimePublicationGate;
import org.bukkit.inventory.ItemStack;

import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

/** Lock-free read projection of the single active immutable Content plan. */
final class ActiveContentRuntime implements ContentProvider, AutoCloseable {
    private final ContentItemFactory itemFactory;
    private final AtomicReference<Generation> active;

    ActiveContentRuntime(ContentItemFactory itemFactory, ContentPlan initial) {
        this.itemFactory = Objects.requireNonNull(itemFactory, "item factory");
        this.active = new AtomicReference<>(new Generation(Objects.requireNonNull(initial, "initial plan")));
    }

    ContentPlan activate(ContentPlan next) {
        return active.getAndSet(new Generation(Objects.requireNonNull(next, "content plan"))).plan();
    }

    ContentPlan snapshot() {
        return generation().plan();
    }

    Generation generation() { return RuntimePublicationGate.read(active::get); }

    /** Identity, not plan equality, distinguishes restoration from revival of retired work. */
    record Generation(ContentPlan plan) {}

    @Override public Set<String> itemKeys() {
        return RuntimePublicationGate.read(() -> active.get().plan().items().keySet());
    }

    @Override
    public ItemStack createItem(String key, int amount) {
        ContentPlan plan = RuntimePublicationGate.read(() -> active.get().plan());
        ContentPlan.ItemDefinition definition = plan.items().get(key);
        if (definition == null) throw new IllegalArgumentException("Unknown Theatron item: " + key);
        return itemFactory.create(plan, definition, Math.max(1, Math.min(amount, 99)));
    }

    @Override
    public String itemKey(ItemStack stack) {
        return itemFactory.itemKey(stack);
    }

    @Override
    public String activeDeploymentId() {
        return RuntimePublicationGate.read(() -> active.get().plan().acquiredDeploymentId());
    }

    @Override
    public void close() {
        ContentPlan current = active.get().plan();
        active.set(new Generation(ContentPlan.empty(current.acquiredDeploymentId(), current.presentationInputHash())));
    }
}
