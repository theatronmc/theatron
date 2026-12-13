package com.apeyron.theatron.module.economy;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;

/** Entry point for the economy module jar. */
public final class EconomyModule implements TheatronModule {
    private ModuleContext context;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        context.logger().info("Theatron module enabled: economy");
    }

    @Override
    public void onDisable() {
        context.logger().info("Theatron module disabled: economy");
    }
}
