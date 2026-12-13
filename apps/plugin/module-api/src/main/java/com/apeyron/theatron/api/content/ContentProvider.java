package com.apeyron.theatron.api.content;

import com.apeyron.theatron.api.Capability;
import java.util.Set;
import org.bukkit.inventory.ItemStack;

/** Public namespaced item surface supplied by the optional {@code content} module. */
public interface ContentProvider {
    Capability<ContentProvider> CAPABILITY = new Capability<>("content:items", ContentProvider.class);

    Set<String> itemKeys();
    ItemStack createItem(String key, int amount);
    String itemKey(ItemStack stack);

    /** Identity of the immutable deployment currently projected by this provider. */
    default String activeDeploymentId() { return null; }
}
