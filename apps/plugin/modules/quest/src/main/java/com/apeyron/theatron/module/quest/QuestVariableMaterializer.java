package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.story.StoryState;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.math.BigDecimal;
import java.util.LinkedHashSet;
import java.util.Set;

final class QuestVariableMaterializer implements RuntimeMaterializer {
    static final String RESOURCE_KIND = "variable";
    private static final int SCHEMA_VERSION = 1;
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(RESOURCE_KIND, SCHEMA_VERSION);
    private final StoryStateRuntime runtime;

    QuestVariableMaterializer(StoryStateRuntime runtime) {
        this.runtime = runtime;
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("quest-variables", RESOURCE, List.of("story-state"));
    }

    @Override public Set<String> referenceKinds() { return VariableReferenceIdentities.KINDS; }

    @Override public Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        Set<com.apeyron.theatron.api.runtime.RuntimeResourceReference> requested
    ) throws Exception {
        parse(resources);
        return VariableReferenceIdentities.resolve(resources, requested);
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    ) throws Exception {
        ParsedVariables parsed = parse(resources);
        ParsedVariables desired = parsed.namespace() == null && runtime.activeNamespace() != null
            ? new ParsedVariables(runtime.activeNamespace(), parsed.definitions()) : parsed;
        StoryStateRuntime.PreparedActivation previousActivation = runtime.currentActivation();
        StoryStateRuntime.PreparedActivation activation = runtime.prepareActivation(
            desired.namespace(), desired.definitions());
        return new PreparedRuntimeMaterialization() {
            private ParsedVariables compensation;

            @Override public String id() { return "quest-variables"; }

            @Override public void apply() {}

            @Override public void publish() {
                runtime.activate(activation);
            }

            @Override public void discard() throws Exception {
                runtime.rollbackPersistence(previousActivation, activation);
            }

            @Override public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) throws Exception {
                compensation = parse(previousResources);
                runtime.activate(previousActivation);
            }

            @Override public void awaitCompensationDurability() throws Exception {
                if (compensation == null) return;
                runtime.rollbackActivation(compensation.namespace(), compensation.definitions());
            }
        };
    }

    private static ParsedVariables parse(List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        String namespace = null;
        Map<String, StoryVariableDefinition> definitions = new LinkedHashMap<>();
        for (RuntimeResourceView resource : resources) {
            if (!RESOURCE_KIND.equals(resource.kind()) || resource.schemaVersion() != SCHEMA_VERSION) {
                throw invalid(resource, "usa una versione non supportata");
            }
            JsonObject body = resource.body();
            String variableNamespace = uuid(resource, body, "storyNamespace");
            if (namespace == null) namespace = variableNamespace;
            else if (!namespace.equals(variableNamespace)) {
                throw invalid(resource, "usa un namespace Story State differente");
            }
            String key = namespaced(resource, body, "variableKey");
            StoryVariableDefinition definition = definition(resource, body, key);
            if (definitions.putIfAbsent(key, definition) != null) {
                throw invalid(resource, "duplica la Variabile " + key);
            }
        }
        return new ParsedVariables(namespace, Map.copyOf(definitions));
    }

    private static StoryVariableDefinition definition(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        StoryValues.ValueType type = switch (string(resource, body, "type")) {
            case "boolean" -> StoryValues.ValueType.BOOLEAN;
            case "integer" -> StoryValues.ValueType.INTEGER;
            case "decimal" -> StoryValues.ValueType.DECIMAL;
            case "enum" -> StoryValues.ValueType.ENUM;
            default -> throw invalid(resource, "dichiara un tipo non supportato");
        };
        StoryValues.Scope scope = switch (string(resource, body, "scope")) {
            case "player" -> StoryValues.Scope.PLAYER;
            case "server" -> StoryValues.Scope.SERVER;
            default -> throw invalid(resource, "dichiara uno scope non supportato");
        };
        JsonObject constraints = body.has("constraints") && body.get("constraints").isJsonObject()
            ? body.getAsJsonObject("constraints") : new JsonObject();
        JsonObject evolution = body.has("evolution") && body.get("evolution").isJsonObject()
            ? body.getAsJsonObject("evolution") : null;
        StoryVariableDefinition.EvolutionPolicy evolutionPolicy = evolution == null
            ? StoryVariableDefinition.EvolutionPolicy.NONE
            : switch (string(resource, evolution, "mode")) {
                case "reset" -> StoryVariableDefinition.EvolutionPolicy.RESET;
                case "rename" -> StoryVariableDefinition.EvolutionPolicy.RENAME;
                case "migrate" -> StoryVariableDefinition.EvolutionPolicy.MIGRATE;
                case "retain" -> StoryVariableDefinition.EvolutionPolicy.RETAIN;
                default -> throw invalid(resource, "dichiara una evolution policy non supportata");
            };
        String renameFrom = evolutionPolicy == StoryVariableDefinition.EvolutionPolicy.RENAME
            || evolutionPolicy == StoryVariableDefinition.EvolutionPolicy.MIGRATE
            || evolutionPolicy == StoryVariableDefinition.EvolutionPolicy.RETAIN
            ? namespaced(resource, evolution, "fromKey") : null;
        try {
            return switch (type) {
                case BOOLEAN -> new StoryVariableDefinition(key, type, scope,
                    new StoryValues.BooleanValue(bool(resource, body, "initialValue")),
                    null, null, null, null, null, Set.of(), evolutionPolicy, renameFrom);
                case INTEGER -> {
                    long initial = integer(resource, body, "initialValue");
                    Long min = optionalInteger(resource, constraints, "min");
                    Long max = optionalInteger(resource, constraints, "max");
                    var result = new StoryVariableDefinition(key, type, scope,
                        new StoryValues.IntegerValue(initial), min, max, null, null, null, Set.of(), evolutionPolicy, renameFrom);
                    result.normalizeAndValidate(result.initialValue());
                    yield result;
                }
                case DECIMAL -> {
                    BigDecimal initial = decimal(resource, body, "initialValue");
                    BigDecimal min = optionalDecimal(resource, constraints, "min");
                    BigDecimal max = optionalDecimal(resource, constraints, "max");
                    int scale = requiredInt(resource, constraints, "scale");
                    var result = new StoryVariableDefinition(key, type, scope,
                        new StoryValues.DecimalValue(StoryVariableDefinition.canonical(initial)),
                        null, null, min, max, scale, Set.of(), evolutionPolicy, renameFrom);
                    result.normalizeAndValidate(result.initialValue());
                    yield result;
                }
                case ENUM -> {
                    String initial = string(resource, body, "initialValue");
                    Set<String> values = strings(resource, constraints, "values");
                    var result = new StoryVariableDefinition(key, type, scope,
                        new StoryValues.EnumValue(initial), null, null, null, null, null, values, evolutionPolicy, renameFrom);
                    result.normalizeAndValidate(result.initialValue());
                    yield result;
                }
            };
        } catch (IllegalArgumentException error) {
            throw invalid(resource, error.getMessage());
        }
    }

    private static String string(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        JsonElement value = body.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()
            || value.getAsString().isBlank()) {
            throw invalid(resource, "non dichiara " + key);
        }
        return value.getAsString();
    }

    private static String namespaced(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        String value = string(resource, body, key);
        if (!value.matches("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}")) {
            throw invalid(resource, "dichiara un " + key + " non valido");
        }
        return value;
    }

    private static String uuid(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        String value = string(resource, body, key);
        try {
            return UUID.fromString(value).toString();
        } catch (IllegalArgumentException error) {
            throw invalid(resource, "dichiara un " + key + " non valido");
        }
    }

    private static boolean bool(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        JsonElement value = body.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isBoolean()) {
            throw invalid(resource, "non dichiara " + key);
        }
        return value.getAsBoolean();
    }

    private static long integer(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        JsonElement value = body.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isNumber()) {
            throw invalid(resource, "non dichiara " + key);
        }
        try { return new StoryValues.IntegerValue(value.getAsBigDecimal().longValueExact()).value(); }
        catch (ArithmeticException | IllegalArgumentException error) { throw invalid(resource, "dichiara un " + key + " non valido"); }
    }

    private static Long optionalInteger(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        return body.has(key) ? integer(resource, body, key) : null;
    }

    private static BigDecimal decimal(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        JsonElement value = body.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) {
            throw invalid(resource, "non dichiara " + key + " come decimal string");
        }
        try { return new BigDecimal(new StoryValues.DecimalValue(value.getAsString()).value()); }
        catch (IllegalArgumentException error) { throw invalid(resource, "dichiara un " + key + " non valido"); }
    }

    private static BigDecimal optionalDecimal(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        return body.has(key) ? decimal(resource, body, key) : null;
    }

    private static int requiredInt(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        long value = integer(resource, body, key);
        if (value < 0 || value > 8) throw invalid(resource, key + " deve essere compreso tra 0 e 8");
        return (int) value;
    }

    private static Set<String> strings(RuntimeResourceView resource, JsonObject body, String key)
        throws InvalidRuntimeResourceException {
        JsonElement element = body.get(key);
        if (element == null || !element.isJsonArray() || element.getAsJsonArray().isEmpty()) {
            throw invalid(resource, "non dichiara " + key);
        }
        Set<String> values = new LinkedHashSet<>();
        for (JsonElement value : element.getAsJsonArray()) {
            if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()
                || value.getAsString().isBlank() || !values.add(value.getAsString())) {
                throw invalid(resource, "dichiara " + key + " non validi");
            }
        }
        return Set.copyOf(values);
    }

    private static InvalidRuntimeResourceException invalid(RuntimeResourceView resource, String message) {
        return new InvalidRuntimeResourceException("La Variabile \"" + resource.key() + "\" " + message + ".");
    }

    private record ParsedVariables(String namespace, Map<String, StoryVariableDefinition> definitions) {}
}
