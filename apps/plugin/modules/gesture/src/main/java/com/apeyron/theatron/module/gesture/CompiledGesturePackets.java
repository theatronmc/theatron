package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import com.github.retrooper.packetevents.PacketEvents;
import com.github.retrooper.packetevents.event.PacketListenerAbstract;
import com.github.retrooper.packetevents.protocol.color.Color;
import com.github.retrooper.packetevents.protocol.component.ComponentTypes;
import com.github.retrooper.packetevents.protocol.component.builtin.item.ItemCustomModelData;
import com.github.retrooper.packetevents.protocol.component.builtin.item.ItemModel;
import com.github.retrooper.packetevents.protocol.entity.data.EntityData;
import com.github.retrooper.packetevents.protocol.entity.data.EntityDataTypes;
import com.github.retrooper.packetevents.protocol.entity.type.EntityTypes;
import com.github.retrooper.packetevents.protocol.item.ItemStack;
import com.github.retrooper.packetevents.protocol.item.type.ItemTypes;
import com.github.retrooper.packetevents.protocol.player.ClientVersion;
import com.github.retrooper.packetevents.protocol.player.EquipmentSlot;
import com.github.retrooper.packetevents.resources.ResourceLocation;
import com.github.retrooper.packetevents.util.Quaternion4f;
import com.github.retrooper.packetevents.util.Vector3d;
import com.github.retrooper.packetevents.util.Vector3f;
import com.github.retrooper.packetevents.wrapper.PacketWrapper;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerBundle;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerDestroyEntities;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerEntityMetadata;
import com.github.retrooper.packetevents.wrapper.play.server.WrapperPlayServerSpawnEntity;
import io.github.retrooper.packetevents.util.SpigotConversionUtil;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.WeakHashMap;
import org.bukkit.Bukkit;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;

abstract class CompiledGesturePackets implements GestureRenderTransport, AutoCloseable {
    /** One display per rig bone (the root is never spawned), then the right-hand and left-hand items (ADR-0112). */
    static final int RIGHT_HAND = CompiledGesture.BONES.size();
    static final int LEFT_HAND = RIGHT_HAND + 1;
    static final int DISPLAYS = LEFT_HAND + 1;
    private static final int RIGHT_LOWER_ARM = CompiledGesture.BONES.indexOf("right_lower_arm");
    private static final int LEFT_LOWER_ARM = CompiledGesture.BONES.indexOf("left_lower_arm");
    /**
     * A held item sits below the elbow, laid along the hand, where BetterModel's player rig puts its
     * item bones: 0.625 px outward and 5.625 px down the lower arm, turned a quarter about X. The
     * rig faces the other way from BetterModel's, so its -90° becomes +90° here.
     */
    private static final double HAND_OFFSET_X = 0.625 / 16;
    private static final double HAND_OFFSET_Y = -5.625 / 16;
    private static final double HAND_PITCH = Math.toRadians(90);
    private static final byte FIXED = 8;
    private static final byte THIRD_PERSON_LEFT_HAND = 1;
    private static final byte THIRD_PERSON_RIGHT_HAND = 2;
    private final ProjectionLeases leases = new ProjectionLeases();
    /**
     * Each dressed bone's item, built once and reused by every viewer's spawn and by any session that
     * takes the same dressed skin over: an item carries hundreds of tints, too many to rebuild per
     * viewer on the main thread. {@link SkinIndex.Dressed} compares its arrays by identity, so an
     * entry is one dressing, and the weak keys keep it only while some session holds that skin.
     */
    private final Map<SkinIndex.Dressed, ItemStack> boneItems = new WeakHashMap<>();
    abstract String target();
    abstract ClientVersion protocol();
    abstract PacketListenerAbstract listener();
    /** Masks the base entity for the viewer and mounts {@code mounted} displays on it. */
    abstract List<PacketWrapper<?>> mask(ProjectionKey key, RenderTarget target, int[] mounted);
    abstract List<PacketWrapper<?>> restore(ProjectionKey key);
    /** The masked entity's equipment, emptied again for the viewer. */
    abstract List<PacketWrapper<?>> remask(ProjectionKey key);
    abstract void retired(ProjectionKey key);
    abstract void send(UUID viewer, List<PacketWrapper<?>> packets);
    abstract int nextEntityId(RenderTarget target);

    final void register() { PacketEvents.getAPI().getEventManager().registerListener(listener()); }
    @Override public final void close() { PacketEvents.getAPI().getEventManager().unregisterListener(listener()); }

    @Override public final void disconnect(UUID viewer) {
        var player = Bukkit.getPlayer(viewer);
        if (player != null && player.isOnline()) player.kick(net.kyori.adventure.text.Component.text(
            "Theatron reset visual state. Please reconnect."));
        if (player != null && player.isOnline()) throw new IllegalStateException("Gesture viewer disconnect remains unconfirmed");
    }

    @Override public final CompiledProjection allocate(ProjectionKey key, RenderTarget target) {
        int[] ids = new int[DISPLAYS];
        for (int i = 0; i < ids.length; i++) {
            ids[i] = nextEntityId(target);
            if (ids[i] <= 0) throw new IllegalStateException("Invalid global entity id");
            for (int j = 0; j < i; j++) if (ids[i] == ids[j]) throw new IllegalStateException("Duplicate global entity id");
        }
        return leases.claim(key, target, ids);
    }

    /**
     * Spawns the displays at the target and mounts them on it, so the client carries them wherever
     * the target walks, jumps or rides, with no teleport from the server (ADR-0112).
     */
    @Override public final void spawn(CompiledProjection projection, RenderTarget target, List<SkinIndex.Dressed> skin, double[] pose) {
        leases.validate(projection, target);
        if (projection.spawned) throw new IllegalStateException("Projection already spawned");
        if (skin.size() != CompiledGesture.BONES.size() - 1) throw new IllegalArgumentException("Gesture skin must dress every visible bone");
        projection.spawned = true;
        var held = held(target);
        var anchor = target.anchor();
        var packets = new ArrayList<PacketWrapper<?>>(2 * DISPLAYS + 4);
        for (int i = 1; i < projection.ids.length; i++) {
            int id = projection.ids[i];
            packets.add(new WrapperPlayServerSpawnEntity(id, Optional.of(UUID.randomUUID()), EntityTypes.ITEM_DISPLAY,
                new Vector3d(anchor.x(), anchor.y(), anchor.z()), 0, 0, 0, 0, Optional.empty()));
            var values = transform(pose, i, target);
            values.add(new EntityData<>(15, EntityDataTypes.BYTE, (byte) 0));
            values.add(new EntityData<>(17, EntityDataTypes.FLOAT, 1f));
            values.add(new EntityData<>(18, EntityDataTypes.FLOAT, 0f));
            values.add(new EntityData<>(19, EntityDataTypes.FLOAT, 0f));
            values.add(new EntityData<>(20, EntityDataTypes.FLOAT, 0f));
            values.add(new EntityData<>(21, EntityDataTypes.FLOAT, 0f));
            values.add(new EntityData<>(23, EntityDataTypes.ITEMSTACK, i < RIGHT_HAND ? boneItems.computeIfAbsent(skin.get(i - 1), this::boneItem) : handItem(held, target, i)));
            values.add(new EntityData<>(24, EntityDataTypes.BYTE,
                i == RIGHT_HAND ? THIRD_PERSON_RIGHT_HAND : i == LEFT_HAND ? THIRD_PERSON_LEFT_HAND : FIXED));
            values.sort(java.util.Comparator.comparingInt(EntityData::getIndex));
            packets.add(new WrapperPlayServerEntityMetadata(id, values));
        }
        packets.addAll(mask(projection.key, target, Arrays.copyOfRange(projection.ids, 1, projection.ids.length)));
        send(projection.key.viewerId(), bundle(packets));
        projection.record(target, pose);
    }

    @Override public final void pose(CompiledProjection projection, RenderTarget target, double[] pose) {
        leases.validate(projection, target);
        if (!projection.spawned) throw new IllegalStateException("Projection is not spawned");
        var packets = new ArrayList<PacketWrapper<?>>();
        boolean body = target.metadata().scale() != projection.scale
            || target.bodyOrientation().bodyYaw() != projection.yaw
            || passengerHeight(target) != projection.attachment;
        for (int i = 1; i < projection.ids.length; i++) {
            int bone = boneOf(i);
            boolean changed = body;
            for (int c = 0; c < CompiledGesture.STRIDE && !changed; c++) {
                int index = bone * CompiledGesture.STRIDE + c;
                changed = Math.round(pose[index] * 4096) != projection.quantized[index];
            }
            if (changed) packets.add(new WrapperPlayServerEntityMetadata(projection.ids[i], transform(pose, i, target)));
        }
        if (!target.equipment().equals(projection.equipment)) {
            // An item picked up or swapped mid-Gesture reaches the performer's own client as an
            // inventory update and shows beside the avatar, so the body is masked again, as
            // BetterModel resyncs; the hand displays follow the new items.
            var held = held(target);
            for (int hand : new int[] { RIGHT_HAND, LEFT_HAND }) packets.add(new WrapperPlayServerEntityMetadata(projection.ids[hand],
                List.of(new EntityData<>(23, EntityDataTypes.ITEMSTACK, handItem(held, target, hand)))));
            packets.addAll(remask(projection.key));
        }
        if (!packets.isEmpty()) send(projection.key.viewerId(), bundle(packets));
        projection.record(target, pose);
    }

    @Override public final void destroy(CompiledProjection projection, boolean connected) {
        if (!leases.owns(projection)) return;
        if (connected) {
            var packets = new ArrayList<PacketWrapper<?>>(restore(projection.key));
            packets.add(new WrapperPlayServerDestroyEntities(projection.ids));
            send(projection.key.viewerId(), bundle(packets));
            // A performer's own client applied the equipment mask to its inventory; only the server's
            // full inventory can put every slot back, whatever the player moved meanwhile.
            if (projection.key.subjectId().equals(projection.key.viewerId())) resyncInventory(projection.key.viewerId());
        }
        retired(projection.key);
        leases.release(projection);
    }

    /**
     * Vanilla draws every player body, Citizens NPCs included, at 15/16 of the model's 16-unit
     * box (PlayerRenderer scale 0.9375). The projected rig must shrink the same way or it
     * stands visibly taller than the body it replaces (owner rehearsal, 2026-09-11).
     */
    static final double VANILLA_PLAYER_MODEL_SCALE = 0.9375;

    static double renderScale(RenderTarget target) {
        return target.metadata().scale() * VANILLA_PLAYER_MODEL_SCALE;
    }

    /**
     * Where a mounted display rides: a player's passenger point is the top of its bounding box for
     * the current pose, scaled with the entity. Bones are placed relative to the feet, so their
     * translation subtracts it; sneaking lowers it and the next pose follows.
     */
    static double passengerHeight(RenderTarget target) {
        double height = switch (target.metadata().pose()) {
            case "SNEAKING" -> 1.5;
            case "SWIMMING", "FALL_FLYING", "SPIN_ATTACK" -> 0.6;
            case "SLEEPING", "DYING" -> 0.2;
            default -> 1.8;
        };
        return height * target.metadata().scale();
    }

    private static int boneOf(int display) {
        return display == RIGHT_HAND ? RIGHT_LOWER_ARM : display == LEFT_HAND ? LEFT_LOWER_ARM : display;
    }

    /**
     * Verified against the 1.21.4 client bytecode (owner rehearsal, 2026-09-11):
     * DisplayRenderer.calculateOrientation turns a FIXED display by rotationYXZ(-yaw, pitch, 0)
     * and then applies the whole transformation, and ItemDisplayRenderer.renderInner turns the
     * item model itself by 180 degrees about +Y before drawing it. The compiler therefore emits
     * the skin geometry already turned half a circle (front on -Z, face texture on north) so the
     * client's turn cancels it, and the pose is used untouched: entity yaw stays 0 and the
     * body yaw is applied here to the bone offset and rotation, so the offset is not
     * rotated a second time by the entity yaw. A hand item follows its lower arm.
     */
    private static ArrayList<EntityData<?>> transform(double[] pose, int display, RenderTarget target) {
        double scale = renderScale(target);
        int o = boneOf(display) * CompiledGesture.STRIDE;
        double px = pose[o], py = pose[o + 1], pz = pose[o + 2];
        double qx = pose[o + 3], qy = pose[o + 4], qz = pose[o + 5], qw = pose[o + 6];
        double sx = pose[o + 7], sy = pose[o + 8], sz = pose[o + 9];
        if (display >= RIGHT_HAND) {
            double ox = display == RIGHT_HAND ? -HAND_OFFSET_X : HAND_OFFSET_X, oy = HAND_OFFSET_Y;
            // v + 2w(q×v) + 2q×(q×v): the rotation the evaluator composes bones with, for v = (ox, oy, 0).
            double tx = -2 * qz * oy, ty = 2 * qz * ox, tz = 2 * (qx * oy - qy * ox);
            px += ox + qw * tx + qy * tz - qz * ty;
            py += oy + qw * ty + qz * tx - qx * tz;
            pz += qw * tz + qx * ty - qy * tx;
            double hx = Math.sin(HAND_PITCH / 2), hw = Math.cos(HAND_PITCH / 2);
            double nx = qw * hx + qx * hw, ny = qy * hw + qz * hx, nz = qz * hw - qy * hx, nw = qw * hw - qx * hx;
            qx = nx; qy = ny; qz = nz; qw = nw;
            sx = sy = sz = 1;
        }
        double tx = px * scale, ty = py * scale - passengerHeight(target), tz = pz * scale;
        double angle = -Math.toRadians(target.bodyOrientation().bodyYaw());
        double sin = Math.sin(angle), cos = Math.cos(angle);
        float rx = (float) (tx * cos + tz * sin), rz = (float) (-tx * sin + tz * cos);
        double hy = Math.sin(angle / 2), hw = Math.cos(angle / 2);
        float ox = (float) (hw * qx + hy * qz);
        float oy = (float) (hw * qy + hy * qw);
        float oz = (float) (hw * qz - hy * qx);
        float ow = (float) (hw * qw - hy * qy);
        var values = new ArrayList<EntityData<?>>(16);
        values.add(new EntityData<>(8, EntityDataTypes.INT, 0));
        values.add(new EntityData<>(9, EntityDataTypes.INT, 2));
        values.add(new EntityData<>(11, EntityDataTypes.VECTOR3F, new Vector3f(rx, (float) ty, rz)));
        values.add(new EntityData<>(12, EntityDataTypes.VECTOR3F,
            new Vector3f((float) (sx * scale), (float) (sy * scale), (float) (sz * scale))));
        values.add(new EntityData<>(13, EntityDataTypes.QUATERNION, new Quaternion4f(ox, oy, oz, ow)));
        values.add(new EntityData<>(14, EntityDataTypes.QUATERNION, new Quaternion4f(0, 0, 0, 1)));
        return values;
    }

    /** A pixel-model bone item tinted with the target's skin: one color per tint, one alpha class per overlay pixel. */
    private ItemStack boneItem(SkinIndex.Dressed dressed) {
        var colors = new ArrayList<Color>(dressed.colors().length);
        for (int color : dressed.colors()) colors.add(new Color(color));
        var floats = new ArrayList<Float>(dressed.floats().length);
        for (float value : dressed.floats()) floats.add(value);
        return ItemStack.builder().type(ItemTypes.PAPER).amount(1).version(protocol())
            .component(ComponentTypes.ITEM_MODEL, new ItemModel(new ResourceLocation(dressed.itemModel())))
            .component(ComponentTypes.CUSTOM_MODEL_DATA_LISTS, new ItemCustomModelData(floats, List.of(), List.of(), colors))
            .build();
    }

    /** Resends a performer's whole inventory from the server; tests replace this Bukkit call. */
    void resyncInventory(UUID viewer) {
        var player = Bukkit.getPlayer(viewer);
        if (player != null && player.isOnline()) player.updateInventory();
    }

    /** The target's items as the server holds them now; tests replace this Bukkit read. */
    Map<EquipmentSlot, ItemStack> held(RenderTarget target) { return equipment(target); }

    /** The item in the target's right or left hand, following which hand is its main hand. */
    private static ItemStack handItem(Map<EquipmentSlot, ItemStack> held, RenderTarget target, int display) {
        boolean rightHanded = target.metadata().mainHand() == RenderTarget.MainHand.RIGHT;
        return held.get((display == RIGHT_HAND) == rightHanded ? EquipmentSlot.MAIN_HAND : EquipmentSlot.OFF_HAND);
    }

    static Map<Integer, EntityData<?>> metadata(RenderTarget target) {
        var entity = Bukkit.getEntity(target.entityId());
        if (entity == null || entity.getEntityId() != target.entityNetworkId()) throw new IllegalStateException("Stale NPC");
        Map<Integer, EntityData<?>> result = new HashMap<>();
        for (var value : SpigotConversionUtil.getEntityMetadata(entity)) result.put(value.getIndex(), value);
        return result;
    }

    static Map<EquipmentSlot, ItemStack> equipment(RenderTarget target) {
        var entity = Bukkit.getEntity(target.entityId());
        if (!(entity instanceof LivingEntity living) || entity.getEntityId() != target.entityNetworkId())
            throw new IllegalStateException("Stale NPC");
        var source = living.getEquipment();
        if (source == null) throw new IllegalStateException("NPC equipment unavailable");
        var result = new EnumMap<EquipmentSlot, ItemStack>(EquipmentSlot.class);
        result.put(EquipmentSlot.MAIN_HAND, SpigotConversionUtil.fromBukkitItemStack(source.getItemInMainHand()));
        result.put(EquipmentSlot.OFF_HAND, SpigotConversionUtil.fromBukkitItemStack(source.getItemInOffHand()));
        result.put(EquipmentSlot.BOOTS, SpigotConversionUtil.fromBukkitItemStack(source.getBoots()));
        result.put(EquipmentSlot.LEGGINGS, SpigotConversionUtil.fromBukkitItemStack(source.getLeggings()));
        result.put(EquipmentSlot.CHEST_PLATE, SpigotConversionUtil.fromBukkitItemStack(source.getChestplate()));
        result.put(EquipmentSlot.HELMET, SpigotConversionUtil.fromBukkitItemStack(source.getHelmet()));
        return result;
    }

    /** The target's real passengers, which ride beside the mounted displays and come back on restore. */
    static int[] passengers(RenderTarget target) {
        var entity = Bukkit.getEntity(target.entityId());
        if (entity == null || entity.getEntityId() != target.entityNetworkId()) throw new IllegalStateException("Stale NPC");
        return entity.getPassengers().stream().mapToInt(Entity::getEntityId).toArray();
    }

    static List<PacketWrapper<?>> bundle(List<PacketWrapper<?>> body) {
        var packets = new ArrayList<PacketWrapper<?>>(body.size() + 2);
        packets.add(new WrapperPlayServerBundle());
        packets.addAll(body);
        packets.add(new WrapperPlayServerBundle());
        return packets;
    }

}
