package com.apeyron.theatron.module.ui;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.ui.PromptInput;
import com.apeyron.theatron.api.ui.Ui;
import com.apeyron.theatron.api.ui.UiRenderers;
import com.apeyron.theatron.api.ui.ViewerFacts;
import com.apeyron.theatron.api.ui.ViewerTrait;
import com.apeyron.theatron.provider.packetevents.PacketEventsProviderProbe;
import com.github.retrooper.packetevents.PacketEvents;
import org.bukkit.plugin.Plugin;

import java.util.ArrayList;
import java.util.List;

/**
 * UI Primitives and their Renderers (ADR-0151): the renderer registry, the Viewer Profiles and the
 * baseline chat renderer for Prompt, backed by PacketEvents history interception.
 */
public final class UiModule implements TheatronModule {
    private ModuleContext context;
    private PacketChatTransport transport;
    private ChatPromptRenderer chat;
    private UiService service;
    private boolean transportRegistered;
    private final List<Registration> registrations = new ArrayList<>();

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
    }

    @Override
    public ProviderProbeResult probeProvider(String capability) {
        if (!ProviderCapabilities.PACKET_EVENTS_API_V2.equals(capability)) {
            return ProviderProbeResult.failed("UI does not consume provider capability " + capability + ".");
        }
        return PacketEventsProviderProbe.probe(PacketEvents.getAPI());
    }

    @Override
    public ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
        if (!ProviderCapabilities.PACKET_EVENTS_API_V2.equals(capability)) {
            return ProviderProbeResult.failed("UI does not consume provider capability " + capability + ".");
        }
        return PacketEventsProviderProbe.probe(PacketEvents.getAPI(), selectedProvider);
    }

    @Override
    public void onEnable() {
        try {
            transport = new PacketChatTransport(this::reportProviderFailure);
            // The service is built below; the router asks it per capture, never before.
            PromptInputRouter input = new PromptInputRouter(
                viewer -> service.profile(viewer.getUniqueId()).contains(ViewerTrait.JUMP_STRENGTH));
            chat = new ChatPromptRenderer(transport, input, task -> context.mainThread().execute(task));
            transport.register();
            transportRegistered = true;
            registrations.add(context.listeners().register(input));
            registrations.add(context.listeners().register(chat));
            registrations.add(context.mainThread().repeating(1, 1, chat::tick));
            service = new UiService(chat, context.logger());
            registrations.add(context.listeners().register(service));
            registrations.add(context.capabilities().provide(Ui.CAPABILITY, service));
            registrations.add(context.capabilities().provide(UiRenderers.CAPABILITY, service));
            registrations.add(context.capabilities().provide(ViewerFacts.CAPABILITY, service));
            registrations.add(context.capabilities().provide(PromptInput.CAPABILITY, input));
            context.logger().info("Theatron UI enabled: Prompt with the chat renderer");
        } catch (RuntimeException | LinkageError error) {
            shutdown();
            throw error;
        }
    }

    @Override
    public void onDisable() {
        shutdown();
        context.logger().info("Theatron UI disabled");
    }

    private void shutdown() {
        // Capabilities first: features see Ui go and end their sessions while the chat still restores.
        for (Registration registration : registrations.reversed()) registration.close();
        registrations.clear();
        if (chat != null) chat.clearAll();
        if (transportRegistered) transport.unregister();
        transportRegistered = false;
    }

    private void reportProviderFailure(Throwable failure) {
        // PacketEvents may invoke its listener outside Bukkit's listener registry. Re-enter the
        // context-owned main-thread boundary so the kernel attributes repeated failures to this
        // module and can quarantine UI without disturbing sibling modules.
        context.mainThread().execute(() -> {
            if (failure instanceof RuntimeException runtime) throw runtime;
            if (failure instanceof LinkageError linkage) throw linkage;
            throw new IllegalStateException(failure);
        });
    }
}
