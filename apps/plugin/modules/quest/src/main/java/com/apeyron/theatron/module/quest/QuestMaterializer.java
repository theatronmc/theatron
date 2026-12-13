package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryText;
import com.apeyron.theatron.api.quest.QuestCompletionDispatcher;
import com.apeyron.theatron.api.quest.QuestSidebarFormat;
import com.apeyron.theatron.api.runtime.CanonicalJson;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryValues;
import com.google.gson.JsonElement;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

final class QuestMaterializer implements RuntimeMaterializer {
    private static final List<RuntimeResourceKind> RESOURCES = List.of(new RuntimeResourceKind("quest", 4));
    /** Shared upper bound for any Objective target literal: {@code kill-entity}'s and generic progress's. */
    private static final long MAX_OBJECTIVE_TARGET = 1_000_000;
    private final QuestProjectionRuntime runtime;

    QuestMaterializer(QuestProjectionRuntime runtime) { this.runtime = runtime; }
    @Override public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("quests", RESOURCES, List.of("quest-runtime", "story-state"));
    }

    @Override public Set<String> referenceKinds() { return Set.of(com.apeyron.theatron.api.quest.QuestReadContract.QUEST_KIND, com.apeyron.theatron.api.quest.QuestRewardContract.REWARD_KIND); }

    @Override public Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        Set<com.apeyron.theatron.api.runtime.RuntimeResourceReference> requested
    ) throws Exception {
        parse(context, resources);
        return QuestReferenceIdentities.resolve(resources, requested);
    }

    @Override public PreparedRuntimeMaterialization prepare(RuntimeMaterializationContext context,
                                                             List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        Map<String, QuestDefinition> definitions = parse(context, resources);
        return new PreparedRuntimeMaterialization() {
            @Override public String id() { return "quests"; }
            @Override public void apply() {}
            @Override public void publish() {}
            @Override public void afterPublish() { runtime.activate(definitions); }
            @Override public void compensate(RuntimeMaterializationContext previousContext,
                                             List<RuntimeResourceView> previousResources) {}
        };
    }

    private static Map<String, QuestDefinition> parse(RuntimeMaterializationContext context,
                                                      List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        Map<String, QuestDefinition> definitions = new LinkedHashMap<>();
        Set<String> aliases = new HashSet<>();
        for (RuntimeResourceView resource : resources) {
            if (!"quest".equals(resource.kind()) || resource.schemaVersion() != 4) {
                throw invalid(resource, "usa kind o schemaVersion non supportati");
            }
            JsonObject body = resource.body();
            Set<String> questFields = Set.of("questKey", "storyNamespace", "publicAlias", "title",
                "completionDisplay", "sidebarFormat", "objectiveMode", "activation", "completion", "objectives", "completionPlan",
                "titleTemplate", "completionDisplayTemplate");
            rejectUnknown(resource, body, questFields, "Quest");
            String key = string(resource, body, "questKey");
            String alias = string(resource, body, "publicAlias");
            if (!aliases.add(alias)) throw invalid(resource, "duplica publicAlias " + alias);
            JsonObject activation = object(resource, body, "activation");
            JsonObject completion = object(resource, body, "completion");
            Set<String> dependencies = new HashSet<>();
            Set<String> externalDependencies = new HashSet<>();
            collectDependencies(activation, dependencies, externalDependencies, 1, resource);
            Set<String> completionExternalDependencies = new HashSet<>();
            collectDependencies(completion, dependencies, completionExternalDependencies, 1, resource);
            externalDependencies.addAll(completionExternalDependencies);
            List<QuestDefinition.Objective> objectives = new ArrayList<>();
            Map<String, QuestDefinition.ObjectiveText> objectiveTexts = new LinkedHashMap<>();
            Set<String> externallyDrivenObjectives = new HashSet<>();
            JsonElement rawObjectives = body.get("objectives");
            if (rawObjectives == null || !rawObjectives.isJsonArray()) throw invalid(resource, "non dichiara Objectives");
            Set<String> objectiveKeys = new HashSet<>();
            Set<String> objectiveAliases = new HashSet<>();
            for (JsonElement raw : rawObjectives.getAsJsonArray()) {
                if (!raw.isJsonObject()) throw invalid(resource, "contiene un Objective malformato");
                JsonObject objective = raw.getAsJsonObject();
                String objectiveType = string(resource, objective, "type");
                Set<String> objectiveFields = new HashSet<>(Set.of("key", "publicAlias", "type", "name", "display", "visibleWhen", "tracking", "displayTemplate"));
                objectiveFields.addAll(switch (objectiveType) {
                    case "condition" -> Set.of("completedWhen", "progress");
                    case "kill-entity" -> Set.of("entityType", "target", "progressVariableKey");
                    case "interact-npc" -> Set.of("npcKey", "completionVariableKey");
                    case "reach-location" -> Set.of("target", "completionVariableKey");
                    default -> Set.of();
                });
                rejectUnknown(resource, objective, objectiveFields, "Objective");
                String objectiveKey = string(resource, objective, "key");
                if (objective.has("tracking")) {
                    if (!"external".equals(string(resource, objective, "tracking")))
                        throw invalid(resource, "dichiara un tracking Objective non supportato");
                    externallyDrivenObjectives.add(objectiveKey);
                }
                String objectiveAlias = string(resource, objective, "publicAlias");
                if (!objectiveKeys.add(objectiveKey)) throw invalid(resource, "duplica Objective " + objectiveKey);
                if (!objectiveAliases.add(objectiveAlias)) throw invalid(resource, "duplica Objective publicAlias " + objectiveAlias);
                JsonObject visible = objective.has("visibleWhen") ? object(resource, objective, "visibleWhen") : null;
                if (visible != null) collectDependencies(visible, dependencies, externalDependencies, 1, resource);
                String name = string(resource, objective, "name");
                String display = string(resource, objective, "display");
                if (objective.has("displayTemplate")) {
                    StoryText counted = storyText(resource, objective, "displayTemplate", OBJECTIVE_CONTEXT, dependencies);
                    objectiveTexts.put(objectiveKey, new QuestDefinition.ObjectiveText(counted, QuestProjectionRuntime.withoutCount(counted, name)));
                } else rejectUnsupportedDisplay(resource, display);
                switch (objectiveType) {
                    case "condition" -> {
                        JsonObject done = object(resource, objective, "completedWhen");
                        collectDependencies(done, dependencies, externalDependencies, 1, resource);
                        QuestDefinition.Progress progress = objective.has("progress")
                            ? parseProgress(resource, objective)
                            : null;
                        if (progress != null) {
                            routeProgressOperand(progress.current(), dependencies, externalDependencies);
                            routeProgressOperand(progress.target(), dependencies, externalDependencies);
                        }
                        objectives.add(new QuestDefinition.ConditionObjective(objectiveKey, objectiveAlias, name, display, visible, done, progress));
                    }
                    case "kill-entity" -> {
                        String progress = string(resource, objective, "progressVariableKey");
                        dependencies.add(progress);
                        objectives.add(new QuestDefinition.KillObjective(objectiveKey, objectiveAlias, name, display, visible,
                            string(resource, objective, "entityType"), positiveLong(resource, objective, "target"), progress));
                    }
                    case "interact-npc" -> {
                        String progress = string(resource, objective, "completionVariableKey");
                        dependencies.add(progress);
                        objectives.add(new QuestDefinition.NpcObjective(objectiveKey, objectiveAlias, name, display, visible,
                            string(resource, objective, "npcKey"), progress));
                    }
                    case "reach-location" -> {
                        String progress = string(resource, objective, "completionVariableKey");
                        dependencies.add(progress);
                        JsonObject target = object(resource, objective, "target");
                        rejectUnknown(resource, target, Set.of("kind", "key"), "target");
                        String targetKind = string(resource, target, "kind");
                        if (!Set.of("region", "poi").contains(targetKind)) throw invalid(resource, "dichiara un target location non supportato: " + targetKind);
                        objectives.add(new QuestDefinition.ReachLocationObjective(objectiveKey, objectiveAlias, name, display, visible,
                            QuestDefinition.LocationTarget.fromWire(targetKind, string(resource, target, "key")), progress));
                    }
                    default -> throw invalid(resource, "contiene un tipo Objective non supportato");
                }
            }
            QuestCompletionDispatcher.CompletionPlan completionPlan = completionPlan(
                context, resource, key, object(resource, body, "completionPlan"));
            if (!completionExternalDependencies.isEmpty()
                && completionPlan.actions().stream().anyMatch(action ->
                    action.nodeType().startsWith("action.quest-reward-"))) {
                throw invalid(resource, "non può erogare Rewards da una completion basata su External Value");
            }
            String title = string(resource, body, "title");
            Optional<String> completionDisplay = optionalString(resource, body, "completionDisplay");
            // ADR-0137: a text that prints a Story value arrives compiled; the others render as authored.
            QuestDefinition.Texts texts = new QuestDefinition.Texts(
                body.has("titleTemplate") ? storyText(resource, body, "titleTemplate", Set.of(), dependencies) : StoryText.literal(title),
                body.has("completionDisplayTemplate") ? Optional.of(storyText(resource, body, "completionDisplayTemplate", Set.of(), dependencies))
                    : completionDisplay.map(StoryText::literal),
                objectiveTexts);
            QuestDefinition definition = new QuestDefinition(key, alias, title,
                completionDisplay, activation, completion,
                objectives, completionPlan, dependencies, externalDependencies, completionExternalDependencies,
                externallyDrivenObjectives, sidebarFormat(resource, body), sequentialObjectives(resource, body), texts);
            if (definitions.putIfAbsent(key, definition) != null) throw invalid(resource, "duplica Quest " + key);
        }
        Map<String, QuestDefinition> progressOwners = new java.util.HashMap<>();
        for (QuestDefinition quest : definitions.values()) for (QuestDefinition.Objective objective : quest.objectives()) {
            String progress = QuestProjectionRuntime.progressVariable(objective);
            if (progress == null) continue;
            QuestDefinition previous = progressOwners.putIfAbsent(progress, quest);
            if (previous != null && (previous.sequentialObjectives() || quest.sequentialObjectives())) {
                throw new InvalidRuntimeResourceException("Sequential Objectives require distinct progress Variables: " + progress);
            }
        }
        return Collections.unmodifiableMap(new LinkedHashMap<>(definitions));
    }

    private static boolean sequentialObjectives(RuntimeResourceView resource, JsonObject body) throws InvalidRuntimeResourceException {
        if (!body.has("objectiveMode")) return false;
        return switch (string(resource, body, "objectiveMode")) {
            case "any-order" -> false;
            case "sequential" -> true;
            default -> throw invalid(resource, "dichiara un ordine Obiettivi non supportato");
        };
    }

    private static QuestSidebarFormat sidebarFormat(RuntimeResourceView resource, JsonObject body)
        throws InvalidRuntimeResourceException {
        if (!body.has("sidebarFormat")) return QuestSidebarFormat.DEFAULT;
        JsonObject format = object(resource, body, "sidebarFormat");
        rejectUnknown(resource, format, Set.of("title", "active", "completed", "progress", "titleGap", "objectiveGap", "bossBar"), "sidebarFormat");
        QuestSidebarFormat.BossBarFormat bossBar = null;
        if (format.has("bossBar")) {
            JsonObject bar = object(resource, format, "bossBar");
            rejectUnknown(resource, bar, Set.of("mode", "color"), "bossBar");
            try { bossBar = new QuestSidebarFormat.BossBarFormat(string(resource, bar, "mode"), string(resource, bar, "color")); }
            catch (IllegalArgumentException error) { throw invalid(resource, "Boss Bar non valida"); }
        }
        return new QuestSidebarFormat(sidebarStyle(resource, format, "title"), sidebarStyle(resource, format, "active"),
            sidebarStyle(resource, format, "completed"), sidebarStyle(resource, format, "progress"),
            format.has("titleGap") ? boundedInt(resource, format, "titleGap", 0, 3) : 0,
            format.has("objectiveGap") ? boundedInt(resource, format, "objectiveGap", 0, 3) : 0, bossBar);
    }

    private static QuestSidebarFormat.TextStyle sidebarStyle(RuntimeResourceView resource, JsonObject format, String key)
        throws InvalidRuntimeResourceException {
        JsonObject style = object(resource, format, key);
        rejectUnknown(resource, style, Set.of("color", "decorations"), "sidebarFormat." + key);
        String color = string(resource, style, "color");
        Set<String> decorations = new HashSet<>();
        if (style.has("decorations")) {
            JsonObject flags = object(resource, style, "decorations");
            rejectUnknown(resource, flags, Set.of("bold", "italic", "underline", "strikethrough"), "decorations");
            for (var flag : flags.entrySet()) {
                if (!flag.getValue().isJsonPrimitive() || !flag.getValue().getAsJsonPrimitive().isBoolean()
                    || !flag.getValue().getAsBoolean()) throw invalid(resource, "decorations richiede valori true");
                decorations.add(flag.getKey());
            }
        }
        try { return new QuestSidebarFormat.TextStyle(color, decorations); }
        catch (IllegalArgumentException error) { throw invalid(resource, "sidebarFormat contiene uno stile non valido"); }
    }

    private static QuestCompletionDispatcher.CompletionPlan completionPlan(
        RuntimeMaterializationContext context,
        RuntimeResourceView resource,
        String questKey,
        JsonObject body
    ) throws InvalidRuntimeResourceException {
        rejectUnknown(resource, body, Set.of("schemaVersion", "planId", "questKey", "planVersion", "deploymentId",
            "contentHash", "graph", "actions", "requiredCapabilities"), "Completion Plan");
        if (boundedInt(resource, body, "schemaVersion", 1, 1) != 1) {
            throw invalid(resource, "Completion Plan usa una versione non supportata");
        }
        String planQuestKey = string(resource, body, "questKey");
        if (!questKey.equals(planQuestKey)) throw invalid(resource, "Completion Plan riferisce una Quest diversa");
        String deploymentId = string(resource, body, "deploymentId");
        if (!"flow-book".equals(deploymentId)) {
            throw invalid(resource, "Completion Plan usa un namespace di contenuto non supportato");
        }
        JsonElement graph = body.get("graph");
        if (graph == null || graph.isJsonNull() || graph.isJsonPrimitive()) {
            throw invalid(resource, "Completion Plan non dichiara un graph strutturato");
        }
        JsonElement rawActions = body.get("actions");
        if (rawActions == null || !rawActions.isJsonArray()) throw invalid(resource, "Completion Plan non dichiara Actions");
        List<QuestCompletionDispatcher.ActionDescriptor> actions = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        boolean hasExperience = false;
        for (JsonElement raw : rawActions.getAsJsonArray()) {
            if (!raw.isJsonObject()) throw invalid(resource, "contiene una Action malformata");
            JsonObject action = raw.getAsJsonObject();
            rejectUnknown(resource, action, Set.of("key", "nodeType", "recoveryClass", "config"), "Action");
            String key = string(resource, action, "key");
            if (!keys.add(key)) throw invalid(resource, "duplica Action " + key);
            String nodeType = string(resource, action, "nodeType");
            QuestCompletionDispatcher.RecoveryClass recovery;
            try {
                recovery = QuestCompletionDispatcher.RecoveryClass.fromWire(
                    string(resource, action, "recoveryClass"));
            } catch (IllegalArgumentException error) {
                throw invalid(resource, error.getMessage());
            }
            QuestCompletionDispatcher.RecoveryClass expectedRecovery = recoveryFor(nodeType);
            if (expectedRecovery == null || expectedRecovery != recovery) {
                throw invalid(resource, "Action " + key + " usa un tipo o una recovery policy non supportati");
            }
            JsonObject config = object(resource, action, "config");
            if ("action.command".equals(nodeType)) {
                String command = string(resource, config, "command");
                if (command.length() > 4096 || command.indexOf('\n') >= 0 || command.indexOf('\r') >= 0
                    || command.indexOf('\u0000') >= 0 || command.chars().anyMatch(ch -> ch < 0x20 || ch == 0x7f)) {
                    throw invalid(resource, "Action command non valido");
                }
                String executeAs = optionalString(resource, config, "executeAs").orElse("server");
                if (!Set.of("server", "player").contains(executeAs)) throw invalid(resource, "Action command usa executeAs non supportato");
            }
            String serializedConfig = CanonicalJson.serialize(config);
            QuestCompletionDispatcher.ActionDescriptor descriptor = new QuestCompletionDispatcher.ActionDescriptor(
                key, nodeType, recovery, serializedConfig);
            if (nodeType.startsWith("action.quest-reward-")) {
                try {
                    QuestReward reward = QuestReward.fromAction(descriptor);
                    if (reward instanceof QuestReward.Experience) {
                        if (hasExperience) throw invalid(resource, "dichiara più di una Action esperienza");
                        hasExperience = true;
                    }
                } catch (IllegalArgumentException error) {
                    throw invalid(resource, error.getMessage());
                }
            }
            actions.add(descriptor);
        }
        JsonElement rawCapabilities = body.get("requiredCapabilities");
        if (rawCapabilities == null || !rawCapabilities.isJsonArray()) {
            throw invalid(resource, "Completion Plan non dichiara capabilities");
        }
        List<String> capabilities = new ArrayList<>();
        Set<String> capabilitySet = new HashSet<>();
        for (JsonElement raw : rawCapabilities.getAsJsonArray()) {
            if (!raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isString()) {
                throw invalid(resource, "Completion Plan contiene una capability malformata");
            }
            String capability = raw.getAsString();
            if (!capabilitySet.add(capability)) throw invalid(resource, "duplica capability " + capability);
            capabilities.add(capability);
        }
        if (!capabilitySet.contains("flow:quest-completion")) {
            throw invalid(resource, "Completion Plan non richiede flow:quest-completion");
        }
        if (!actions.isEmpty() && actions.stream().anyMatch(action ->
            action.nodeType().startsWith("action.quest-reward-")
        ) && !capabilitySet.contains("quest:completion-rewards")) {
            throw invalid(resource, "Completion Plan con Rewards non richiede quest:completion-rewards");
        }
        try {
            QuestCompletionDispatcher.CompletionPlan plan = new QuestCompletionDispatcher.CompletionPlan(
                string(resource, body, "planId"), questKey,
                boundedInt(resource, body, "planVersion", 1, 1_000_000), deploymentId,
                string(resource, body, "contentHash"), CanonicalJson.serialize(graph), actions, capabilities);
            plan.requireCompatible();
            return QuestCompletionProgram.capture(context, plan);
        } catch (IllegalArgumentException error) {
            throw invalid(resource, error.getMessage());
        }
    }

    private static QuestCompletionDispatcher.RecoveryClass recoveryFor(String nodeType) {
        return switch (nodeType) {
            case "action.variable-set" -> QuestCompletionDispatcher.RecoveryClass.DURABLE_IDEMPOTENT;
            case "action.quest-reward-item", "action.quest-reward-experience",
                 "action.player-give-item", "action.player-give-experience", "action.player-teleport",
                 "action.command" ->
                QuestCompletionDispatcher.RecoveryClass.DURABLE_AT_MOST_ONCE;
            case "action.message", "action.player-effect", "action.player-sound" ->
                QuestCompletionDispatcher.RecoveryClass.EPHEMERAL;
            default -> null;
        };
    }

    private static int boundedInt(RuntimeResourceView resource, JsonObject body, String key, int min, int max)
        throws InvalidRuntimeResourceException {
        try {
            JsonElement raw = body.get(key);
            if (raw == null || !raw.isJsonPrimitive() || !raw.getAsJsonPrimitive().isNumber()) throw new RuntimeException();
            java.math.BigDecimal decimal = raw.getAsBigDecimal();
            int value = decimal.intValueExact();
            if (value < min || value > max) throw new RuntimeException();
            return value;
        } catch (RuntimeException error) {
            throw invalid(resource, "dichiara " + key + " fuori limite");
        }
    }

    private static void rejectUnknown(RuntimeResourceView resource, JsonObject value, Set<String> allowed, String label)
        throws InvalidRuntimeResourceException {
        for (String field : value.keySet()) if (!allowed.contains(field)) {
            throw invalid(resource, "contiene un campo " + label + " non supportato: " + field);
        }
    }

    private static void collectDependencies(JsonObject condition, Set<String> output, Set<String> external, int depth,
                                            RuntimeResourceView resource) throws InvalidRuntimeResourceException {
        if (depth > 8) throw invalid(resource, "supera la profondità massima delle condizioni");
        String op = string(resource, condition, "op");
        if ("not".equals(op)) { collectDependencies(object(resource, condition, "condition"), output, external, depth + 1, resource); return; }
        if ("and".equals(op) || "or".equals(op)) {
            JsonElement children = condition.get("conditions");
            if (children == null || !children.isJsonArray() || children.getAsJsonArray().isEmpty()) throw invalid(resource, "contiene condizioni vuote");
            for (JsonElement child : children.getAsJsonArray()) collectDependencies(child.getAsJsonObject(), output, external, depth + 1, resource);
            return;
        }
        for (String side : List.of("left", "right")) {
            JsonObject operand = object(resource, condition, side);
            String kind = string(resource, operand, "kind");
            if ("variable".equals(kind)) output.add(string(resource, operand, "variableKey"));
            else if ("external".equals(kind)) external.add(string(resource, operand, "externalKey"));
        }
    }

    private static String string(RuntimeResourceView resource, JsonObject body, String key) throws InvalidRuntimeResourceException {
        JsonElement value = body.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString() || value.getAsString().isBlank()) throw invalid(resource, "non dichiara " + key);
        return value.getAsString();
    }
    private static java.util.Optional<String> optionalString(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        if (!body.has(key)) return java.util.Optional.empty();
        return java.util.Optional.of(string(resource, body, key));
    }
    private static JsonObject object(RuntimeResourceView resource, JsonObject body, String key) throws InvalidRuntimeResourceException {
        JsonElement value = body.get(key); if (value == null || !value.isJsonObject()) throw invalid(resource, "non dichiara " + key); return value.getAsJsonObject();
    }
    private static final Set<String> OBJECTIVE_CONTEXT = Set.of("value", "target");
    /** A compiled Story text; the Variables it prints join the Quest's refresh dependencies. */
    private static StoryText storyText(RuntimeResourceView resource, JsonObject body, String field, Set<String> contextNames,
                                       Set<String> dependencies) throws InvalidRuntimeResourceException {
        JsonElement raw = body.get(field);
        if (raw == null || !raw.isJsonObject() || raw.getAsJsonObject().size() != 1) throw invalid(resource, "dichiara un " + field + " malformato");
        try {
            StoryText text = StoryText.fromJson(raw.getAsJsonObject().get("segments"), contextNames);
            dependencies.addAll(text.variableKeys());
            return text;
        } catch (IllegalArgumentException malformed) {
            throw invalid(resource, "dichiara un " + field + " non valido: " + malformed.getMessage());
        }
    }
    private static void rejectUnsupportedDisplay(RuntimeResourceView resource, String display) throws InvalidRuntimeResourceException {
        if (display.contains("{current}") || display.matches(".*\\{(?!(?:value|target)\\})[^{}]+\\}.*")) {
            throw invalid(resource, "usa un token Objective Display non supportato");
        }
    }
    private static long positiveLong(RuntimeResourceView resource, JsonObject body, String key) throws InvalidRuntimeResourceException {
        try { long value = body.get(key).getAsLong(); if (value < 1 || value > MAX_OBJECTIVE_TARGET) throw new RuntimeException(); return value; }
        catch (RuntimeException error) { throw invalid(resource, "dichiara " + key + " fuori limite"); }
    }
    /** Pure parse: returns the Progress only. The caller routes each operand's key into the Quest's own dependency sets. */
    private static QuestDefinition.Progress parseProgress(RuntimeResourceView resource, JsonObject objective)
        throws InvalidRuntimeResourceException {
        JsonObject progress = object(resource, objective, "progress");
        rejectUnknown(resource, progress, Set.of("current", "target"), "progress");
        StoryValues.Operand current = progressOperand(resource, object(resource, progress, "current"), "progress.current", false);
        StoryValues.Operand target = progressOperand(resource, object(resource, progress, "target"), "progress.target", true);
        return new QuestDefinition.Progress(current, target);
    }
    private static StoryValues.Operand progressOperand(RuntimeResourceView resource, JsonObject raw, String label, boolean literalAllowed)
        throws InvalidRuntimeResourceException {
        return switch (string(resource, raw, "kind")) {
            case "literal" -> {
                if (!literalAllowed) throw invalid(resource, "dichiara un " + label + " non supportato");
                rejectUnknown(resource, raw, Set.of("kind", "value"), label);
                yield new StoryValues.LiteralOperand(new StoryValues.IntegerValue(progressLiteralTarget(resource, raw)));
            }
            case "variable" -> {
                rejectUnknown(resource, raw, Set.of("kind", "variableKey"), label);
                yield new StoryValues.VariableOperand(string(resource, raw, "variableKey"));
            }
            case "external" -> {
                rejectUnknown(resource, raw, Set.of("kind", "externalKey"), label);
                yield new StoryValues.ExternalOperand(string(resource, raw, "externalKey"));
            }
            default -> throw invalid(resource, "dichiara un " + label + " non supportato");
        };
    }
    /** Routes a parsed progress operand's key into the Quest's Story dependencies, mirroring {@code collectDependencies}. */
    private static void routeProgressOperand(StoryValues.Operand operand, Set<String> dependencies, Set<String> externalDependencies) {
        switch (operand) {
            case StoryValues.VariableOperand variable -> dependencies.add(variable.variableKey());
            case StoryValues.ExternalOperand external -> externalDependencies.add(external.externalKey());
            case StoryValues.LiteralOperand ignored -> { }
        }
    }
    /** Unlike {@code positiveLong}, a fractional or textual literal is refused rather than truncated. */
    private static long progressLiteralTarget(RuntimeResourceView resource, JsonObject raw) throws InvalidRuntimeResourceException {
        try {
            JsonElement value = raw.get("value");
            if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) throw new RuntimeException();
            long target = value.getAsBigDecimal().longValueExact();
            if (target < 1 || target > MAX_OBJECTIVE_TARGET) throw new RuntimeException();
            return target;
        } catch (RuntimeException error) {
            throw invalid(resource, "dichiara progress.target fuori limite");
        }
    }
    private static InvalidRuntimeResourceException invalid(RuntimeResourceView resource, String message) { return new InvalidRuntimeResourceException("La Quest \"" + resource.key() + "\" " + message + "."); }
}
