package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.ModuleContext;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.TheatronModule;
import com.apeyron.theatron.api.story.StoryState;
import com.apeyron.theatron.api.story.StoryExtensionContract;
import com.apeyron.theatron.api.story.StoryWriteContract;
import com.apeyron.theatron.api.quest.QuestRuntime;
import com.apeyron.theatron.api.flow.RetainedFlowInvocationContract;
import com.apeyron.theatron.api.quest.QuestCompletionRewardDelivery;
import org.bukkit.Bukkit;
import me.clip.placeholderapi.PlaceholderAPIPlugin;

/** External owner of Quest definitions and local Story State. */
public final class QuestModule implements TheatronModule {
    private ModuleContext context;
    private StoryStateRuntime storyRuntime;
    private StoryExtensionRuntime storyExtensionRuntime;
    private StoryWriteRuntime storyWriteRuntime;
    private Registration storyWriteRegistration;
    private Registration storyExtensionRegistration;
    private QuestProjectionRuntime questRuntime;
    private QuestExtensionRuntime questExtensions;
    private QuestRewardRuntime questRewards;
    private QuestMutationRuntime questMutations;
    private Registration questMutationsRegistration;
    private Registration questRewardsRegistration;
    private Registration questReadRegistration, questEventsRegistration;
    private Registration storyCapabilityRegistration;
    private Registration questCapabilityRegistration;
    private Registration variableMaterializerRegistration;
    private Registration questMaterializerRegistration;
    private Registration listenerRegistration;
    private Registration regionBindingRegistration;
    private Registration pointBindingRegistration;
    private Registration externalRefreshRegistration;
    private PapiQuestExpansion papiExpansion;
    private ExternalValueRuntime externalValueRuntime;
    private Registration externalMaterializerRegistration;
    private Registration externalStoryRegistration;
    private Registration commandRegistration;
    private Registration completionDispatcherRegistration;
    private Registration completionRewardRegistration;
    private Registration placeholderSuggestionsRegistration;
    private Registration placeholderSuggestionsConnectionRegistration;
    private PlaceholderSuggestions placeholderSuggestions;
    private Registration storyResetRegistration;

    @Override
    public void onLoad(ModuleContext context) {
        this.context = context;
        this.storyRuntime = new StoryStateRuntime(
            context.dataFolder().toPath().resolve("story-state.sqlite"),
            context.durableAsync(),
            Bukkit::isPrimaryThread
        );
        this.storyExtensionRuntime = new StoryExtensionRuntime(storyRuntime, Bukkit::isPrimaryThread);
        this.storyWriteRuntime = new StoryWriteRuntime(storyRuntime, Bukkit::isPrimaryThread,
            (player, key) -> !questRuntime.blockedProgressVariables(player).contains(key));
        this.externalValueRuntime = new ExternalValueRuntime(
            () -> Bukkit.getPluginManager().isPluginEnabled("PlaceholderAPI"),
            context.logger());
        this.storyRuntime.externalValues(externalValueRuntime);
        this.questRuntime = new QuestProjectionRuntime(storyRuntime, task -> context.mainThread().execute(task),
            error -> context.logger().severe("Quest runtime operation failed: " + error.getMessage()),
            Bukkit::getPlayer,
            () -> context.capabilities().find(com.apeyron.theatron.api.content.ContentProvider.CAPABILITY).orElse(null),
            warning -> context.logger().warning(warning));
    }

    @Override
    public void onEnable() {
        questExtensions = new QuestExtensionRuntime(questRuntime, questRuntime::extensionState,
            key -> questRuntime.definitions().get(key), Bukkit::isPrimaryThread,
            task -> context.mainThread().execute(task), error -> context.logger().warning("Quest extension event failed: " + error.getMessage()));
        questMutations = new QuestMutationRuntime(storyRuntime, context.mainThread(), Bukkit::isPrimaryThread,
            (player, key) -> !questRuntime.blockedProgressVariables(player).contains(key));
        questMutationsRegistration = context.capabilities().provide(com.apeyron.theatron.api.quest.QuestMutationContract.CAPABILITY, questMutations);
        questRewards = new QuestRewardRuntime(storyRuntime::completion, questRuntime, Bukkit::isPrimaryThread);
        questRewardsRegistration = context.capabilities().provide(com.apeyron.theatron.api.quest.QuestRewardContract.CAPABILITY, questRewards);
        questReadRegistration = context.capabilities().provide(com.apeyron.theatron.api.quest.QuestReadContract.CAPABILITY, questExtensions);
        questEventsRegistration = context.capabilities().provide(com.apeyron.theatron.api.quest.QuestEventsContract.CAPABILITY, questExtensions);
        storyCapabilityRegistration = context.capabilities().provide(StoryState.CAPABILITY, storyRuntime);
        storyExtensionRegistration = context.capabilities().provide(StoryExtensionContract.CAPABILITY, storyExtensionRuntime);
        externalStoryRegistration = context.capabilities().provide(com.apeyron.theatron.api.story.StoryExternalContract.CAPABILITY, storyExtensionRuntime);
        storyWriteRegistration = context.capabilities().provide(StoryWriteContract.CAPABILITY, storyWriteRuntime);
        questCapabilityRegistration = context.capabilities().provide(QuestRuntime.CAPABILITY, questRuntime);
        completionRewardRegistration = context.capabilities().provide(
            QuestCompletionRewardDelivery.CAPABILITY, questRuntime);
        var completionDispatcher = new QuestGraphCompletionDispatcher(storyRuntime, context.mainThread(),
            () -> context.capabilities().find(RetainedFlowInvocationContract.CAPABILITY).orElse(null));
        completionDispatcherRegistration = context.capabilities().watch(
            RetainedFlowInvocationContract.CAPABILITY,
            ignored -> questRuntime.completionDispatcher(completionDispatcher),
            () -> questRuntime.completionDispatcher(null));
        variableMaterializerRegistration = context.runtimeMaterializers().register(new QuestVariableMaterializer(storyRuntime));
        questMaterializerRegistration = context.runtimeMaterializers().register(new QuestMaterializer(questRuntime));
        externalMaterializerRegistration = context.runtimeMaterializers().register(new ExternalValueMaterializer(externalValueRuntime));
        commandRegistration = context.commands().contribute(new QuestStateCommand(storyRuntime,
            context.dataFolder().toPath().resolve("recovery"), task -> context.mainThread().execute(task)).command());
        listenerRegistration = context.listeners().register(new QuestEventListener(questRuntime));
        regionBindingRegistration = QuestRegionCapabilityBinding.bind(context.capabilities(),
            (playerId, regionKey, causationId) -> questRuntime.enteredLocation(
                playerId, QuestDefinition.LocationKind.REGION, regionKey, causationId));
        pointBindingRegistration = QuestPointCapabilityBinding.bind(context.capabilities(),
            (playerId, pointKey, causationId) -> questRuntime.enteredLocation(
                playerId, QuestDefinition.LocationKind.POI, pointKey, causationId));
        Bukkit.getOnlinePlayers().forEach(player -> questRuntime.playerAvailable(player.getUniqueId()));
        externalRefreshRegistration = context.mainThread().repeating(20, 20, questRuntime::refreshExternalValues);
        placeholderSuggestions = new PlaceholderSuggestions(
            this::papiExpansions,
            task -> context.mainThread().execute(task),
            (type, payload) -> context.async().execute(() -> context.send(type, payload)),
            context.logger(),
            System::currentTimeMillis
        );
        placeholderSuggestionsRegistration = context.frames().on(
            PlaceholderSuggestions.REQUEST, placeholderSuggestions::handle);
        StoryVariablesResetFrames storyResets = new StoryVariablesResetFrames(storyRuntime::reset,
            (type, payload) -> context.async().execute(() -> context.send(type, payload)));
        storyResetRegistration = context.frames().on(StoryVariablesResetFrames.REQUEST, storyResets::handle);
        placeholderSuggestionsConnectionRegistration = context.frames().on(
            "link.ready", ignored -> placeholderSuggestions.close());
        if (Bukkit.getPluginManager().isPluginEnabled("PlaceholderAPI")) {
            papiExpansion = new PapiQuestExpansion(questRuntime);
            if (!papiExpansion.register()) {
                papiExpansion = null;
                context.logger().warning("PlaceholderAPI rejected the Theatron Quest expansion");
            }
        }
        context.logger().info("Theatron module enabled: quest");
    }

    @Override
    public void onDisable() {
        if (questRewards != null) questRewards.close();
        if (questMutations != null) questMutations.close();
        if (questMutationsRegistration != null) questMutationsRegistration.close();
        if (questRewardsRegistration != null) questRewardsRegistration.close();
        if (questExtensions != null) questExtensions.close();
        if (questReadRegistration != null) questReadRegistration.close();
        if (questEventsRegistration != null) questEventsRegistration.close();
        if (storyWriteRuntime != null) storyWriteRuntime.close();
        if (storyWriteRegistration != null) storyWriteRegistration.close();
        if (storyExtensionRuntime != null) storyExtensionRuntime.close();
        if (storyExtensionRegistration != null) storyExtensionRegistration.close();
        if (storyResetRegistration != null) storyResetRegistration.close();
        if (placeholderSuggestionsRegistration != null) placeholderSuggestionsRegistration.close();
        if (placeholderSuggestionsConnectionRegistration != null) placeholderSuggestionsConnectionRegistration.close();
        if (placeholderSuggestions != null) placeholderSuggestions.close();
        if (papiExpansion != null) papiExpansion.unregister();
        if (externalRefreshRegistration != null) externalRefreshRegistration.close();
        if (regionBindingRegistration != null) regionBindingRegistration.close();
        if (pointBindingRegistration != null) pointBindingRegistration.close();
        if (listenerRegistration != null) listenerRegistration.close();
        if (questMaterializerRegistration != null) questMaterializerRegistration.close();
        if (externalMaterializerRegistration != null) externalMaterializerRegistration.close();
        if (externalStoryRegistration != null) externalStoryRegistration.close();
        if (commandRegistration != null) commandRegistration.close();
        if (variableMaterializerRegistration != null) variableMaterializerRegistration.close();
        if (questCapabilityRegistration != null) questCapabilityRegistration.close();
        if (completionDispatcherRegistration != null) completionDispatcherRegistration.close();
        if (completionRewardRegistration != null) completionRewardRegistration.close();
        if (storyCapabilityRegistration != null) storyCapabilityRegistration.close();
        questRuntime.close();
        storyRuntime.close();
        context.logger().info("Theatron module disabled: quest");
    }

    private java.util.Collection<me.clip.placeholderapi.expansion.PlaceholderExpansion> papiExpansions() {
        if (!Bukkit.getPluginManager().isPluginEnabled("PlaceholderAPI")) return java.util.List.of();
        return PlaceholderAPIPlugin.getInstance().getLocalExpansionManager().getExpansions();
    }
}
