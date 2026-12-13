package com.apeyron.theatron.module.moderation;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.content.ContentProvider;
import com.apeyron.theatron.api.moderation.ModerationStatus;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;

import java.util.concurrent.atomic.AtomicReference;

/** Entry point for the moderation module jar. */
public final class ModerationModule implements TheatronModule {
    private ModuleContext context;
    private ModerationRuntime runtime;
    private Registration contentRegistration;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        var kernel = Bukkit.getPluginManager().getPlugin("Theatron");
        if (!(kernel instanceof JavaPlugin plugin)) throw new IllegalStateException("Theatron kernel unavailable");
        AtomicReference<ContentProvider> content = new AtomicReference<>();
        contentRegistration = context.capabilities().watch(
            ContentProvider.CAPABILITY,
            content::set,
            () -> content.set(null));
        runtime = new ModerationRuntime(plugin, context::send, content::get);
        context.listeners().register(runtime);
        context.capabilities().provide(ModerationStatus.CAPABILITY, runtime);
        context.frames().on("player.kick", runtime::onKick);
        context.frames().on("player.ban", runtime::onBan);
        context.frames().on("player.mute", runtime::onMute);
        context.frames().on("player.gamemode", runtime::onGamemode);
        context.frames().on("player.teleport", runtime::onTeleport);
        context.frames().on("player.inventory.request", runtime::onInventoryRequest);
        context.logger().info("Theatron module enabled: moderation");
    }

    @Override
    public void onDisable() {
        if (contentRegistration != null) {
            contentRegistration.close();
            contentRegistration = null;
        }
        context.logger().info("Theatron module disabled: moderation");
    }
}
