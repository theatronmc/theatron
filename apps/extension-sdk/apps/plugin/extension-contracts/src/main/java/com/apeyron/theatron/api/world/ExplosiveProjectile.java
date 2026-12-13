package com.apeyron.theatron.api.world;

/**
 * The explosive projectiles an Item ability may fire (Sprint 133 Ticket 10): vanilla's large fireball
 * and the wither's skulls. Each carries the vanilla rule World applies where it lands.
 */
public enum ExplosiveProjectile {
    FIREBALL(6), WITHER_SKULL(8), CHARGED_WITHER_SKULL(8);

    private final double impactDamage;

    ExplosiveProjectile(double impactDamage) { this.impactDamage = impactDamage; }

    /** Vanilla's damage to the entity the projectile strikes directly: 6 for a large fireball, 8 for a skull. */
    public double impactDamage() { return impactDamage; }

    /** A charged skull breaks what the wither breaks: every breakable block resists it as if its resistance were at most 0.8. */
    public boolean charged() { return this == CHARGED_WITHER_SKULL; }
}
