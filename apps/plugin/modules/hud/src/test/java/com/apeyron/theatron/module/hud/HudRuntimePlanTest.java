package com.apeyron.theatron.module.hud;

import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;
import org.mockbukkit.mockbukkit.ServerMock;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

final class HudRuntimePlanTest {
    private static ServerMock server;

    @BeforeAll static void startServer() { server = MockBukkit.mock(); }
    @AfterAll static void stopServer() { MockBukkit.unmock(); }

    @Test
    void selectsAndRendersTheSignedLayoutWithoutLegacyImagesOrYaml() throws Exception {
        HudPlan plan = HudPlanParser.parse(HudPlanParserTest.context(), List.of(HudPlanParserTest.resource()));
        HudPlan.Layout layout = HudRuntime.layout(plan, HudPlan.Display.ACTIONBAR);
        assertNotNull(layout);
        assertEquals("theatron:layout/default", layout.key());

        var player = server.addPlayer("Ada");
        String rendered = PlainTextComponentSerializer.plainText().serialize(
            HudRuntime.render(layout, player, null));

        assertTrue(rendered.contains("\ue000"));
        assertTrue(rendered.contains("20"));
        assertNull(HudRuntime.layout(plan, HudPlan.Display.BOSSBAR));
    }
}
