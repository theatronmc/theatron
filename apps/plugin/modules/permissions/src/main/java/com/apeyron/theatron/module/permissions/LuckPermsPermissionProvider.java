package com.apeyron.theatron.module.permissions;

import com.apeyron.theatron.api.permission.PermissionProvider;
import com.apeyron.theatron.api.permission.PermissionProviderStatus;
import com.apeyron.theatron.api.permission.PermissionProviderSnapshot;
import com.apeyron.theatron.api.permission.PermissionProviderUserPage;
import com.apeyron.theatron.api.permission.PermissionPlayerAction;
import com.apeyron.theatron.api.permission.PermissionPlayerActionResult;
import com.apeyron.theatron.api.Registration;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.luckperms.api.LuckPerms;
import net.luckperms.api.context.ImmutableContextSet;
import net.luckperms.api.model.group.Group;
import net.luckperms.api.model.user.User;
import net.luckperms.api.node.Node;
import net.luckperms.api.node.NodeBuilder;
import net.luckperms.api.node.types.DisplayNameNode;
import net.luckperms.api.node.types.InheritanceNode;
import net.luckperms.api.node.types.MetaNode;
import net.luckperms.api.node.types.PermissionNode;
import net.luckperms.api.node.types.PrefixNode;
import net.luckperms.api.node.types.SuffixNode;
import net.luckperms.api.node.types.WeightNode;
import net.luckperms.api.track.Track;
import org.bukkit.entity.Player;
import net.luckperms.api.event.user.UserDataRecalculateEvent;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import java.io.File;

/** The only class in the runtime path that owns a LuckPerms API object. */
final class LuckPermsPermissionProvider implements PermissionProvider, PermissionPresentationSource {
    private final LuckPerms api;
    private final PermissionProviderStatus status;
    private final PermissionUserSnapshotStore userSnapshots;

    LuckPermsPermissionProvider(LuckPerms api, PermissionProviderStatus status, File snapshotDirectory) {
        this.api = api;
        this.status = status;
        this.userSnapshots = new PermissionUserSnapshotStore(snapshotDirectory);
    }

    LuckPerms api() {
        return api;
    }

    @Override
    public PermissionPresentation effectivePresentation(Player player) {
        User user = api.getUserManager().getUser(player.getUniqueId());
        if (user == null) return PermissionPresentation.empty();
        var metadata = user.getCachedData().getMetaData(api.getContextManager().getQueryOptions(player));
        String prefix = metadata.getPrefix();
        String suffix = metadata.getSuffix();
        return new PermissionPresentation(
            prefix == null || prefix.isEmpty() ? net.kyori.adventure.text.Component.empty() : PermissionMetaCodec.component(prefix),
            suffix == null || suffix.isEmpty() ? net.kyori.adventure.text.Component.empty() : PermissionMetaCodec.component(suffix));
    }

    @Override
    public Registration onInvalidated(Consumer<UUID> listener) {
        var subscription = api.getEventBus().subscribe(
            UserDataRecalculateEvent.class,
            event -> listener.accept(event.getUser().getUniqueId()));
        return subscription::close;
    }

    @Override
    public PermissionProviderStatus status() {
        return status;
    }

    @Override
    public PermissionProviderSnapshot snapshot() throws Exception {
        api.getGroupManager().loadAllGroups().get();
        api.getTrackManager().loadAllTracks().get();
        JsonObject state = new JsonObject();
        JsonArray roles = new JsonArray();
        api.getGroupManager().getLoadedGroups().stream()
            .filter(group -> !group.getName().equals("default"))
            .sorted(Comparator.comparing(Group::getName))
            .forEach(group -> roles.add(role(group)));
        JsonArray tracks = new JsonArray();
        api.getTrackManager().getLoadedTracks().stream()
            .sorted(Comparator.comparing(Track::getName))
            .forEach(track -> tracks.add(track(track)));
        state.add("roles", roles);
        state.add("tracks", tracks);
        Group fixedDefault = api.getGroupManager().getGroup("default");
        state.addProperty("defaultRoleId", defaultRoleId(fixedDefault));
        JsonArray defaultNodes = new JsonArray();
        if (fixedDefault != null) fixedDefault.getDistinctNodes().stream().sorted(Comparator.comparing(LuckPermsPermissionProvider::nodeIdentity)).forEach(node -> defaultNodes.add(node(node)));
        state.add("providerDefaultNodes", defaultNodes);
        return new PermissionProviderSnapshot(fingerprint(state), state);
    }

    @Override
    public PermissionProviderSnapshot snapshotFor(JsonObject desired) throws Exception {
        PermissionProviderSnapshot structural = snapshot();
        JsonObject before = structural.state().deepCopy();
        before.add("candidateRoleKeys", providerKeys(desired, "roles"));
        before.add("candidateTrackKeys", providerKeys(desired, "tracks"));
        if (!desired.has("retirements") || desired.getAsJsonArray("retirements").isEmpty()) {
            return new PermissionProviderSnapshot(structural.fingerprint(), before);
        }
        java.util.Set<String> affectedGroups = new java.util.HashSet<>();
        java.util.Set<UUID> affectedUsers = new java.util.TreeSet<>(Comparator.comparing(UUID::toString));
        for (JsonElement item : desired.getAsJsonArray("retirements")) {
            JsonObject retirement = item.getAsJsonObject();
            affectedGroups.add(string(retirement, "providerKey"));
            if (retirement.has("replacementProviderKey") && !retirement.get("replacementProviderKey").isJsonNull()) {
                affectedGroups.add(retirement.get("replacementProviderKey").getAsString());
            }
            if (!retirement.has("playerUuids") || !retirement.get("playerUuids").isJsonArray()
                || retirement.getAsJsonArray("playerUuids").size() > 1_000) {
                throw new IllegalArgumentException("retirement player snapshot is missing or exceeds 1000 users");
            }
            for (JsonElement uuid : retirement.getAsJsonArray("playerUuids")) affectedUsers.add(UUID.fromString(uuid.getAsString()));
        }
        JsonArray users = new JsonArray();
        for (UUID uuid : affectedUsers) {
            User user = api.getUserManager().loadUser(uuid).get();
            JsonArray memberships = new JsonArray();
            user.getNodes(net.luckperms.api.node.NodeType.INHERITANCE).stream()
                .filter(node -> affectedGroups.contains(node.getGroupName()))
                .sorted(Comparator.comparing(LuckPermsPermissionProvider::nodeIdentity))
                .forEach(node -> memberships.add(node(node)));
            if (!memberships.isEmpty()) {
                JsonObject entry = new JsonObject(); entry.addProperty("uuid", uuid.toString());
                entry.add("memberships", memberships); users.add(entry);
            }
        }
        before.add("retirementUsers", users);
        JsonArray groups = new JsonArray(); affectedGroups.stream().sorted().forEach(groups::add);
        before.add("retirementGroups", groups);
        return new PermissionProviderSnapshot(structural.fingerprint(), before);
    }

    @Override
    public void apply(JsonObject desired) throws Exception {
        JsonObject baseline = desired.has("managedBaseline") && desired.get("managedBaseline").isJsonObject()
            ? desired.getAsJsonObject("managedBaseline") : emptyState();
        Map<String, String> roleKeys = roleKeys(desired.getAsJsonArray("roles"));
        for (JsonElement element : desired.getAsJsonArray("roles")) {
            JsonObject role = element.getAsJsonObject();
            Group group = api.getGroupManager().createAndLoadGroup(string(role, "providerKey")).get();
            replaceManagedNodes(group, nodes(role, roleKeys), baselineNodes(baseline, string(role, "providerKey")));
            api.getGroupManager().saveGroup(group).get();
        }
        projectDefault(desired, baseline, roleKeys);
        applyTracks(desired, baseline);
        retire(desired);
    }

    @Override
    public void restore(PermissionProviderSnapshot before) throws Exception {
        JsonObject state = before.state();
        java.util.Set<String> priorGroups = new java.util.HashSet<>();
        for (JsonElement item : state.getAsJsonArray("roles")) priorGroups.add(string(item.getAsJsonObject(), "providerKey"));
        for (JsonElement item : state.getAsJsonArray("candidateRoleKeys")) {
            String key = item.getAsString();
            Group current = api.getGroupManager().getGroup(key);
            if (current != null && !key.equals("default") && !priorGroups.contains(key)) api.getGroupManager().deleteGroup(current).get();
        }
        for (JsonElement element : state.getAsJsonArray("roles")) {
            JsonObject role = element.getAsJsonObject();
            Group group = api.getGroupManager().createAndLoadGroup(string(role, "providerKey")).get();
            replaceExact(group, rawNodes(role));
            api.getGroupManager().saveGroup(group).get();
        }
        Group fixedDefault = api.getGroupManager().createAndLoadGroup("default").get();
        JsonObject fixed = new JsonObject(); fixed.add("providerNodes", state.has("providerDefaultNodes") ? state.get("providerDefaultNodes").deepCopy() : new JsonArray());
        replaceExact(fixedDefault, rawNodes(fixed));
        api.getGroupManager().saveGroup(fixedDefault).get();
        replaceTracks(state);
        java.util.Set<String> priorTracks = new java.util.HashSet<>();
        for (JsonElement item : state.getAsJsonArray("tracks")) priorTracks.add(string(item.getAsJsonObject(), "providerKey"));
        for (JsonElement item : state.getAsJsonArray("candidateTrackKeys")) {
            String key = item.getAsString();
            Track current = api.getTrackManager().getTrack(key);
            if (current != null && !priorTracks.contains(key)) api.getTrackManager().deleteTrack(current).get();
        }
        restoreRetirementUsers(state);
    }

    private void restoreRetirementUsers(JsonObject state) throws Exception {
        if (!state.has("retirementUsers")) return;
        java.util.Set<String> groups = new java.util.HashSet<>();
        for (JsonElement item : state.getAsJsonArray("retirementGroups")) groups.add(item.getAsString());
        for (JsonElement item : state.getAsJsonArray("retirementUsers")) {
            JsonObject saved = item.getAsJsonObject();
            User user = api.getUserManager().loadUser(UUID.fromString(string(saved, "uuid"))).get();
            for (InheritanceNode current : List.copyOf(user.getNodes(net.luckperms.api.node.NodeType.INHERITANCE))) {
                if (groups.contains(current.getGroupName())) user.data().remove(current);
            }
            for (JsonElement node : saved.getAsJsonArray("memberships")) {
                JsonObject raw = node.getAsJsonObject();
                user.data().add(scoped(InheritanceNode.builder(string(raw, "group")).value(raw.get("value").getAsBoolean()), raw));
            }
            api.getUserManager().saveUser(user).get();
        }
    }

    @Override
    public PermissionProviderUserPage users(String snapshotId, String cursor, int limit) throws Exception {
        int offset;
        try { offset = cursor == null || cursor.isBlank() ? 0 : Integer.parseInt(cursor); }
        catch (NumberFormatException invalid) { throw new IllegalArgumentException("invalid user cursor"); }
        if (offset < 0 || limit < 1 || limit > 200) throw new IllegalArgumentException("invalid user page bound");
        List<UUID> ids = userIds(snapshotId);
        int end = Math.min(ids.size(), offset + limit);
        JsonArray users = new JsonArray();
        for (int index = offset; index < end; index++) users.add(user(api.getUserManager().loadUser(ids.get(index)).get()));
        boolean complete = end >= ids.size();
        return new PermissionProviderUserPage(users, complete ? null : String.valueOf(end), ids.size(), complete);
    }

    int userCount(String snapshotId) throws Exception { return userIds(snapshotId).size(); }

    @Override public void closeUserSnapshot(String snapshotId) throws Exception { userSnapshots.close(snapshotId); }

    private List<UUID> userIds(String snapshotId) throws Exception {
        List<UUID> existing = userSnapshots.find(snapshotId);
        if (existing != null) return existing;
        return userSnapshots.getOrCreate(snapshotId, api.getUserManager().getUniqueUsers().get().stream().toList());
    }

    @Override
    public PermissionPlayerActionResult act(PermissionPlayerAction action) throws Exception {
        User user = api.getUserManager().loadUser(action.playerUuid()).get();
        if (action.type() == PermissionPlayerAction.Type.ASSIGN || action.type() == PermissionPlayerAction.Type.REMOVE) {
            if (api.getGroupManager().loadGroup(action.providerKey()).get().isEmpty()) return new PermissionPlayerActionResult(false, "missing-binding", null, null);
            boolean changed;
            if (action.type() == PermissionPlayerAction.Type.ASSIGN) {
                changed = user.data().add(InheritanceNode.builder(action.providerKey()).build()).wasSuccessful();
            } else {
                changed = false;
                for (InheritanceNode membership : List.copyOf(user.getNodes(net.luckperms.api.node.NodeType.INHERITANCE))) {
                    if (membership.getGroupName().equals(action.providerKey())) {
                        user.data().remove(membership); changed = true;
                    }
                }
            }
            if (changed) api.getUserManager().saveUser(user).get();
            String status = changed ? "success" : action.type() == PermissionPlayerAction.Type.ASSIGN ? "already-assigned" : "not-assigned";
            return action.type() == PermissionPlayerAction.Type.ASSIGN
                ? new PermissionPlayerActionResult(true, status, null, action.providerKey())
                : new PermissionPlayerActionResult(true, status, action.providerKey(), null);
        }
        Track track = api.getTrackManager().loadTrack(action.providerKey()).get().orElse(null);
        if (track == null) return new PermissionPlayerActionResult(false, "missing-binding", null, null);
        if (action.type() == PermissionPlayerAction.Type.PROMOTE) {
            var result = track.promote(user, ImmutableContextSet.empty());
            if (result.wasSuccessful()) api.getUserManager().saveUser(user).get();
            return new PermissionPlayerActionResult(result.wasSuccessful(),
                result.getStatus().name().toLowerCase(java.util.Locale.ROOT).replace('_', '-'), result.getGroupFrom().orElse(null), result.getGroupTo().orElse(null));
        }
        var result = track.demote(user, ImmutableContextSet.empty());
        if (result.wasSuccessful()) api.getUserManager().saveUser(user).get();
        return new PermissionPlayerActionResult(result.wasSuccessful(),
            result.getStatus().name().toLowerCase(java.util.Locale.ROOT).replace('_', '-'), result.getGroupFrom().orElse(null), result.getGroupTo().orElse(null));
    }

    private static JsonObject user(User user) {
        JsonObject out = new JsonObject();
        out.addProperty("uuid", user.getUniqueId().toString());
        if (user.getUsername() == null) out.add("lastKnownUsername", null); else out.addProperty("lastKnownUsername", user.getUsername());
        out.addProperty("primaryGroup", user.getPrimaryGroup());
        JsonArray roles = new JsonArray();
        user.getNodes(net.luckperms.api.node.NodeType.INHERITANCE).stream()
            .map(InheritanceNode::getGroupName).sorted().forEach(roles::add);
        out.add("directRoles", roles);
        JsonArray nodes = new JsonArray();
        user.getDistinctNodes().stream().sorted(Comparator.comparing(LuckPermsPermissionProvider::nodeIdentity))
            .forEach(value -> nodes.add(node(value)));
        out.add("providerNodes", nodes);
        return out;
    }

    private void projectDefault(JsonObject desired, JsonObject baseline, Map<String, String> roleKeys) throws Exception {
        JsonElement selected = desired.get("defaultRoleId");
        if (selected == null || selected.isJsonNull()) return;
        String target = roleKeys.get(selected.getAsString());
        if (target == null) throw new IllegalArgumentException("default role has no provider binding");
        Group fixed = api.getGroupManager().createAndLoadGroup("default").get();
        String oldTarget = null;
        JsonElement old = baseline.get("defaultRoleId");
        if (old != null && !old.isJsonNull()) oldTarget = roleKeys(baseline.getAsJsonArray("roles")).get(old.getAsString());
        if (oldTarget != null && !oldTarget.equals(target)) removeMatching(fixed, InheritanceNode.builder(oldTarget).build());
        addIfMissing(fixed, InheritanceNode.builder(target).build());
        api.getGroupManager().saveGroup(fixed).get();
    }

    private void replaceTracks(JsonObject state) throws Exception {
        Map<String, String> keys = roleKeys(state.getAsJsonArray("roles"));
        for (JsonElement element : state.getAsJsonArray("tracks")) {
            JsonObject raw = element.getAsJsonObject();
            Track track = api.getTrackManager().createAndLoadTrack(string(raw, "providerKey")).get();
            List<String> desired = new ArrayList<>();
            for (JsonElement id : raw.getAsJsonArray("roleIds")) {
                String key = keys.getOrDefault(id.getAsString(), id.getAsString());
                if (api.getGroupManager().getGroup(key) == null) throw new IllegalArgumentException("missing track group " + key);
                desired.add(key);
            }
            for (String current : List.copyOf(track.getGroups())) if (!desired.contains(current)) track.removeGroup(current);
            for (String current : List.copyOf(track.getGroups())) track.removeGroup(current);
            for (String key : desired) track.appendGroup(api.getGroupManager().getGroup(key));
            api.getTrackManager().saveTrack(track).get();
        }
    }

    private void applyTracks(JsonObject desired, JsonObject baseline) throws Exception {
        Map<String, JsonObject> desiredByKey = keyed(desired, "tracks");
        for (String managedKey : keyed(baseline, "tracks").keySet()) {
            if (desiredByKey.containsKey(managedKey)) continue;
            Track removed = api.getTrackManager().getTrack(managedKey);
            if (removed != null) api.getTrackManager().deleteTrack(removed).get();
        }
        Map<String, String> roleKeys = roleKeys(desired.getAsJsonArray("roles"));
        for (JsonObject raw : desiredByKey.values()) {
            Track track = api.getTrackManager().createAndLoadTrack(string(raw, "providerKey")).get();
            List<String> target = new ArrayList<>();
            for (JsonElement id : raw.getAsJsonArray("roleIds")) {
                String key = roleKeys.getOrDefault(id.getAsString(), id.getAsString());
                if (api.getGroupManager().getGroup(key) == null) throw new IllegalArgumentException("missing track group " + key);
                target.add(key);
            }
            List<String> current = List.copyOf(track.getGroups());
            TrackDelta delta = trackDelta(current, target);
            for (String removed : delta.remove()) track.removeGroup(removed);
            for (String added : delta.append()) track.appendGroup(api.getGroupManager().getGroup(added));
            api.getTrackManager().saveTrack(track).get();
        }
    }

    static TrackDelta trackDelta(List<String> current, List<String> target) {
        int prefix = 0;
        while (prefix < current.size() && prefix < target.size() && current.get(prefix).equals(target.get(prefix))) prefix++;
        List<String> remove = new ArrayList<>();
        for (int index = current.size() - 1; index >= prefix; index--) remove.add(current.get(index));
        return new TrackDelta(List.copyOf(remove), List.copyOf(target.subList(prefix, target.size())));
    }

    record TrackDelta(List<String> remove, List<String> append) {}

    private void retire(JsonObject desired) throws Exception {
        if (!desired.has("retirements") || !desired.get("retirements").isJsonArray()) return;
        for (JsonElement element : desired.getAsJsonArray("retirements")) {
            JsonObject retirement = element.getAsJsonObject();
            String retiring = string(retirement, "providerKey");
            String replacement = retirement.has("replacementProviderKey") && !retirement.get("replacementProviderKey").isJsonNull()
                ? retirement.get("replacementProviderKey").getAsString() : null;
            if (!retirement.has("playerUuids") || !retirement.get("playerUuids").isJsonArray()
                || retirement.getAsJsonArray("playerUuids").size() > 1_000) {
                throw new IllegalArgumentException("retirement player snapshot is missing or exceeds 1000 users");
            }
            for (JsonElement uuidValue : retirement.getAsJsonArray("playerUuids")) {
                UUID uuid = UUID.fromString(uuidValue.getAsString());
                User user = api.getUserManager().loadUser(uuid).get();
                boolean changed = false;
                for (InheritanceNode membership : List.copyOf(user.getNodes(net.luckperms.api.node.NodeType.INHERITANCE))) {
                    if (!membership.getGroupName().equals(retiring)) continue;
                    user.data().remove(membership); changed = true;
                    if (replacement != null) {
                        NodeBuilder<?, ?> builder = InheritanceNode.builder(replacement).value(membership.getValue()).withContext(membership.getContexts());
                        if (membership.hasExpiry()) builder.expiry(membership.getExpiry());
                        user.data().add(builder.build());
                    }
                }
                if (changed) api.getUserManager().saveUser(user).get();
            }
            Group group = api.getGroupManager().loadGroup(retiring).get().orElse(null);
            if (group != null && !retiring.equals("default")) api.getGroupManager().deleteGroup(group).get();
        }
    }

    private static JsonObject role(Group group) {
        JsonObject out = new JsonObject();
        out.addProperty("id", group.getName());
        out.addProperty("providerKey", group.getName());
        out.addProperty("displayName", group.getDisplayName());
        if (group.getWeight().isPresent()) out.addProperty("weight", group.getWeight().getAsInt()); else out.add("weight", null);
        JsonArray raw = new JsonArray();
        group.getDistinctNodes().stream().sorted(Comparator.comparing(LuckPermsPermissionProvider::nodeIdentity))
            .forEach(node -> raw.add(node(node)));
        out.add("providerNodes", raw);
        out.add("parents", supported(group, "inheritance"));
        out.add("permissions", supported(group, "permission"));
        out.add("prefixes", supported(group, "prefix"));
        out.add("suffixes", supported(group, "suffix"));
        out.add("metadata", supported(group, "meta"));
        out.add("unsupportedNodes", new JsonArray());
        return out;
    }

    private static JsonArray supported(Group group, String kind) {
        JsonArray out = new JsonArray();
        group.getDistinctNodes().stream().filter(node -> node.getType().name().equals(kind))
            .sorted(Comparator.comparing(LuckPermsPermissionProvider::nodeIdentity))
            .forEach(node -> out.add(node(node)));
        return out;
    }

    private static JsonObject track(Track track) {
        JsonObject out = new JsonObject();
        out.addProperty("id", track.getName());
        out.addProperty("providerKey", track.getName());
        out.addProperty("displayName", track.getName());
        out.add("roleIds", strings(track.getGroups()));
        return out;
    }

    private static JsonObject node(Node node) {
        JsonObject out = new JsonObject();
        out.addProperty("type", node.getType().name());
        out.addProperty("key", node.getKey());
        out.addProperty("value", node.getValue());
        JsonArray contexts = new JsonArray();
        node.getContexts().toSet().stream().sorted(Comparator.comparing(c -> c.getKey() + "\0" + c.getValue()))
            .forEach(context -> { JsonObject c = new JsonObject(); c.addProperty("key", context.getKey()); c.addProperty("value", context.getValue()); contexts.add(c); });
        out.add("contexts", contexts);
        if (node.hasExpiry()) out.addProperty("expiresAt", node.getExpiry().toString()); else out.add("expiresAt", null);
        if (node instanceof PermissionNode permission) out.addProperty("node", permission.getPermission());
        if (node instanceof InheritanceNode parent) out.addProperty("group", parent.getGroupName());
        if (node instanceof PrefixNode prefix) { out.addProperty("priority", prefix.getPriority()); out.addProperty("text", prefix.getMetaValue()); }
        if (node instanceof SuffixNode suffix) { out.addProperty("priority", suffix.getPriority()); out.addProperty("text", suffix.getMetaValue()); }
        if (node instanceof MetaNode meta) { out.addProperty("metaKey", meta.getMetaKey()); out.addProperty("text", meta.getMetaValue()); }
        if (node instanceof WeightNode weight) out.addProperty("weight", weight.getWeight());
        if (node instanceof DisplayNameNode display) out.addProperty("text", display.getDisplayName());
        return out;
    }

    private static List<Node> nodes(JsonObject role, Map<String, String> roleKeys) {
        List<Node> out = new ArrayList<>();
        if (role.has("displayName") && !role.get("displayName").isJsonNull()) out.add(DisplayNameNode.builder(string(role, "displayName")).build());
        if (role.has("weight") && !role.get("weight").isJsonNull()) out.add(WeightNode.builder(role.get("weight").getAsInt()).build());
        for (JsonElement item : role.getAsJsonArray("parents")) {
            JsonObject parent = item.getAsJsonObject();
            String roleId = string(parent, parent.has("roleId") ? "roleId" : "group");
            out.add(scoped(InheritanceNode.builder(roleKeys.getOrDefault(roleId, roleId)), parent));
        }
        for (JsonElement item : role.getAsJsonArray("permissions")) {
            JsonObject raw = item.getAsJsonObject();
            out.add(scoped(PermissionNode.builder(string(raw, raw.has("node") ? "node" : "key")).value(raw.get("value").getAsBoolean()), raw));
        }
        for (JsonElement item : role.getAsJsonArray("prefixes")) { JsonObject raw = item.getAsJsonObject(); out.add(scoped(PrefixNode.builder(PermissionMetaCodec.providerValue(raw), raw.get("priority").getAsInt()), raw)); }
        for (JsonElement item : role.getAsJsonArray("suffixes")) { JsonObject raw = item.getAsJsonObject(); out.add(scoped(SuffixNode.builder(PermissionMetaCodec.providerValue(raw), raw.get("priority").getAsInt()), raw)); }
        for (JsonElement item : role.getAsJsonArray("metadata")) { JsonObject raw = item.getAsJsonObject(); out.add(scoped(MetaNode.builder(string(raw, raw.has("key") ? "key" : "metaKey"), string(raw, raw.has("value") ? "value" : "text")), raw)); }
        return out;
    }

    private static Node scoped(NodeBuilder<?, ?> builder, JsonObject raw) {
        if (raw.has("contexts")) for (JsonElement item : raw.getAsJsonArray("contexts")) {
            JsonObject context = item.getAsJsonObject(); builder.withContext(string(context, "key"), string(context, "value"));
        }
        if (raw.has("expiresAt") && !raw.get("expiresAt").isJsonNull()) builder.expiry(Instant.parse(raw.get("expiresAt").getAsString()));
        return builder.build();
    }

    private static List<Node> baselineNodes(JsonObject baseline, String providerKey) {
        for (JsonElement item : baseline.getAsJsonArray("roles")) {
            JsonObject role = item.getAsJsonObject();
            if (string(role, "providerKey").equals(providerKey)) return nodes(role, roleKeys(baseline.getAsJsonArray("roles")));
        }
        return List.of();
    }

    private static List<Node> rawNodes(JsonObject role) {
        List<Node> out = new ArrayList<>();
        if (!role.has("providerNodes")) return out;
        for (JsonElement item : role.getAsJsonArray("providerNodes")) {
            out.add(rawNode(item.getAsJsonObject()));
        }
        return out;
    }

    static Node rawNode(JsonObject raw) {
        NodeBuilder<?, ?> builder = switch (string(raw, "type")) {
            case "permission" -> PermissionNode.builder(string(raw, "node"));
            case "inheritance" -> InheritanceNode.builder(string(raw, "group"));
            case "prefix" -> PrefixNode.builder(string(raw, "text"), raw.get("priority").getAsInt());
            case "suffix" -> SuffixNode.builder(string(raw, "text"), raw.get("priority").getAsInt());
            case "meta" -> MetaNode.builder(string(raw, "metaKey"), string(raw, "text"));
            case "weight" -> WeightNode.builder(raw.get("weight").getAsInt());
            case "display_name" -> DisplayNameNode.builder(string(raw, "text"));
            default -> Node.builder(string(raw, "key"));
        };
        builder.value(raw.get("value").getAsBoolean());
        return scoped(builder, raw);
    }

    private static void replaceManagedNodes(Group group, List<Node> desired, List<Node> baseline) {
        for (Node old : baseline) if (desired.stream().noneMatch(node -> node.equals(old))) removeMatching(group, old);
        for (Node node : desired) addIfMissing(group, node);
    }

    private static void replaceExact(Group group, List<Node> desired) {
        for (Node current : List.copyOf(group.getDistinctNodes())) if (desired.stream().noneMatch(node -> node.equals(current))) group.data().remove(current);
        for (Node node : desired) addIfMissing(group, node);
    }

    private static void removeMatching(Group group, Node target) {
        for (Node current : List.copyOf(group.getDistinctNodes())) if (current.equals(target)) group.data().remove(current);
    }

    private static void addIfMissing(Group group, Node target) {
        if (group.getDistinctNodes().stream().noneMatch(node -> node.equals(target))) group.data().add(target);
    }

    private static Map<String, String> roleKeys(JsonArray roles) {
        Map<String, String> out = new LinkedHashMap<>();
        for (JsonElement element : roles) { JsonObject role = element.getAsJsonObject(); out.put(string(role, "id"), string(role, "providerKey")); }
        return out;
    }

    private static Map<String, JsonObject> keyed(JsonObject state, String kind) {
        Map<String, JsonObject> out = new LinkedHashMap<>();
        if (!state.has(kind) || !state.get(kind).isJsonArray()) return out;
        for (JsonElement item : state.getAsJsonArray(kind)) {
            JsonObject value = item.getAsJsonObject(); out.put(string(value, "providerKey"), value);
        }
        return out;
    }

    private static JsonArray providerKeys(JsonObject state, String key) {
        JsonArray out = new JsonArray();
        for (JsonElement item : state.getAsJsonArray(key)) out.add(string(item.getAsJsonObject(), "providerKey"));
        return out;
    }

    private static String defaultRoleId(Group fixedDefault) {
        if (fixedDefault == null) return null;
        return fixedDefault.getNodes(net.luckperms.api.node.NodeType.INHERITANCE).stream()
            .map(InheritanceNode::getGroupName).sorted().findFirst().orElse(null);
    }

    private static JsonObject emptyState() { JsonObject out = new JsonObject(); out.add("roles", new JsonArray()); out.add("tracks", new JsonArray()); out.add("defaultRoleId", null); return out; }
    private static JsonArray strings(Iterable<String> values) { JsonArray out = new JsonArray(); for (String value : values) out.add(value); return out; }
    private static String string(JsonObject object, String key) { return object.get(key).getAsString(); }
    private static String nodeIdentity(Node node) { return node.getType().name() + "\0" + node.getKey() + "\0" + node.getValue() + "\0" + node.getContexts() + "\0" + (node.hasExpiry() ? node.getExpiry() : ""); }
    private static String fingerprint(JsonObject state) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(state.toString().getBytes(StandardCharsets.UTF_8))); }
        catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }
}
