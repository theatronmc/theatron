package com.apeyron.theatron.module.hud;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.hud.HudProvider;
import com.apeyron.theatron.api.provider.ProviderCapabilities;
import com.apeyron.theatron.api.provider.ProviderProbeResult;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.provider.packetevents.PacketEventsProviderProbe;
import com.github.retrooper.packetevents.PacketEvents;
import java.nio.file.Path;
import java.util.UUID;
import java.util.logging.Level;
import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.plugin.Plugin;

/** Production composition root for signed HUD definitions and local player preferences. */
public final class HudModule implements TheatronModule {
    private static final String EMPTY_PRESENTATION_HASH = "0".repeat(64);

    private ModuleContext context;
    private AudienceExtensionRuntime extensionRuntime;
    private Registration extensionContractRegistration;
    private HudPlayerState players;
    private ActiveHudRuntime active;
    private HudRuntime renderer;
    private Registration materializerRegistration;
    private Registration capabilityRegistration;
    private Registration commandRegistration;
    private Registration questRuntimeRegistration;
    private QuestPresentationRuntime questPresentation;
    private QuestPresentationRuntime.WorkQueue questPresentationWork;
    private QuestSidebar questSidebar;
    private volatile boolean enabled;

    @Override public void onLoad(ModuleContext context) { this.context = context; }

    @Override
    public ProviderProbeResult probeProvider(String capability) {
        if (!ProviderCapabilities.PACKET_EVENTS_API_V2.equals(capability)) {
            return ProviderProbeResult.failed("HUD does not consume provider capability " + capability + ".");
        }
        return PacketEventsProviderProbe.probe(PacketEvents.getAPI());
    }

    @Override
    public ProviderProbeResult probeProvider(String capability, Plugin selectedProvider) {
        if (!ProviderCapabilities.PACKET_EVENTS_API_V2.equals(capability)) {
            return ProviderProbeResult.failed("HUD does not consume provider capability " + capability + ".");
        }
        return PacketEventsProviderProbe.probe(PacketEvents.getAPI(), selectedProvider);
    }

    @Override
    public void onEnable() {
        int tickPeriod = context.config().getInt("tick-period", 2);
        if (tickPeriod < 1 || tickPeriod > 200) {
            throw new IllegalArgumentException("tick-period must be between 1 and 200");
        }
        boolean enabledByDefault = context.config().getBoolean("enabled-by-default", true);
        Path stateRoot = context.dataFolder().toPath().toAbsolutePath().normalize();
        Path playerState = stateRoot.resolve("players.yml");
        players = new HudPlayerState(playerState, enabledByDefault);
        HudPlayerState state = players;
        enabled = true;

        active = new ActiveHudRuntime(HudPlan.empty(EMPTY_PRESENTATION_HASH));
        HudProvider provider = provider();
        capabilityRegistration = context.capabilities().provide(HudProvider.CAPABILITY, provider);
        materializerRegistration = context.runtimeMaterializers().register(
            new HudRuntimeMaterializer(context.mainThread(), active, this::refreshAll));
        commandRegistration = context.commands().contribute(
            new HudCommand(() -> provider).command());
        questPresentationWork = new QuestPresentationRuntime.WorkQueue(context.mainThread());
        questSidebar = new QuestSidebar();
        questRuntimeRegistration = context.capabilities().watch(
            QuestRuntime.CAPABILITY, this::bindQuestPresentation, this::unbindQuestPresentation);

        context.async().execute(() -> {
            try { state.load(); }
            catch (Exception failure) {
                context.logger().log(Level.WARNING, "Could not load HUD player preferences", failure);
            }
            context.mainThread().execute(() -> {
                if (!enabled || renderer != null) return;
                renderer = new HudRuntime(
                    context.mainThread(), tickPeriod, active::snapshot, state::enabled,
                    () -> context.capabilities().find(com.apeyron.theatron.api.story.StoryState.CAPABILITY).orElse(null));
                renderer.refreshAll();
            });
        });
        extensionRuntime = new AudienceExtensionRuntime();
        extensionContractRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.audience.AudienceExtensionContract.CAPABILITY, extensionRuntime);
        context.logger().info(
            "Theatron HUD runtime enabled; signed deployments are the only definition authority");
    }

    private HudProvider provider() {
        return new HudProvider() {
            @Override
            public Status status() {
                HudPlan plan = active == null ? HudPlan.empty(EMPTY_PRESENTATION_HASH) : active.snapshot();
                int glyphs = plan.definitions().values().stream()
                    .mapToInt(definition -> definition.glyphs().size()).sum();
                return new Status(true, plan.definitions().size(), plan.layoutCount(), glyphs, "Signed runtime ready");
            }

            @Override public boolean enabled(UUID playerId) { return players.enabled(playerId); }

            @Override
            public void setEnabled(UUID playerId, boolean value) {
                players.set(playerId, value);
                persistPreferences();
                refresh(playerId);
            }

        };
    }

    private void refresh(UUID playerId) {
        context.mainThread().execute(() -> {
            HudRuntime current = renderer;
            if (current != null) current.refreshPlayer(playerId);
        });
    }

    private void refreshAll() {
        HudRuntime current = renderer;
        if (current != null) current.refreshAll();
    }

    private void persistPreferences() {
        HudPlayerState state = players;
        if (state == null) return;
        context.durableAsync().execute(() -> {
            try { state.save(); }
            catch (Exception failure) {
                context.logger().warning("Could not save HUD player preferences: " + failure.getMessage());
            }
        });
    }

    private void bindQuestPresentation(QuestRuntime quests) {
        unbindQuestPresentation();
        questPresentation = new QuestPresentationRuntime(
            quests, context.mainThread(), new QuestPresentationRuntime.BukkitPlayerPresentation(), questSidebar,
            context.listeners(), questPresentationWork);
    }

    private void unbindQuestPresentation() {
        QuestPresentationRuntime current = questPresentation;
        questPresentation = null;
        if (current != null) current.close();
    }

    @Override
    public void onDisable() {
        close(extensionContractRegistration); extensionContractRegistration = null;
        if (extensionRuntime != null) { extensionRuntime.close(); extensionRuntime = null; }
        enabled = false;
        close(materializerRegistration);
        materializerRegistration = null;
        close(commandRegistration);
        commandRegistration = null;
        close(capabilityRegistration);
        capabilityRegistration = null;
        close(questRuntimeRegistration);
        questRuntimeRegistration = null;
        unbindQuestPresentation();
        questPresentationWork = null;
        questSidebar = null;
        if (renderer != null) {
            renderer.close();
            renderer = null;
        }
        if (active != null) {
            active.close();
            active = null;
        }
        persistPreferences();
        players = null;
        context.logger().info("Theatron HUD module disabled");
    }

    private static void close(Registration registration) {
        if (registration != null) registration.close();
    }
}
