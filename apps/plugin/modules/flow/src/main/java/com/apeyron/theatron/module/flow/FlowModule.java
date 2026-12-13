package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.flow.FlowTriggerRuntime;
import com.apeyron.theatron.api.npc.NpcActivityLifecycle;
import com.apeyron.theatron.api.flow.GameplayEventSink;
import com.apeyron.theatron.api.conversation.ConversationActionExecutor;
import com.apeyron.theatron.api.quest.QuestRuntime;

import java.util.List;
import java.util.Map;

/** Entry point for scoped Flow runtime resources. */
public final class FlowModule implements TheatronModule {
    private ModuleContext context;
    private FlowExtensionRuntime extensionRuntime;
    private PlayerEffectsRuntime playerEffects;
    private Registration playerEffectsRegistration;
    private PlayerReadRuntime playerReads;
    private Registration playerReadsRegistration;
    private PlayerHealingRuntime playerHealing;
    private Registration playerHealingRegistration;
    private BlockEventsExtensionRuntime blockEventsRuntime;
    private Registration blockEventsContractRegistration;
    private Registration blockEventsListenerRegistration;
    private Registration extensionContractRegistration;
    private Registration extensionListenerRegistration;
    private ScopedWorkflowStore flowStore;
    private ScopedWorkflowExecutor scopedExecutor;
    private FlowStateStore stateStore;
    private GlobalWorkflowExecutor runner;
    private GameplayEventRouter gameplayRouter;
    private Registration materializerRegistration;
    private Registration gameplayMaterializerRegistration;
    private Registration gameplayListenerRegistration;
    private Registration triggerRegistration;
    private Registration tickRegistration;
    private Registration conversationActionRegistration;
    private Registration regionMembershipRegistration;
    private Registration gameplayRegionMembershipRegistration;
    private Registration questProjectionRegistration;
    private Registration questCompletionEventRegistration;
    private Registration questCapabilityRegistration;
    private Registration storyCapabilityRegistration;
    private Registration npcInteractionRegistration;
    private Registration gameplayEventSinkRegistration;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
        this.flowStore = new ScopedWorkflowStore();
        this.stateStore = new FlowStateStore(context.dataFolder());
    }

    @Override
    public void onEnable() {
        runner = new GlobalWorkflowExecutor(
            () -> context.capabilities().find(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY).orElse(null),
            () -> context.capabilities().find(QuestRuntime.CAPABILITY).orElse(null), stateStore, context.mainThread(), context.durableAsync());
        gameplayRouter = new GameplayEventRouter(
            runner,
            context.mainThread(),
            () -> context.capabilities().find(com.apeyron.theatron.api.story.StoryState.CAPABILITY).orElse(null),
            context.async()::execute,
            () -> context.capabilities().find(QuestRuntime.CAPABILITY).orElse(null));
        gameplayEventSinkRegistration = context.capabilities().provide(
            GameplayEventSink.CAPABILITY,
            new GameplayEventSink() {
                @Override public void emit(GameplayEventSink.Occurrence occurrence) { gameplayRouter.emit(occurrence); }
                @Override public Registration register(String moduleId, String eventType) {
                    return gameplayRouter.registerContribution(moduleId, eventType);
                }
            });
        conversationActionRegistration = context.capabilities().provide(
            ConversationActionExecutor.CAPABILITY, new ConversationGraphExecutor(
                () -> context.capabilities().find(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY).orElse(null),
                stateStore, context.mainThread(), context.durableAsync()));
        scopedExecutor = new ScopedWorkflowExecutor(
            () -> context.capabilities().find(com.apeyron.theatron.api.flow.FlowInvocationContract.CAPABILITY).orElse(null),
            flowStore, stateStore, context.mainThread(), context.durableAsync());
        FlowListener listener = new FlowListener(
            flowStore,
            scopedExecutor,
            () -> context.capabilities().find(com.apeyron.theatron.api.region.RuntimeRegionRuntime.CAPABILITY).orElse(null),
            () -> context.capabilities().find(com.apeyron.theatron.api.world.WorldPointRuntime.CAPABILITY).orElse(null),
            stateStore,
            context.async()::execute,
            context.mainThread());
        GameplayEventListener gameplayListener = new GameplayEventListener(
            gameplayRouter,
            () -> context.capabilities().find(com.apeyron.theatron.api.content.ContentProvider.CAPABILITY).orElse(null),
            listener);
        gameplayListenerRegistration = context.listeners().register(gameplayListener);
        regionMembershipRegistration = context.capabilities().require(
            com.apeyron.theatron.api.region.RuntimeRegionRuntime.CAPABILITY).onMembership(listener::onRegionMembership);
        gameplayRegionMembershipRegistration = context.capabilities().require(
            com.apeyron.theatron.api.region.RuntimeRegionRuntime.CAPABILITY).onMembership(gameplayRouter::regionMembership);
        questCapabilityRegistration = context.capabilities().watch(
            QuestRuntime.CAPABILITY,
            ignored -> bindQuestRuntime(),
            this::unbindQuestRuntime);
        tickRegistration = context.mainThread().repeating(20, 20, listener::tick);
        NpcFlowTriggerRuntime triggerRuntime = new NpcFlowTriggerRuntime(
                flowStore, scopedExecutor, stateStore,
                () -> context.capabilities().find(com.apeyron.theatron.api.quest.QuestRuntime.CAPABILITY).orElse(null),
                System::currentTimeMillis, context.mainThread(), context.durableAsync());
        npcInteractionRegistration = triggerRuntime.onNpcRightClick(gameplayRouter::npcInteraction);
        triggerRegistration = context.capabilities().provide(FlowTriggerRuntime.CAPABILITY, triggerRuntime);
        materializerRegistration = context.runtimeMaterializers().register(new ScopedFlowMaterializer(flowStore, stateStore, scopedExecutor, context.durableAsync()));
        gameplayMaterializerRegistration = context.runtimeMaterializers().register(
            new GameplayFlowMaterializer(gameplayRouter, runner));
        storyCapabilityRegistration = context.capabilities().watch(
            com.apeyron.theatron.api.story.StoryState.CAPABILITY,
            ignored -> gameplayRouter.refreshStorySubscription(),
            gameplayRouter::refreshStorySubscription);
        playerEffects = new PlayerEffectsRuntime(org.bukkit.Bukkit::getPlayer,
            () -> context.capabilities().find(com.apeyron.theatron.api.content.ContentProvider.CAPABILITY).orElse(null), org.bukkit.Bukkit::isPrimaryThread,
            () -> context.capabilities().find(com.apeyron.theatron.api.world.WorldPointRuntime.CAPABILITY).orElse(null));
        playerEffectsRegistration = context.capabilities().provide(com.apeyron.theatron.api.player.PlayerEffectsContract.CAPABILITY, playerEffects);
        playerReads = new PlayerReadRuntime(org.bukkit.Bukkit::getPlayer, org.bukkit.Bukkit::isPrimaryThread);
        playerReadsRegistration = context.capabilities().provide(com.apeyron.theatron.api.player.PlayerReadContract.CAPABILITY, playerReads);
        playerHealing = new PlayerHealingRuntime(org.bukkit.Bukkit::getPlayer, org.bukkit.Bukkit::isPrimaryThread);
        playerHealingRegistration = context.capabilities().provide(com.apeyron.theatron.api.player.PlayerHealingContract.CAPABILITY, playerHealing);
        extensionRuntime = new FlowExtensionRuntime(context);
        extensionListenerRegistration = context.listeners().register(extensionRuntime);
        extensionContractRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.flow.FlowExtensionContract.CAPABILITY, extensionRuntime);
        blockEventsRuntime = new BlockEventsExtensionRuntime(org.bukkit.Bukkit::isPrimaryThread, context.logger());
        blockEventsListenerRegistration = context.listeners().register(new BlockEventsExtensionListener(blockEventsRuntime));
        blockEventsContractRegistration = context.capabilities().provide(
            com.apeyron.theatron.api.flow.BlockEventsExtensionContract.CAPABILITY, blockEventsRuntime);
        context.logger().info("Theatron module enabled: flow");
    }

    /** Rebinds optional Quest streams whenever the provider appears or disappears. */
    private void bindQuestRuntime() {
        unbindQuestRuntime();
        context.capabilities().find(QuestRuntime.CAPABILITY).ifPresent(quests -> {
            questProjectionRegistration = quests.subscribe(gameplayRouter::questProjection);
            questCompletionEventRegistration = quests.subscribeCompletions(completion -> gameplayRouter.emit(
                new GameplayEventRouter.Occurrence(
                    completion.occurrenceId(), GameplayEventRouter.EventType.QUEST_COMPLETED,
                    completion.playerId(), null,
                    Map.of("questKey", completion.questKey(), "status", "completed"),
                    "theatron:quest", completion.causationId())));
        });
    }

    private void unbindQuestRuntime() {
        if (questProjectionRegistration != null) {
            questProjectionRegistration.close();
            questProjectionRegistration = null;
        }
        if (questCompletionEventRegistration != null) {
            questCompletionEventRegistration.close();
            questCompletionEventRegistration = null;
        }
    }

    @Override
    public void onDisable() {
        if (scopedExecutor != null) { scopedExecutor.cancelAll(); scopedExecutor = null; }
        if (blockEventsContractRegistration != null) { blockEventsContractRegistration.close(); blockEventsContractRegistration = null; }
        if (blockEventsListenerRegistration != null) { blockEventsListenerRegistration.close(); blockEventsListenerRegistration = null; }
        if (blockEventsRuntime != null) { blockEventsRuntime.close(); blockEventsRuntime = null; }
        if (playerEffects != null) playerEffects.close();
        if (playerEffectsRegistration != null) playerEffectsRegistration.close();
        if (playerReads != null) playerReads.close();
        if (playerReadsRegistration != null) playerReadsRegistration.close();
        if (playerHealing != null) playerHealing.close();
        if (playerHealingRegistration != null) playerHealingRegistration.close();
        if (extensionContractRegistration != null) { extensionContractRegistration.close(); extensionContractRegistration = null; }
        if (extensionListenerRegistration != null) { extensionListenerRegistration.close(); extensionListenerRegistration = null; }
        if (extensionRuntime != null) { extensionRuntime.close(); extensionRuntime = null; }
        if (storyCapabilityRegistration != null) {
            storyCapabilityRegistration.close();
            storyCapabilityRegistration = null;
        }
        if (questCapabilityRegistration != null) {
            questCapabilityRegistration.close();
            questCapabilityRegistration = null;
        }
        unbindQuestRuntime();
        if (npcInteractionRegistration != null) {
            npcInteractionRegistration.close();
            npcInteractionRegistration = null;
        }
        if (gameplayRouter != null) {
            gameplayRouter.close();
            gameplayRouter = null;
        }
        if (gameplayEventSinkRegistration != null) {
            gameplayEventSinkRegistration.close();
            gameplayEventSinkRegistration = null;
        }
        if (runner != null) {
            runner.cancelAll();
            runner = null;
        }
        context.capabilities().find(NpcActivityLifecycle.CAPABILITY).ifPresent(NpcActivityLifecycle::cleanupTransientActions);
        if (conversationActionRegistration != null) {
            conversationActionRegistration.close();
            conversationActionRegistration = null;
        }
        if (materializerRegistration != null) {
            materializerRegistration.close();
            materializerRegistration = null;
        }
        if (gameplayMaterializerRegistration != null) {
            gameplayMaterializerRegistration.close();
            gameplayMaterializerRegistration = null;
        }
        if (gameplayListenerRegistration != null) {
            gameplayListenerRegistration.close();
            gameplayListenerRegistration = null;
        }
        if (regionMembershipRegistration != null) {
            regionMembershipRegistration.close();
            regionMembershipRegistration = null;
        }
        if (gameplayRegionMembershipRegistration != null) {
            gameplayRegionMembershipRegistration.close();
            gameplayRegionMembershipRegistration = null;
        }
        if (triggerRegistration != null) {
            triggerRegistration.close();
            triggerRegistration = null;
        }
        if (tickRegistration != null) {
            tickRegistration.close();
            tickRegistration = null;
        }
        context.logger().info("Theatron module disabled: flow");
    }
}
