package com.apeyron.theatron.module.world;

import com.apeyron.theatron.api.world.EntityTargetShape;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.bukkit.FluidCollisionMode;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.entity.ArmorStand;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.entity.Tameable;
import org.bukkit.util.BoundingBox;
import org.bukkit.util.Vector;

/**
 * The one target selection behind every shaped ability: loaded entities only, never the caster, line
 * of sight from the caster's eye, nearest first, capped. Plain reads with no chunk loads and no events.
 */
final class WorldTargetSelection {
    /** Line-of-sight traces one selection may spend; candidates beyond the nearest 64 are not considered. */
    static final int MAX_TRACES = 64;
    /** A trace that stops this close to its end reached the target's own surface, not a wall. */
    private static final double EDGE = 1e-3;

    private WorldTargetSelection() {}

    static List<LivingEntity> select(Player caster, EntityTargetShape shape, int maxTargets) {
        return select(caster, shape, maxTargets, Optional.empty());
    }

    static List<LivingEntity> select(Player caster, EntityTargetShape shape, int maxTargets, Optional<UUID> excludedTarget) {
        Location eye = caster.getEyeLocation();
        World world = eye.getWorld();
        Vector axis = eye.getDirection();
        if (world == null || !(axis.lengthSquared() > 0)) return List.of();
        axis.normalize();
        Vector origin = eye.toVector();
        double range = shape.range();
        var candidates = new ArrayList<Candidate>();
        // Paper answers from the loaded entity sections only; nothing here loads a chunk.
        for (Entity entity : world.getNearbyEntities(eye, range, range, range,
            entity -> eligible(caster, entity) && excludedTarget.map(id -> !id.equals(entity.getUniqueId())).orElse(true))) {
            var target = (LivingEntity) entity;
            Vector point = nearestToAxis(target.getBoundingBox(), origin, axis, range);
            Vector offset = point.clone().subtract(origin);
            double distance = offset.length();
            if (distance <= range && inside(shape, offset, axis, distance)) candidates.add(new Candidate(target, point, distance));
        }
        candidates.sort(Comparator.comparingDouble(Candidate::distance).thenComparing(candidate -> candidate.target().getUniqueId()));
        var selected = new ArrayList<LivingEntity>();
        for (int index = 0; index < candidates.size() && index < MAX_TRACES && selected.size() < maxTargets; index++) {
            var candidate = candidates.get(index);
            if (visible(world, origin, candidate.point(), candidate.distance())) selected.add(candidate.target());
        }
        return List.copyOf(selected);
    }

    /**
     * Who a shaped ability may strike. Protection is not decided here: every hit raises Paper's damage
     * event, where providers decide. Excluded are targets that cannot be hurt at all, so they never take
     * a slot of the cap, and the caster's own companions: tamed animals, mount and passengers.
     */
    static boolean eligible(Player caster, Entity entity) {
        if (!(entity instanceof LivingEntity target) || target.getUniqueId().equals(caster.getUniqueId())) return false;
        if (!target.isValid() || target.isDead() || target.isInvulnerable() || target instanceof ArmorStand) return false;
        if (target instanceof Player player && (!player.isOnline()
            || player.getGameMode() == GameMode.CREATIVE || player.getGameMode() == GameMode.SPECTATOR)) return false;
        if (target instanceof Tameable pet && pet.isTamed() && caster.getUniqueId().equals(pet.getOwnerUniqueId())) return false;
        return !target.equals(caster.getVehicle()) && !caster.getPassengers().contains(target);
    }

    /** The point of {@code box} nearest the view axis at the depth of the box's centre, within reach. */
    static Vector nearestToAxis(BoundingBox box, Vector origin, Vector axis, double range) {
        double along = Math.max(0, Math.min(range, box.getCenter().subtract(origin).dot(axis)));
        Vector onAxis = origin.clone().add(axis.clone().multiply(along));
        return new Vector(clamp(onAxis.getX(), box.getMinX(), box.getMaxX()),
            clamp(onAxis.getY(), box.getMinY(), box.getMaxY()), clamp(onAxis.getZ(), box.getMinZ(), box.getMaxZ()));
    }

    static boolean inside(EntityTargetShape shape, Vector offset, Vector axis, double distance) {
        if (distance < EDGE) return true;
        double along = offset.dot(axis);
        return switch (shape) {
            case EntityTargetShape.Cone cone -> along / distance >= Math.cos(Math.toRadians(cone.angle() / 2)) - 1e-12;
            case EntityTargetShape.Line line -> along >= 0
                && offset.clone().subtract(axis.clone().multiply(along)).length() <= line.radius() + 1e-12;
        };
    }

    /**
     * Paper's own block ray trace from the eye to {@code point}: fluids and passable blocks (grass, open
     * doors) do not block, solid blocks and glass do. It runs only when every chunk the segment crosses is
     * loaded, so it can never load one; a target seen only through an unloaded chunk is not visible.
     */
    static boolean visible(World world, Vector origin, Vector point, double distance) {
        if (distance < EDGE) return true;
        int minX = block(Math.min(origin.getX(), point.getX())) >> 4, maxX = block(Math.max(origin.getX(), point.getX())) >> 4;
        int minZ = block(Math.min(origin.getZ(), point.getZ())) >> 4, maxZ = block(Math.max(origin.getZ(), point.getZ())) >> 4;
        for (int x = minX; x <= maxX; x++)
            for (int z = minZ; z <= maxZ; z++)
                if (!world.isChunkLoaded(x, z)) return false;
        Vector direction = point.clone().subtract(origin).multiply(1 / distance);
        var hit = world.rayTraceBlocks(origin.toLocation(world), direction, distance, FluidCollisionMode.NEVER, true);
        return hit == null || hit.getHitPosition().distance(origin) >= distance - EDGE;
    }

    private static int block(double coordinate) { return (int) Math.floor(coordinate); }
    private static double clamp(double value, double minimum, double maximum) { return Math.max(minimum, Math.min(maximum, value)); }

    private record Candidate(LivingEntity target, Vector point, double distance) {}
}
