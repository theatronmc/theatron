package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.gesture.GestureEffectsContract;
import com.apeyron.theatron.api.gesture.GestureProvider;

public final class GestureModule implements TheatronModule {
    private ModuleContext context;
    private Registration providerRegistration;
    private Registration effectsRegistration;
    private Registration materializerRegistration;
    private Registration listenerRegistration;
    private Registration tickerRegistration;
    private Registration targetWatch;
    private Registration emotePermission;
    private Registration emoteListener;
    private Registration emoteRegistration;
    private CompiledGestureRuntime runtime;
    private CompiledGesturePackets packets;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        try {
            packets = new TargetGesturePackets();
            packets.register();
            runtime = new CompiledGestureRuntime(context, packets, new GestureSkins(GestureSkinSource.mojang(), context.async()));
            listenerRegistration = context.listeners().register(runtime);
            materializerRegistration = context.runtimeMaterializers().register(
                new GestureRuntimeMaterializer(context.mainThread(), runtime,
                    new CachedGesturePacks(context.dataFolder().toPath().resolve("packs"), GesturePackSource.https()), packets.target()));
            tickerRegistration = context.mainThread().repeating(1, 1, runtime::tick);
            // The command stays registered (Paper takes commands at its lifecycle event, not per
            // deployment); a publication whose plan froze emotes off makes it refuse and suggest nothing.
            var gestures = new PlayerGestures(runtime, runtime::admitsPlayerEmotes, PlayerTargets.bukkit(),
                () -> System.nanoTime() / 1_000_000, runtime.limits().emoteCooldownMs());
            emotePermission = GestureEmoteCommand.permission();
            emoteListener = context.listeners().register(gestures);
            emoteRegistration = context.commands().contribute(GestureEmoteCommand.command(gestures, runtime::emoteClips));
            targetWatch = context.capabilities().watch(com.apeyron.theatron.api.gesture.NpcRenderTargetProvider.CAPABILITY,
                provider -> {}, runtime::clearNpcSessions);
            providerRegistration = context.capabilities().provide(GestureProvider.CAPABILITY, runtime);
            effectsRegistration = context.capabilities().provide(GestureEffectsContract.CAPABILITY, new GestureEffects(context, runtime));
        } catch (RuntimeException | LinkageError failure) {
            onDisable();
            throw failure;
        }
    }

    @Override
    public void onDisable() {
        if (effectsRegistration != null) {
            effectsRegistration.close();
            effectsRegistration = null;
        }
        if (providerRegistration != null) {
            providerRegistration.close();
            providerRegistration = null;
        }
        if (targetWatch != null) targetWatch.close();
        if (emoteRegistration != null) emoteRegistration.close();
        if (emoteListener != null) emoteListener.close();
        if (emotePermission != null) emotePermission.close();
        if (tickerRegistration != null) tickerRegistration.close();
        if (runtime != null) runtime.close();
        if (materializerRegistration != null) materializerRegistration.close();
        if (listenerRegistration != null) listenerRegistration.close();
        if (packets != null) packets.close();
    }
}
