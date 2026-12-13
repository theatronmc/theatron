package com.apeyron.theatron.module.permissions;

import net.kyori.adventure.text.Component;

/** Detached effective provider result. Empty components mean no metadata at that position. */
record PermissionPresentation(Component prefix, Component suffix) {
    static PermissionPresentation empty() { return new PermissionPresentation(Component.empty(), Component.empty()); }
    boolean isEmpty() { return prefix.equals(Component.empty()) && suffix.equals(Component.empty()); }

    Component decorate(Component base) {
        Component output = Component.empty();
        if (!prefix.equals(Component.empty())) output = output.append(prefix).append(Component.space());
        output = output.append(base);
        if (!suffix.equals(Component.empty())) output = output.append(Component.space()).append(suffix);
        return output;
    }
}
