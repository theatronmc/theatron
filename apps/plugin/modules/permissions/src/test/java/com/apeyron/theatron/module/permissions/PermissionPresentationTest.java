package com.apeyron.theatron.module.permissions;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class PermissionPresentationTest {
    @Test
    void composesOnlyRequiredSeparatorsAroundTheBaseName() {
        var plain = PlainTextComponentSerializer.plainText();
        assertEquals("[Admin] Alex ★", plain.serialize(new PermissionPresentation(
            Component.text("[Admin]"), Component.text("★")).decorate(Component.text("Alex"))));
        assertEquals("Alex", plain.serialize(PermissionPresentation.empty().decorate(Component.text("Alex"))));
    }
}
