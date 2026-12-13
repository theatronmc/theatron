package com.apeyron.theatron.module.permissions;

import net.luckperms.api.LuckPerms;
import net.luckperms.api.context.ContextManager;
import net.luckperms.api.context.ImmutableContextSet;
import net.luckperms.api.model.group.GroupManager;
import net.luckperms.api.model.user.UserManager;
import net.luckperms.api.node.NodeBuilderRegistry;
import net.luckperms.api.node.types.InheritanceNode;
import net.luckperms.api.node.types.MetaNode;
import net.luckperms.api.node.types.PermissionNode;
import net.luckperms.api.node.types.PrefixNode;
import net.luckperms.api.node.types.SuffixNode;
import net.luckperms.api.platform.Platform;
import net.luckperms.api.platform.PluginMetadata;
import net.luckperms.api.query.QueryOptions;
import net.luckperms.api.query.QueryOptionsRegistry;
import net.luckperms.api.track.TrackManager;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

final class LuckPermsProviderProbeTest {
    @Test
    void probeExercisesTheReadAndMutationConstructionSurfacesWithoutChangingProviderState() {
        LuckPerms api = healthyApi();

        var result = LuckPermsProviderProbe.probe(api);

        assertTrue(result.usable());
        verify(api.getUserManager()).getLoadedUsers();
        verify(api.getGroupManager()).getLoadedGroups();
        verify(api.getTrackManager()).getLoadedTracks();
        verify(api.getUserManager(), never()).loadUser(org.mockito.ArgumentMatchers.any());
        verify(api.getGroupManager(), never()).createAndLoadGroup(org.mockito.ArgumentMatchers.anyString());
        verify(api.getTrackManager(), never()).createAndLoadTrack(org.mockito.ArgumentMatchers.anyString());
    }

    @Test
    void probeFailsWithABoundedReasonWhenARequiredSurfaceIsUnavailable() {
        LuckPerms api = healthyApi();
        when(api.getNodeBuilderRegistry()).thenReturn(null);

        var result = LuckPermsProviderProbe.probe(api);

        assertFalse(result.usable());
        assertTrue(result.reason().contains("node builder registry"));
        assertTrue(result.reason().length() <= 500);
    }

    @Test
    void linkageFailureIsReturnedAsIncompatibilityInsteadOfEscapingTheModule() {
        LuckPerms api = mock(LuckPerms.class);
        when(api.getPluginMetadata()).thenThrow(new NoSuchMethodError("changed upstream API"));

        var result = LuckPermsProviderProbe.probe(api);

        assertFalse(result.usable());
        assertTrue(result.reason().contains("NoSuchMethodError"));
    }

    private static LuckPerms healthyApi() {
        LuckPerms api = mock(LuckPerms.class);
        UserManager users = mock(UserManager.class);
        GroupManager groups = mock(GroupManager.class);
        TrackManager tracks = mock(TrackManager.class);
        ContextManager contexts = mock(ContextManager.class);
        Platform platform = mock(Platform.class);
        PluginMetadata metadata = mock(PluginMetadata.class);
        NodeBuilderRegistry nodeBuilders = mock(NodeBuilderRegistry.class);
        QueryOptionsRegistry queryOptions = mock(QueryOptionsRegistry.class);
        ImmutableContextSet staticContext = mock(ImmutableContextSet.class);
        QueryOptions staticQueryOptions = mock(QueryOptions.class);
        PermissionNode.Builder permissionBuilder = mock(PermissionNode.Builder.class);
        InheritanceNode.Builder inheritanceBuilder = mock(InheritanceNode.Builder.class);
        MetaNode.Builder metaBuilder = mock(MetaNode.Builder.class);
        PrefixNode.Builder prefixBuilder = mock(PrefixNode.Builder.class);
        SuffixNode.Builder suffixBuilder = mock(SuffixNode.Builder.class);

        when(api.getUserManager()).thenReturn(users);
        when(api.getGroupManager()).thenReturn(groups);
        when(api.getTrackManager()).thenReturn(tracks);
        when(api.getContextManager()).thenReturn(contexts);
        when(api.getPlatform()).thenReturn(platform);
        when(api.getPluginMetadata()).thenReturn(metadata);
        when(api.getNodeBuilderRegistry()).thenReturn(nodeBuilders);
        when(api.getQueryOptionsRegistry()).thenReturn(queryOptions);
        when(metadata.getApiVersion()).thenReturn("5.5");
        when(users.getLoadedUsers()).thenReturn(Set.of());
        when(groups.getLoadedGroups()).thenReturn(Set.of());
        when(tracks.getLoadedTracks()).thenReturn(Set.of());
        when(contexts.getStaticContext()).thenReturn(staticContext);
        when(contexts.getStaticQueryOptions()).thenReturn(staticQueryOptions);
        when(queryOptions.defaultNonContextualOptions()).thenReturn(staticQueryOptions);
        when(nodeBuilders.forPermission()).thenReturn(permissionBuilder);
        when(nodeBuilders.forInheritance()).thenReturn(inheritanceBuilder);
        when(nodeBuilders.forMeta()).thenReturn(metaBuilder);
        when(nodeBuilders.forPrefix()).thenReturn(prefixBuilder);
        when(nodeBuilders.forSuffix()).thenReturn(suffixBuilder);
        return api;
    }
}
