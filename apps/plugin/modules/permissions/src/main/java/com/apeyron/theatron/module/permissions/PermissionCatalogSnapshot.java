package com.apeyron.theatron.module.permissions;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

/** Compact, immutable search index captured from Bukkit and the active permission provider. */
final class PermissionCatalogSnapshot {
    record RegisteredPermission(
        String node,
        String description,
        String defaultValue,
        Map<String, Boolean> children
    ) {
        RegisteredPermission {
            // Bukkit accepts a plugin.yml child with no value (`children: {node: }`), leaving a
            // null that Map.copyOf rejects. One sloppy plugin must not sink the whole catalog;
            // only the child nodes are read, so keep them as declared.
            var copy = new LinkedHashMap<String, Boolean>(children == null ? Map.of() : children);
            copy.remove(null);
            children = Collections.unmodifiableMap(copy);
        }
    }

    record Item(
        String node,
        List<String> sources,
        String description,
        String defaultValue
    ) {}

    private final List<Item> items;
    private final String revision;

    private PermissionCatalogSnapshot(List<Item> items) {
        this.items = List.copyOf(items);
        this.revision = revisionOf(items);
    }

    static PermissionCatalogSnapshot build(
        Collection<RegisteredPermission> registered,
        Collection<String> providerKnown
    ) {
        TreeMap<String, MutableItem> merged = new TreeMap<>();
        for (RegisteredPermission permission : registered) {
            mergeRegistered(merged, permission);
            for (String child : permission.children().keySet()) {
                if (validNode(child)) {
                    merged.computeIfAbsent(normalize(child), ignored -> new MutableItem(child))
                        .sources.add("bukkit-registered");
                }
            }
        }
        for (String node : providerKnown) {
            if (!validNode(node)) continue;
            merged.computeIfAbsent(normalize(node), ignored -> new MutableItem(node))
                .sources.add("provider-known");
        }
        List<Item> items = merged.values().stream().map(MutableItem::freeze).toList();
        return new PermissionCatalogSnapshot(items);
    }

    List<Item> items() {
        return items;
    }

    int size() {
        return items.size();
    }

    String revision() {
        return revision;
    }

    List<Item> page(int pageIndex, int pageSize) {
        if (pageIndex < 0 || pageSize < 1) return List.of();
        long startLong = (long) pageIndex * pageSize;
        if (startLong >= items.size()) return List.of();
        int start = (int) startLong;
        return items.subList(start, Math.min(items.size(), start + pageSize));
    }

    private static void mergeRegistered(
        Map<String, MutableItem> merged,
        RegisteredPermission permission
    ) {
        if (!validNode(permission.node())) return;
        MutableItem item = merged.computeIfAbsent(
            normalize(permission.node()), ignored -> new MutableItem(permission.node())
        );
        item.node = permission.node();
        item.description = bounded(permission.description(), 500);
        item.defaultValue = bounded(permission.defaultValue(), 32);
        item.sources.add("bukkit-registered");
    }

    private static boolean validNode(String node) {
        return node != null && !node.isBlank() && node.length() <= 200;
    }

    private static String normalize(String node) {
        return node.toLowerCase(Locale.ROOT);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static String bounded(String value, int maxLength) {
        String present = blankToNull(value);
        return present == null || present.length() <= maxLength
            ? present
            : present.substring(0, maxLength);
    }

    private static String revisionOf(List<Item> items) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (Item item : items) {
                update(digest, item.node());
                item.sources().forEach(source -> update(digest, source));
                update(digest, item.description());
                update(digest, item.defaultValue());
            }
            return java.util.HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }

    private static void update(MessageDigest digest, String value) {
        if (value != null) digest.update(value.getBytes(StandardCharsets.UTF_8));
        digest.update((byte) 0);
    }

    private static final class MutableItem {
        private String node;
        private final LinkedHashSet<String> sources = new LinkedHashSet<>();
        private String description;
        private String defaultValue;

        private MutableItem(String node) {
            this.node = node;
        }

        private Item freeze() {
            List<String> orderedSources = new ArrayList<>(sources);
            Collections.sort(orderedSources);
            return new Item(node, List.copyOf(orderedSources), description, defaultValue);
        }
    }
}
