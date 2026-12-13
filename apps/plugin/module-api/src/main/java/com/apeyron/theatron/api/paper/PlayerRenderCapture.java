package com.apeyron.theatron.api.paper;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.Base64;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.gson.GsonComponentSerializer;
import org.bukkit.Location;
import org.bukkit.attribute.Attribute;
import org.bukkit.attribute.AttributeInstance;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;

/**
 * The one render-state capture of a live player-shaped entity (ADR-0112), shared by the NPC
 * render targets and Player Gestures so the two cannot drift. Entity-safe reads only; call it on
 * the main thread.
 *
 * <p>It lives outside {@code api.gesture} on purpose: the Gesture contract is portable and must not
 * name a Bukkit type ({@code checkModuleBoundaries}). This is the Paper adapter that maps a live
 * entity into that contract, and it stays in {@code module-api} because both the NPC module and the
 * Gesture module call it and neither may depend on the other.
 */
public final class PlayerRenderCapture {
    private PlayerRenderCapture() { }

    /** Maps one entity-safe Paper read into the detached, provider-neutral metadata contract. */
    public static RenderTarget.VisibleMetadata metadata(
        Player player, Set<RenderTarget.SkinLayer> visibleSkinLayers
    ) {
        Entity entity = player;
        return new RenderTarget.VisibleMetadata(
            entity.getFireTicks() > 0 || entity.isVisualFire(),
            entity.isSneaking(),
            player.isSprinting(),
            player.isSwimming(),
            entity.isInvisible(),
            entity.isGlowing(),
            player.isGliding(),
            player.isRiptiding(),
            player.getRemainingAir(),
            scale(player),
            customName(player.customName()),
            player.isCustomNameVisible(),
            player.isSilent(),
            player.hasGravity(),
            player.getPose().name(),
            sleepingPosition(player),
            player.getFreezeTicks(),
            player.hasActiveItem(),
            player.hasActiveItem() ? equipmentSlot(player.getActiveItemHand())
                : RenderTarget.EquipmentSlot.NONE,
            player.getHealth(),
            player.getAbsorptionAmount(),
            player.getDeathScreenScore(),
            player.getArrowsInBody(),
            player.getBeeStingersInBody(),
            player.getMainHand() == org.bukkit.inventory.MainHand.LEFT
                ? RenderTarget.MainHand.LEFT : RenderTarget.MainHand.RIGHT,
            shoulder(player.getShoulderEntityLeft()),
            shoulder(player.getShoulderEntityRight()),
            statusEffects(player),
            visibleSkinLayers);
    }

    /** Every visible slot, empty ones included, serialized so no mutable item crosses the seam. */
    public static Map<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment(LivingEntity living) {
        org.bukkit.inventory.EntityEquipment equipment = living.getEquipment();
        EnumMap<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> snapshot =
            new EnumMap<>(RenderTarget.EquipmentSlot.class);
        snapshot.put(RenderTarget.EquipmentSlot.MAIN_HAND,
            equipmentItem(equipment == null ? null : equipment.getItemInMainHand()));
        snapshot.put(RenderTarget.EquipmentSlot.OFF_HAND,
            equipmentItem(equipment == null ? null : equipment.getItemInOffHand()));
        snapshot.put(RenderTarget.EquipmentSlot.HEAD,
            equipmentItem(equipment == null ? null : equipment.getHelmet()));
        snapshot.put(RenderTarget.EquipmentSlot.CHEST,
            equipmentItem(equipment == null ? null : equipment.getChestplate()));
        snapshot.put(RenderTarget.EquipmentSlot.LEGS,
            equipmentItem(equipment == null ? null : equipment.getLeggings()));
        snapshot.put(RenderTarget.EquipmentSlot.FEET,
            equipmentItem(equipment == null ? null : equipment.getBoots()));
        return snapshot;
    }

    /**
     * The skin a real player's profile wears. Not for Citizens NPCs: Paper validates a profile's name
     * when it copies it, and an NPC's profile name need not be a valid player name, so the NPC module
     * reads its Citizens skin trait instead.
     */
    public static Optional<RenderTarget.SkinTexture> skin(Player player) {
        return player.getPlayerProfile().getProperties().stream()
            .filter(property -> "textures".equals(property.getName())).findFirst()
            .flatMap(property -> RenderTarget.SkinTexture.fromProperty(property.getValue()));
    }

    private static RenderTarget.EquipmentItem equipmentItem(ItemStack item) {
        if (item == null || item.isEmpty()) return RenderTarget.EquipmentItem.empty();
        return new RenderTarget.EquipmentItem(item.getType().getKey().toString(), item.getAmount(),
            Base64.getEncoder().encodeToString(item.serializeAsBytes()));
    }

    private static double scale(Player player) {
        AttributeInstance scale = player.getAttribute(Attribute.SCALE);
        return scale == null ? 1.0 : scale.getValue();
    }

    private static Optional<RenderTarget.ComponentSnapshot> customName(Component customName) {
        if (customName == null) return Optional.empty();
        return Optional.of(new RenderTarget.ComponentSnapshot(
            GsonComponentSerializer.gson().serialize(customName)));
    }

    private static Optional<RenderTarget.BlockPosition> sleepingPosition(Player player) {
        if (!player.isSleeping()) return Optional.empty();
        Location bed = player.getBedLocation();
        if (bed == null) return Optional.empty();
        return Optional.of(new RenderTarget.BlockPosition(
            bed.getBlockX(), bed.getBlockY(), bed.getBlockZ()));
    }

    private static Optional<RenderTarget.ShoulderEntity> shoulder(Entity entity) {
        if (entity == null) return Optional.empty();
        return Optional.of(new RenderTarget.ShoulderEntity(
            entity.getType().getKey().toString(), entity.getAsString()));
    }

    private static Set<RenderTarget.StatusEffect> statusEffects(Player player) {
        Set<RenderTarget.StatusEffect> effects = new HashSet<>();
        for (org.bukkit.potion.PotionEffect effect : player.getActivePotionEffects()) {
            effects.add(new RenderTarget.StatusEffect(
                effect.getType().getKey().toString(), effect.getAmplifier(), effect.getDuration(),
                effect.isAmbient(), effect.hasParticles(), effect.hasIcon()));
        }
        return effects;
    }

    private static RenderTarget.EquipmentSlot equipmentSlot(org.bukkit.inventory.EquipmentSlot slot) {
        return switch (slot) {
            case HAND -> RenderTarget.EquipmentSlot.MAIN_HAND;
            case OFF_HAND -> RenderTarget.EquipmentSlot.OFF_HAND;
            case HEAD -> RenderTarget.EquipmentSlot.HEAD;
            case CHEST -> RenderTarget.EquipmentSlot.CHEST;
            case LEGS -> RenderTarget.EquipmentSlot.LEGS;
            case FEET -> RenderTarget.EquipmentSlot.FEET;
            default -> RenderTarget.EquipmentSlot.NONE;
        };
    }
}
