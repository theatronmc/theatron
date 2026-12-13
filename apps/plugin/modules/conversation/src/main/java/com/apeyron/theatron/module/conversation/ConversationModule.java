package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.conversation.ConversationProvider;
import com.apeyron.theatron.api.ui.Ui;

/**
 * The conversation core (ADR-0151): sessions, traversal, actions and session policy. Every line is
 * a Prompt drawn by the {@code ui} module, which picks the renderer for each player.
 */
public final class ConversationModule implements TheatronModule {
    /**
     * Whether an open Conversation plays the Talk loop on its NPC (ADR-0108). Off for now: the
     * standard animation is disabled during dialogue. Flow Gestures still play, Talk included when
     * an author picks it; flip this to restore the automatic loop.
     */
    static final boolean TALK_ENABLED = false;
    private ModuleContext context;
    private ConversationRuntime runtime;
    private Registration uiWatch;
    private Registration policyRegistration;
    private Registration tickerRegistration;
    private Registration providerRegistration;
    private Registration effectsRegistration;
    private ConversationEffectsRuntime effects;
    private Registration materializerRegistration;
    private ConversationTalkBridge talk;
    private Registration talkWatch;
    private Registration targetWatch;
    private long degradedTalkCount;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public void onEnable() {
        try {
            runtime = new ConversationRuntime(context.logger(), () -> context.capabilities().find(
                com.apeyron.theatron.api.conversation.ConversationActionExecutor.CAPABILITY).orElse(null),
                () -> context.capabilities().find(com.apeyron.theatron.api.story.StoryState.CAPABILITY).orElse(null),
                task -> context.mainThread().execute(task));
            if (TALK_ENABLED) {
                talk = new ConversationTalkBridge(
                    () -> context.capabilities().find(com.apeyron.theatron.api.gesture.GestureProvider.CAPABILITY).orElse(null),
                    () -> context.capabilities().find(com.apeyron.theatron.api.gesture.NpcRenderTargetProvider.CAPABILITY).orElse(null),
                    task -> context.mainThread().execute(task), this::reportTalkDegradation);
                runtime.bindTalk(talk);
                talkWatch = context.capabilities().watch(com.apeyron.theatron.api.gesture.GestureProvider.CAPABILITY,
                    provider -> {}, talk::clear);
                targetWatch = context.capabilities().watch(com.apeyron.theatron.api.gesture.NpcRenderTargetProvider.CAPABILITY,
                    provider -> {}, talk::clear);
            }
            java.util.concurrent.atomic.AtomicReference<Ui> bound = new java.util.concurrent.atomic.AtomicReference<>();
            uiWatch = context.capabilities().watch(Ui.CAPABILITY, ui -> {
                bound.set(ui);
                runtime.bindUi(ui);
            }, () -> {
                Ui ui = bound.getAndSet(null);
                if (ui != null) runtime.unbindUi(ui);
            });
            effects = new ConversationEffectsRuntime(runtime, org.bukkit.Bukkit::getPlayer, org.bukkit.Bukkit::isPrimaryThread);
            effectsRegistration = context.capabilities().provide(com.apeyron.theatron.api.conversation.ConversationEffectsContract.CAPABILITY, effects);
            providerRegistration = context.capabilities().provide(ConversationProvider.CAPABILITY, runtime);
            materializerRegistration = context.runtimeMaterializers().register(new ConversationMaterializer(runtime));
            policyRegistration = context.listeners().register(new ConversationSessionPolicy(runtime));
            tickerRegistration = context.mainThread().repeating(1, 1, () -> runtime.enforcePolicy(org.bukkit.Bukkit::getPlayer));
            context.logger().info("Theatron conversation enabled");
        } catch (RuntimeException | LinkageError error) {
            shutdown();
            throw error;
        }
    }

    @Override
    public void onDisable() {
        shutdown();
        context.logger().info("Theatron conversation disabled");
    }

    private void shutdown() {
        if (talkWatch != null) talkWatch.close();
        if (targetWatch != null) targetWatch.close();
        if (talk != null) talk.clear();
        if (effects != null) effects.close();
        if (effectsRegistration != null) effectsRegistration.close();
        if (runtime != null) runtime.clearAll();
        if (uiWatch != null) uiWatch.close();
        if (materializerRegistration != null) materializerRegistration.close();
        if (providerRegistration != null) providerRegistration.close();
        if (tickerRegistration != null) tickerRegistration.close();
        if (policyRegistration != null) policyRegistration.close();
    }

    private void reportTalkDegradation(String reason) {
        long count = ++degradedTalkCount;
        if ((count & (count - 1)) == 0) context.logger().warning("Conversation Talk degraded: " + reason + "; total=" + count);
    }
}
