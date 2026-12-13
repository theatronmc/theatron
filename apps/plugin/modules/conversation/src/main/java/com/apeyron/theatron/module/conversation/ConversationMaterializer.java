package com.apeyron.theatron.module.conversation;

import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializer;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeMaterializerDescriptor;
import com.apeyron.theatron.api.runtime.RuntimeResourceKind;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import com.apeyron.theatron.api.conversation.ConversationText;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class ConversationMaterializer implements RuntimeMaterializer {
    public static final String RESOURCE_KIND = "conversation";
    private static final int MAX_REPLIES_PER_MESSAGE = 4;
    // v4: Message and Reply text carry typed Conversation Placeholder segments (ADR-0110).
    private static final int SCHEMA_VERSION = 4;
    private static final int MAX_MESSAGE_GRAPHEMES = 2000;
    private static final int MAX_SEGMENTS = 64;
    private static final int MAX_LINE_BREAKS = 24;
    private static final int MAX_LIST_ITEMS = 8;
    private static final Pattern GRAPHEME = Pattern.compile("\\X");
    private static final Pattern RGB = Pattern.compile("#[0-9A-F]{6}");
    private static final Pattern STORY_KEY = Pattern.compile("[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}");
    private static final RuntimeResourceKind RESOURCE = new RuntimeResourceKind(RESOURCE_KIND, SCHEMA_VERSION);

    private final ConversationRuntime runtime;

    public ConversationMaterializer(ConversationRuntime runtime) {
        this.runtime = runtime;
    }

    @Override
    public RuntimeMaterializerDescriptor descriptor() {
        return new RuntimeMaterializerDescriptor("conversations", RESOURCE, List.of());
    }

    @Override public Set<String> referenceKinds() { return Set.of("theatron:conversation"); }
    @Override public Map<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String> resolveReferences(
        RuntimeMaterializationContext context, List<RuntimeResourceView> resources,
        Set<com.apeyron.theatron.api.runtime.RuntimeResourceReference> requested) throws Exception {
        var result = new LinkedHashMap<com.apeyron.theatron.api.runtime.RuntimeResourceReference, String>();
        for (var conversation : parse(resources)) {
            var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:conversation", conversation.key());
            if (!requested.contains(reference)) continue;
            var source = new JsonObject(); source.addProperty("id", conversation.key());
            if (result.put(reference, java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(
                com.apeyron.theatron.api.runtime.CanonicalJson.serialize(source).getBytes(java.nio.charset.StandardCharsets.UTF_8)))) != null)
                throw new InvalidRuntimeResourceException("Duplicate conversation identity");
        }
        return Map.copyOf(result);
    }

    @Override
    public PreparedRuntimeMaterialization prepare(
        RuntimeMaterializationContext context,
        List<RuntimeResourceView> resources
    )
        throws InvalidRuntimeResourceException {
        List<ConversationDefinition> desired = parse(resources);
        var references = new java.util.HashSet<com.apeyron.theatron.api.runtime.RuntimeResourceReference>();
        for (var conversation : desired) for (var node : conversation.nodes().values()) if (node.action() != null)
            references.add(new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:flow-program", node.action().graphKey()));
        try {
            if (!context.references().resolve(references).keySet().containsAll(references)) throw new IllegalStateException("Missing action program");
        } catch (Exception failure) { throw new InvalidRuntimeResourceException("Conversation action programs are unavailable"); }
        return new PreparedRuntimeMaterialization() {
            private boolean switched;
            @Override public String id() { return "conversations"; }
            @Override public void apply() {}
            @Override public void publish() {}
            @Override public void finalizePublication() { switched = true; runtime.replaceAll(desired); }
            @Override public void compensate(
                RuntimeMaterializationContext previousContext,
                List<RuntimeResourceView> previousResources
            ) {
                if (!switched) return;
                try {
                    runtime.replaceAll(parse(previousResources));
                    switched = false;
                } catch (InvalidRuntimeResourceException e) {
                    throw new IllegalStateException(e.getMessage(), e);
                }
            }
        };
    }

    static List<ConversationDefinition> parse(List<RuntimeResourceView> resources)
        throws InvalidRuntimeResourceException {
        List<ConversationDefinition> out = new ArrayList<>();
        for (RuntimeResourceView resource : resources) out.add(parse(resource));
        return List.copyOf(out);
    }

    private static ConversationDefinition parse(RuntimeResourceView resource)
        throws InvalidRuntimeResourceException {
        if (!RESOURCE_KIND.equals(resource.kind()) || resource.schemaVersion() != SCHEMA_VERSION) {
            throw incompatibleVersion(resource.key());
        }
        JsonObject body = resource.body();
        JsonElement embeddedVersion = body.get("schemaVersion");
        if (embeddedVersion == null || !embeddedVersion.isJsonPrimitive()
            || !embeddedVersion.getAsJsonPrimitive().isNumber()
            || embeddedVersion.getAsInt() != SCHEMA_VERSION) {
            throw incompatibleVersion(resource.key());
        }
        String id = string(body, "id", resource.key());
        String title = string(body, "title", id);
        String root = string(body, "rootMessageId", "");
        Map<String, ConversationDefinition.Node> nodes = new LinkedHashMap<>();
        for (JsonElement raw : array(body, "nodes")) {
            if (!raw.isJsonObject()) continue;
            JsonObject node = raw.getAsJsonObject();
            String nodeId = string(node, "id", "");
            String kind = string(node, "kind", "");
            if (nodeId.isBlank() || (!"message".equals(kind) && !"reply".equals(kind) && !"action".equals(kind) && !"condition".equals(kind))) throw new InvalidRuntimeResourceException("Invalid Conversation node");
            Set<String> allowedFields = switch (kind) {
                case "message" -> Set.of("id", "kind", "text");
                case "reply" -> Set.of("id", "kind", "text");
                case "action" -> Set.of("id", "kind", "program", "rewardPolicy");
                case "condition" -> Set.of("id", "kind", "condition");
                default -> Set.of();
            };
            for (String field : node.keySet()) if (!allowedFields.contains(field)) {
                throw new InvalidRuntimeResourceException("Il dialogo \"" + title
                    + "\" contiene un campo nodo non supportato: " + field + ".");
            }
            com.apeyron.theatron.api.conversation.ConversationActionExecutor.Action action = null;
            if ("action".equals(kind)) {
                try {
                    JsonObject program = object(node, "program");
                    if (program == null || !program.keySet().equals(Set.of("key", "root"))) throw new IllegalArgumentException("Invalid program");
                    JsonObject policy = object(node, "rewardPolicy");
                    String mode = policy == null ? "always" : string(policy, "mode", "");
                    var rewardMode = com.apeyron.theatron.api.conversation.ConversationActionExecutor.RewardMode.valueOf(mode.replace('-', '_').toUpperCase(java.util.Locale.ROOT));
                    if (policy != null && !policy.keySet().equals("cooldown-per-player".equals(mode) ? Set.of("mode", "cooldownSeconds") : Set.of("mode"))) throw new IllegalArgumentException("Invalid policy");
                    long cooldown = "cooldown-per-player".equals(mode) ? policy.get("cooldownSeconds").getAsBigDecimal().longValueExact() : 0;
                    action = new com.apeyron.theatron.api.conversation.ConversationActionExecutor.Action(string(program, "key", ""), string(program, "root", ""), rewardMode, cooldown);
                } catch (RuntimeException invalid) { throw new InvalidRuntimeResourceException("Invalid compiled Conversation action: " + nodeId); }
            }
            if ("condition".equals(kind)) {
                validateCondition(node.get("condition"), 1, new int[] {0});
            }
            if (nodes.containsKey(nodeId)) throw new InvalidRuntimeResourceException("Duplicate Conversation node");
            ConversationText text = "message".equals(kind) ? conversationText(node, title, nodeId)
                : "reply".equals(kind) ? replyText(node, title, nodeId) : null;
            nodes.put(nodeId, new ConversationDefinition.Node(nodeId, kind, text, action, objectCopy(node, "condition")));
        }
        if (!nodes.containsKey(root)) {
            throw new InvalidRuntimeResourceException("Il dialogo \"" + title + "\" non ha un nodo iniziale valido.");
        }
        Map<String, List<String>> children = new LinkedHashMap<>();
        Map<String, Map<String, String>> branches = new LinkedHashMap<>();
        for (JsonElement raw : array(body, "edges")) {
            if (!raw.isJsonObject()) continue;
            JsonObject edge = raw.getAsJsonObject();
            String source = string(edge, "source", "");
            String target = string(edge, "target", "");
            if (!nodes.containsKey(source) || !nodes.containsKey(target)) throw new InvalidRuntimeResourceException("Missing Conversation edge node");
            if ("condition".equals(nodes.get(source).kind())) {
                String branch = string(edge, "branch", "");
                if (!Set.of("true", "false").contains(branch)
                    || branches.computeIfAbsent(source, ignored -> new LinkedHashMap<>()).putIfAbsent(branch, target) != null) {
                    throw new InvalidRuntimeResourceException("Invalid or duplicate Conversation branch");
                }
            } else if (edge.has("branch")) throw new InvalidRuntimeResourceException("Branch on non-condition node");
            children.computeIfAbsent(source, ignored -> new ArrayList<>()).add(target);
        }
        for (ConversationDefinition.Node node : nodes.values()) {
            if (!"message".equals(node.kind())) continue;
            long replies = children.getOrDefault(node.id(), List.of()).stream()
                .map(nodes::get)
                .filter(child -> child != null && "reply".equals(child.kind()))
                .count();
            if (replies > MAX_REPLIES_PER_MESSAGE) {
                throw new InvalidRuntimeResourceException("Il messaggio \"" + node.id()
                    + "\" supera il limite di 4 risposte.");
            }
        }
        validateTree(root, nodes, children);
        Map<String, Map<String, String>> frozenBranches = new LinkedHashMap<>();
        branches.forEach((key, value) -> frozenBranches.put(key, Map.copyOf(value)));
        return new ConversationDefinition(resource.key(), id, title, root, Map.copyOf(nodes), freeze(children), Map.copyOf(frozenBranches));
    }

    private static void validateTree(String root, Map<String, ConversationDefinition.Node> nodes, Map<String, List<String>> children)
        throws InvalidRuntimeResourceException {
        if (!"message".equals(nodes.get(root).kind())) throw new InvalidRuntimeResourceException("Conversation root must be a Message");
        Set<String> visited = new java.util.HashSet<>();
        java.util.ArrayDeque<String> queue = new java.util.ArrayDeque<>(); queue.add(root);
        while (!queue.isEmpty()) {
            String id = queue.removeFirst();
            if (!visited.add(id)) throw new InvalidRuntimeResourceException("Conversation cycle or shared child");
            var node = nodes.get(id);
            List<String> successors = children.getOrDefault(id, List.of());
            long replies = successors.stream().filter(child -> "reply".equals(nodes.get(child).kind())).count();
            if ("message".equals(node.kind())) {
                if (replies > 0 ? replies != successors.size() || replies > MAX_REPLIES_PER_MESSAGE : successors.size() > 1)
                    throw new InvalidRuntimeResourceException("Invalid Message continuation");
            } else if (replies > 0 || successors.size() > ("condition".equals(node.kind()) ? 2 : 1)) {
                throw new InvalidRuntimeResourceException("Invalid Conversation continuation");
            }
            queue.addAll(successors);
        }
        if (visited.size() != nodes.size()) throw new InvalidRuntimeResourceException("Unreachable Conversation node");
    }

    private static void validateCondition(JsonElement raw, int depth, int[] count) throws InvalidRuntimeResourceException {
        if (depth > 8 || raw == null || !raw.isJsonObject()) throw new InvalidRuntimeResourceException("Invalid Conversation condition");
        JsonObject condition = raw.getAsJsonObject();
        String op = string(condition, "op", "");
        if (Set.of("and", "or").contains(op)) {
            JsonArray parts = array(condition, "conditions");
            if (parts.isEmpty() || parts.size() > 64) throw new InvalidRuntimeResourceException("Empty Conversation condition");
            for (JsonElement part : parts) validateCondition(part, depth + 1, count);
        } else if ("not".equals(op)) validateCondition(condition.get("condition"), depth + 1, count);
        else {
            if (!Set.of("eq", "neq", "gt", "gte", "lt", "lte").contains(op)) throw new InvalidRuntimeResourceException("Invalid condition operator");
            if ((count[0] += 2) > 64) throw new InvalidRuntimeResourceException("Condition operand budget exceeded");
            for (String side : List.of("left", "right")) {
                JsonObject operand = object(condition, side);
                if (operand == null) throw new InvalidRuntimeResourceException("Missing condition operand");
                String kind = string(operand, "kind", "");
                if ("literal".equals(kind)) {
                    if (!operand.has("value") || !operand.get("value").isJsonPrimitive()) throw new InvalidRuntimeResourceException("Invalid literal");
                } else if ("variable".equals(kind) || "external".equals(kind)) {
                    if (string(operand, "variable".equals(kind) ? "variableKey" : "externalKey", "").isBlank()) throw new InvalidRuntimeResourceException("Missing condition reference");
                } else throw new InvalidRuntimeResourceException("Invalid condition operand");
            }
        }
    }

    private static Map<String, List<String>> freeze(Map<String, List<String>> source) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        source.forEach((key, value) -> out.put(key, List.copyOf(value)));
        return Map.copyOf(out);
    }

    private static JsonArray array(JsonObject source, String key) {
        JsonElement value = source.get(key);
        return value != null && value.isJsonArray() ? value.getAsJsonArray() : new JsonArray();
    }

    private static String string(JsonObject source, String key, String fallback) {
        JsonElement value = source.get(key);
        if (value == null || !value.isJsonPrimitive() || !value.getAsJsonPrimitive().isString()) return fallback;
        String raw = value.getAsString();
        return raw.isBlank() ? fallback : raw;
    }

    private static JsonObject object(JsonObject source, String key) {
        JsonElement value = source.get(key);
        return value != null && value.isJsonObject() ? value.getAsJsonObject() : null;
    }

    private static JsonObject objectCopy(JsonObject source, String key) {
        JsonObject value = object(source, key);
        return value == null ? null : value.deepCopy();
    }

    private static ConversationText conversationText(JsonObject node, String title, String nodeId)
        throws InvalidRuntimeResourceException {
        JsonElement raw = node.get("text");
        if (raw == null || !raw.isJsonObject()) return invalidText(title, nodeId);
        JsonObject text = raw.getAsJsonObject();
        if (!text.keySet().equals(Set.of("segments"))) return invalidText(title, nodeId);
        JsonElement rawSegments = text.get("segments");
        if (rawSegments == null || !rawSegments.isJsonArray()) return invalidText(title, nodeId);
        JsonArray segments = rawSegments.getAsJsonArray();
        List<ConversationText.Segment> parsed = new ArrayList<>();
        StringBuilder visibleProse = new StringBuilder();
        int breaks = 0;
        int listItems = 0;
        for (int segmentIndex = 0; segmentIndex < segments.size(); segmentIndex++) {
            JsonElement rawSegment = segments.get(segmentIndex);
            if (!rawSegment.isJsonObject()) return invalidText(title, nodeId);
            JsonObject segment = rawSegment.getAsJsonObject();
            String kind = string(segment, "kind", "");
            if ("lineBreak".equals(kind)) {
                if (!segment.keySet().equals(Set.of("kind"))) return invalidText(title, nodeId);
                breaks++;
                parsed.add(ConversationText.LineBreakSegment.INSTANCE);
                continue;
            }
            if ("list".equals(kind)) {
                if (!segment.keySet().equals(Set.of("kind", "listType", "items"))) return invalidText(title, nodeId);
                String rawListType = requiredString(segment, "listType");
                ConversationText.ListKind listKind = "ordered".equals(rawListType)
                    ? ConversationText.ListKind.ORDERED
                    : "unordered".equals(rawListType) ? ConversationText.ListKind.UNORDERED : null;
                JsonElement rawItems = segment.get("items");
                if (listKind == null || rawItems == null || !rawItems.isJsonArray()) return invalidText(title, nodeId);
                JsonArray items = rawItems.getAsJsonArray();
                if (segmentIndex > 0 && !hasKind(segments.get(segmentIndex - 1), "lineBreak")) breaks++;
                if (segmentIndex < segments.size() - 1 && !hasKind(segments.get(segmentIndex + 1), "lineBreak")) breaks++;
                listItems += items.size();
                breaks += Math.max(0, items.size() - 1);
                List<List<ConversationText.Segment>> parsedItems = new ArrayList<>();
                for (JsonElement rawItem : items) {
                    if (!rawItem.isJsonObject()) return invalidText(title, nodeId);
                    JsonObject item = rawItem.getAsJsonObject();
                    if (!item.keySet().equals(Set.of("segments")) || !item.get("segments").isJsonArray()) {
                        return invalidText(title, nodeId);
                    }
                    JsonArray inlineSegments = item.getAsJsonArray("segments");
                    List<ConversationText.Segment> parsedItem = new ArrayList<>();
                    int proseBefore = visibleProse.length();
                    for (JsonElement rawInline : inlineSegments) {
                        if (!rawInline.isJsonObject()) return invalidText(title, nodeId);
                        JsonObject inline = rawInline.getAsJsonObject();
                        if ("lineBreak".equals(string(inline, "kind", ""))) {
                            if (!inline.keySet().equals(Set.of("kind"))) return invalidText(title, nodeId);
                            breaks++;
                            parsedItem.add(ConversationText.LineBreakSegment.INSTANCE);
                            continue;
                        }
                        ConversationText.Segment parsedInline = inlineSegment(inline, visibleProse);
                        if (parsedInline == null || adjacentEquivalent(parsedItem, parsedInline)) return invalidText(title, nodeId);
                        parsedItem.add(parsedInline);
                    }
                    if (visibleProse.length() == proseBefore) return invalidText(title, nodeId);
                    parsedItems.add(parsedItem);
                }
                parsed.add(new ConversationText.ListSegment(listKind, parsedItems));
                continue;
            }
            ConversationText.Segment parsedSegment = inlineSegment(segment, visibleProse);
            if (parsedSegment == null || adjacentEquivalent(parsed, parsedSegment)) return invalidText(title, nodeId);
            parsed.add(parsedSegment);
        }
        int visible = graphemeCount(visibleProse.toString());
        if (visible == 0 || visible > MAX_MESSAGE_GRAPHEMES || breaks > MAX_LINE_BREAKS
            || listItems > MAX_LIST_ITEMS || authoredSegmentCount(parsed) > MAX_SEGMENTS) {
            return invalidText(title, nodeId);
        }
        return new ConversationText(parsed);
    }

    private static ConversationText.Segment inlineSegment(JsonObject segment, StringBuilder visibleProse) {
        return switch (string(segment, "kind", "")) {
            case "value", "variable", "external" -> valueSegment(segment, visibleProse);
            default -> textSegment(segment, visibleProse);
        };
    }

    /**
     * A Conversation Placeholder or Story value counts toward the text budget as its authored
     * `{token}` (ADR-0110, ADR-0137).
     */
    private static ConversationText.Segment valueSegment(JsonObject segment, StringBuilder visibleProse) {
        String kind = string(segment, "kind", "");
        boolean placeholder = "value".equals(kind);
        if (!Set.of("kind", placeholder ? "value" : "key", "decorations", "paint").containsAll(segment.keySet())) return null;
        String raw = requiredString(segment, placeholder ? "value" : "key");
        ConversationText.Value value = placeholder ? placeholder(raw) : null;
        ConversationText.StoryRef ref = placeholder ? null : storyRef(kind, raw);
        if (value == null && ref == null) return null;
        ConversationText.Decorations decorations = decorations(segment);
        if (decorations == null) return null;
        ConversationText.Paint paint = paint(segment);
        if (segment.has("paint") && paint == null) return null;
        if (paint != null && paint.kind() == ConversationText.PaintKind.SOLID
            && paint.colors().getFirst().equals("#FFFFFF")) return null;
        visibleProse.append('{').append(placeholder ? raw : kind + ":" + raw).append('}');
        return placeholder ? new ConversationText.ValueSegment(value, decorations, paint)
            : new ConversationText.StoryValueSegment(ref, raw, decorations, paint);
    }

    private static ConversationText.StoryRef storyRef(String kind, String key) {
        if (key == null || !STORY_KEY.matcher(key).matches()) return null;
        return "variable".equals(kind) ? ConversationText.StoryRef.VARIABLE : ConversationText.StoryRef.EXTERNAL;
    }

    private static ConversationText.Value placeholder(String raw) {
        if ("player".equals(raw)) return ConversationText.Value.PLAYER;
        if ("npc".equals(raw)) return ConversationText.Value.NPC;
        return null;
    }

    /** Reply text is an ordered list of unformatted text and Conversation Placeholder parts. */
    private static ConversationText replyText(JsonObject node, String title, String nodeId)
        throws InvalidRuntimeResourceException {
        JsonElement raw = node.get("text");
        if (raw == null || !raw.isJsonArray() || raw.getAsJsonArray().isEmpty()) throw invalidReply(title, nodeId);
        List<ConversationText.Segment> parts = new ArrayList<>();
        for (JsonElement rawPart : raw.getAsJsonArray()) {
            if (!rawPart.isJsonObject()) throw invalidReply(title, nodeId);
            JsonObject part = rawPart.getAsJsonObject();
            String kind = string(part, "kind", "");
            if ("text".equals(kind) && part.keySet().equals(Set.of("kind", "text"))) {
                String text = requiredString(part, "text");
                // Reply text stays plain as in v3: choices render literally, line breaks included.
                if (text == null || text.isEmpty()) throw invalidReply(title, nodeId);
                parts.add(ConversationText.TextSegment.text(text, ConversationText.Decorations.NONE, null));
            } else if ("value".equals(kind) && part.keySet().equals(Set.of("kind", "value"))) {
                ConversationText.Value value = placeholder(requiredString(part, "value"));
                if (value == null) throw invalidReply(title, nodeId);
                parts.add(new ConversationText.ValueSegment(value, ConversationText.Decorations.NONE, null));
            } else if (("variable".equals(kind) || "external".equals(kind)) && part.keySet().equals(Set.of("kind", "key"))) {
                String key = requiredString(part, "key");
                ConversationText.StoryRef ref = storyRef(kind, key);
                if (ref == null) throw invalidReply(title, nodeId);
                parts.add(new ConversationText.StoryValueSegment(ref, key, ConversationText.Decorations.NONE, null));
            } else {
                throw invalidReply(title, nodeId);
            }
        }
        return new ConversationText(parts);
    }

    private static InvalidRuntimeResourceException invalidReply(String title, String nodeId) {
        return new InvalidRuntimeResourceException("Il dialogo \"" + title
            + "\" contiene una risposta non valida: " + nodeId + ".");
    }

    private static ConversationText.TextSegment textSegment(JsonObject segment, StringBuilder visibleProse) {
        if (!"text".equals(string(segment, "kind", ""))) return null;
            if (!Set.of("kind", "text", "decorations", "paint").containsAll(segment.keySet())) {
                return null;
            }
            String prose = requiredString(segment, "text");
            if (prose == null || prose.isEmpty() || prose.matches("(?s).*\\R.*")) return null;
            visibleProse.append(prose);
            ConversationText.Decorations decorations = decorations(segment);
            if (decorations == null) return null;
            ConversationText.Paint paint = paint(segment);
            if (segment.has("paint") && paint == null) return null;
            if (paint != null && paint.kind() == ConversationText.PaintKind.SOLID
                && paint.colors().getFirst().equals("#FFFFFF")) return null;
        return ConversationText.TextSegment.text(prose, decorations, paint);
    }

    private static boolean adjacentEquivalent(
        List<ConversationText.Segment> segments,
        ConversationText.Segment segment
    ) {
        // Text–value–text in one formatting is valid: only two prose neighbours must be merged.
        ConversationText.Segment previous = segments.isEmpty() ? null : segments.getLast();
        return segment instanceof ConversationText.TextSegment candidate
            && previous instanceof ConversationText.TextSegment text
            && text.decorations().equals(candidate.decorations())
            && java.util.Objects.equals(text.paint(), candidate.paint());
    }

    /**
     * The segment budget counts text as authored (ADR-0110): publication splits one authored segment
     * around each placeholder, so a value and its same-formatted neighbours count once.
     */
    private static int authoredSegmentCount(List<ConversationText.Segment> segments) {
        int count = 0;
        ConversationText.Segment previous = null;
        for (ConversationText.Segment segment : segments) {
            if (segment instanceof ConversationText.ListSegment list) {
                count++;
                for (List<ConversationText.Segment> item : list.items()) count += authoredSegmentCount(item);
            } else if (!compiledFromOneSegment(previous, segment)) {
                count++;
            }
            previous = segment;
        }
        return count;
    }

    private static boolean compiledFromOneSegment(ConversationText.Segment previous, ConversationText.Segment current) {
        if (!isValue(previous) && !isValue(current)) return false;
        List<Object> style = style(previous);
        return style != null && style.equals(style(current));
    }

    private static List<Object> style(ConversationText.Segment segment) {
        if (segment instanceof ConversationText.TextSegment text) return java.util.Arrays.asList(text.decorations(), text.paint());
        if (segment instanceof ConversationText.ValueSegment value) return java.util.Arrays.asList(value.decorations(), value.paint());
        if (segment instanceof ConversationText.StoryValueSegment value) return java.util.Arrays.asList(value.decorations(), value.paint());
        return null;
    }

    private static boolean isValue(ConversationText.Segment segment) {
        return segment instanceof ConversationText.ValueSegment || segment instanceof ConversationText.StoryValueSegment;
    }

    private static boolean hasKind(JsonElement value, String kind) {
        return value.isJsonObject() && kind.equals(string(value.getAsJsonObject(), "kind", ""));
    }

    private static ConversationText.Decorations decorations(JsonObject segment) {
        if (!segment.has("decorations")) return ConversationText.Decorations.NONE;
        JsonElement raw = segment.get("decorations");
        if (!raw.isJsonObject()) return null;
        JsonObject value = raw.getAsJsonObject();
        if (!Set.of("bold", "italic", "underline", "strikethrough").containsAll(value.keySet())) {
            return null;
        }
        try {
            return new ConversationText.Decorations(
                enabledDecoration(value, "bold"), enabledDecoration(value, "italic"),
                enabledDecoration(value, "underline"), enabledDecoration(value, "strikethrough"));
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private static ConversationText.Paint paint(JsonObject segment) {
        if (!segment.has("paint")) return null;
        JsonElement raw = segment.get("paint");
        if (!raw.isJsonObject()) return null;
        JsonObject value = raw.getAsJsonObject();
        String kind = string(value, "kind", "");
        if ("solid".equals(kind)) {
            if (!value.keySet().equals(Set.of("kind", "color"))) return null;
            String color = requiredString(value, "color");
            return color != null && RGB.matcher(color).matches()
                ? new ConversationText.Paint(ConversationText.PaintKind.SOLID, List.of(color)) : null;
        }
        if ("rainbow".equals(kind)) {
            return value.keySet().equals(Set.of("kind"))
                ? new ConversationText.Paint(ConversationText.PaintKind.RAINBOW, List.of()) : null;
        }
        return null;
    }

    private static boolean enabledDecoration(JsonObject source, String key) {
        if (!source.has(key)) return false;
        JsonElement value = source.get(key);
        if (!value.isJsonPrimitive() || !value.getAsJsonPrimitive().isBoolean() || !value.getAsBoolean()) {
            throw new IllegalArgumentException();
        }
        return true;
    }

    private static String requiredString(JsonObject source, String key) {
        JsonElement value = source.get(key);
        return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
            ? value.getAsString() : null;
    }

    private static int graphemeCount(String value) {
        int count = 0;
        Matcher matcher = GRAPHEME.matcher(value);
        while (matcher.find()) count++;
        return count;
    }

    private static ConversationText invalidText(String title, String nodeId)
        throws InvalidRuntimeResourceException {
        throw new InvalidRuntimeResourceException("Il messaggio \"" + nodeId + "\" del dialogo \""
            + title + "\" contiene testo formattato non valido.");
    }

    private static InvalidRuntimeResourceException incompatibleVersion(String key) {
        return new InvalidRuntimeResourceException("La conversazione \"" + key
            + "\" non rispetta la versione corrente del contratto runtime.");
    }
}
