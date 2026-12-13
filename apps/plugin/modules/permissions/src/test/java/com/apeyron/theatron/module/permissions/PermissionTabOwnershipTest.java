package com.apeyron.theatron.module.permissions;

import net.kyori.adventure.text.Component;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

final class PermissionTabOwnershipTest {
    @Test
    void relinquishesTheSurfaceAfterAnExternalFormatterTakesOver() {
        Component base = Component.text("Alex");
        PermissionPresentation presentation = new PermissionPresentation(Component.text("[Admin]"), Component.empty());
        PermissionTabOwnership applied = PermissionTabOwnership.capture(base).refresh(base, presentation);
        assertTrue(applied.owns(applied.applied()));

        Component external = Component.text("Nickname");
        PermissionTabOwnership relinquished = applied.refresh(external, presentation);
        assertTrue(relinquished.relinquished());
        assertNull(relinquished.applied());
        assertFalse(relinquished.owns(external));
        assertSame(relinquished, relinquished.refresh(external, presentation));
    }

    @Test
    void refreshesAndRestoresOnlyWhileTheatronStillOwnsTheValue() {
        Component base = Component.text("Alex");
        PermissionTabOwnership first = PermissionTabOwnership.capture(base).refresh(
            base, new PermissionPresentation(Component.text("[Admin]"), Component.empty()));
        PermissionTabOwnership second = first.refresh(
            first.applied(), new PermissionPresentation(Component.text("[Owner]"), Component.empty()));

        assertEquals(base, second.base());
        assertTrue(second.owns(second.applied()));
        assertFalse(second.owns(Component.text("Other")));
    }
}
