package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.hud.HudProvider;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class HudModuleStatusTest {
    @Test
    void statusDetailIsEnglishWhenForwardedByTheHudCommand() throws Exception {
        HudModule module = new HudModule();
        var method = HudModule.class.getDeclaredMethod("provider");
        method.setAccessible(true);
        HudProvider provider = (HudProvider) method.invoke(module);

        assertEquals("Signed runtime ready", provider.status().detail());
    }
}
