package com.apeyron.theatron.module.permissions;

import net.kyori.adventure.text.Component;

/** Tracks whether Theatron still owns the TAB value it last applied. */
record PermissionTabOwnership(Component base, Component applied, boolean relinquished) {
    static PermissionTabOwnership capture(Component current) {
        return new PermissionTabOwnership(current, null, false);
    }

    PermissionTabOwnership refresh(Component current, PermissionPresentation presentation) {
        if (relinquished) return this;
        if (applied != null && !applied.equals(current)) {
            return new PermissionTabOwnership(current, null, true);
        }
        return new PermissionTabOwnership(base, presentation.decorate(base), false);
    }

    boolean owns(Component current) {
        return !relinquished && applied != null && applied.equals(current);
    }
}
