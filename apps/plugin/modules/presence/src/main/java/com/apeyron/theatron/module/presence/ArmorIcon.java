package com.apeyron.theatron.module.presence;

import java.util.Map;
import org.bukkit.Material;
import org.bukkit.inventory.ItemStack;

/**
 * Picks the ONE armour icon the live map draws under a player/NPC head.
 *
 * <p>The map has a single armour slot in its HUD, always drawn as a CHESTPLATE — that shape is the
 * legend for "this is armour", not a claim about which piece is worn. So the icon must appear
 * whenever the entity wears ANY armour, even with the chest slot empty (boots + helmet only), and it
 * must read the strength of the kit: a leather-booted, diamond-helmeted player is "wearing diamond".
 *
 * <p>Only the plugin can decide this — the wire carries one item key, and the web never sees the
 * other three slots. So we scan all four here and return {@code <best-material>_chestplate}, ranked
 * by the material's defensive tier. A worn piece whose material has no chestplate variant (a turtle
 * helmet) does not veto the others; if it is the only armour, we fall back to that piece's own key so
 * the icon is still something the entity actually wears rather than an invented texture.
 */
public final class ArmorIcon {
    private ArmorIcon() {}

    /** Armour material prefixes with a chestplate variant, ranked by defensive tier (higher = stronger). */
    private static final Map<String, Integer> TIER = Map.of(
        "leather", 1,
        "golden", 2,
        "chainmail", 3,
        "iron", 4,
        "diamond", 5,
        "netherite", 6);

    private static final String[] SUFFIXES = {"_helmet", "_chestplate", "_leggings", "_boots"};

    /**
     * The chestplate icon key for the best armour worn across the four slots, or {@code null} when
     * none is worn. Any-order args; nulls/AIR are skipped.
     */
    public static String bestChestplateKey(ItemStack helmet, ItemStack chestplate, ItemStack leggings, ItemStack boots) {
        String bestPrefix = null;
        int bestTier = 0;
        String firstWorn = null; // fallback: a real worn piece when nothing maps to a chestplate tier

        for (ItemStack piece : new ItemStack[] {helmet, chestplate, leggings, boots}) {
            if (piece == null || piece.getType() == Material.AIR) continue;
            String key = piece.getType().getKey().getKey();
            if (firstWorn == null) firstWorn = key;
            String prefix = materialPrefix(key);
            Integer tier = prefix != null ? TIER.get(prefix) : null;
            if (tier != null && tier > bestTier) {
                bestTier = tier;
                bestPrefix = prefix;
            }
        }

        if (bestPrefix != null) return bestPrefix + "_chestplate";
        return firstWorn; // e.g. a lone turtle_helmet — draw what is actually worn
    }

    /** {@code diamond_helmet} → {@code diamond}; a key with no armour suffix → {@code null}. */
    private static String materialPrefix(String key) {
        for (String suffix : SUFFIXES) {
            if (key.endsWith(suffix)) return key.substring(0, key.length() - suffix.length());
        }
        return null;
    }
}
