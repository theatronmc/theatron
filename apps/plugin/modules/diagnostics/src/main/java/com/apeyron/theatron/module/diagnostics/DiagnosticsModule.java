package com.apeyron.theatron.module.diagnostics;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.TheatronModule;

/** Entry point for the diagnostics module jar (ADR-0129, ADR-0130). */
public final class DiagnosticsModule implements TheatronModule {
    private ModuleContext context;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        Replies replies = new Replies(
            task -> context.async().execute(task),
            (type, payload) -> context.send(type, payload),
            context.logger());
        if (!DiagnosticsRequests.install(() -> context.serverFiles(), context.frames(), replies)) {
            throw new IllegalStateException("diagnostics requires a kernel with the server file surface");
        }
        DiagnosticsChanges.install(
            () -> context.serverFileChanges(),
            () -> new ChangeLedger(context.dataFolder().toPath().resolve("change-results.json"), context.logger()),
            context.frames(),
            replies);
        context.logger().info("Theatron module enabled: diagnostics");
    }
}
