package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.region.RegionProvider;
import com.apeyron.theatron.api.region.RuntimeRegion;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.logging.Logger;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class RegionPermissionResolutionTest {
    private static final RegionProvider.Position TARGET =
        new RegionProvider.Position("world", 4, 64, 4);

    @BeforeEach void startServer() {
        MockBukkit.mock();
        MockBukkit.getMock().addSimpleWorld("world");
    }

    @AfterEach void stopServer() { MockBukkit.unmock(); }

    @Test
    void inheritsTheCompleteParentRuleAndLetsAnExplicitChildReplaceIt() {
        MutableProvider provider = new MutableProvider();
        RegionRuntime runtime = runtime(provider);
        runtime.replaceAll(List.of(
            region("parent", null, 5, permission(RegionPolicy.PermissionMode.ROLES, "moderator")),
            region("child", "parent", 10, RegionPolicy.neutral())));
        provider.current = List.of("child");

        assertEquals(Set.of("moderator"), runtime.permissionRulesAt(
            TARGET, RegionPolicy.StateRule.CHEST_ACCESS).getFirst().rule().roleIds());

        runtime.replaceAll(List.of(
            region("parent", null, 5, permission(RegionPolicy.PermissionMode.ROLES, "moderator")),
            region("child", "parent", 10, permission(RegionPolicy.PermissionMode.NOBODY))));

        assertEquals(RegionPolicy.PermissionMode.NOBODY, runtime.permissionRulesAt(
            TARGET, RegionPolicy.StateRule.CHEST_ACCESS).getFirst().rule().mode());
    }

    @Test
    void preservesProviderPriorityForOverlappingRules() {
        MutableProvider provider = new MutableProvider();
        RegionRuntime runtime = runtime(provider);
        runtime.replaceAll(List.of(
            region("low", null, 1, permission(RegionPolicy.PermissionMode.NOBODY)),
            region("high", null, 20, permission(RegionPolicy.PermissionMode.EVERYONE))));
        provider.current = List.of("low", "high");

        RegionAuthorization authorization = new RegionAuthorizationService(
            runtime::permissionRulesAt, () -> ignored ->
                com.apeyron.theatron.api.permission.PermissionRoleResolver.Result.available(Set.of()),
            (actor, action, target, scope) -> true);

        assertEquals(RegionAuthorization.Decision.ALLOW, authorization.authorize(
            java.util.UUID.randomUUID(), RegionPolicy.StateRule.CHEST_ACCESS, TARGET).decision());
    }

    @Test
    void resolvesSpecificAndGenericDenialMessagesThroughTheParentChain() {
        MutableProvider provider = new MutableProvider();
        RegionRuntime runtime = runtime(provider);
        RegionPolicy parentPolicy = policyWithMessages(Map.of(
            RegionPolicy.MessageRule.DENY_MESSAGE,
            RegionPolicy.Message.custom("Solo lo staff.")));
        RegionPolicy childPolicy = policyWithMessages(Map.of(
            RegionPolicy.MessageRule.ENTRY_DENY_MESSAGE,
            RegionPolicy.Message.silent()));
        runtime.replaceAll(List.of(
            region("parent", null, 5, parentPolicy),
            region("child", "parent", 10, childPolicy)));

        assertEquals(RegionPolicy.Message.silent(), runtime.permissionDenialMessage(
            "child", RegionPolicy.StateRule.ENTRY));
        assertEquals(RegionPolicy.Message.custom("Solo lo staff."), runtime.permissionDenialMessage(
            "child", RegionPolicy.StateRule.CHEST_ACCESS));
    }

    private static RegionRuntime runtime(MutableProvider provider) {
        Logger logger = Logger.getLogger("test");
        return new RegionRuntime(logger, new RegionPopulator(logger, () -> null), provider);
    }

    private static RuntimeRegion region(
        String key,
        String parent,
        int priority,
        RegionPolicy policy
    ) {
        return new RuntimeRegion("direct:placement/" + key, key, "world", List.of(
            new RuntimeRegion.Vertex(0, 0), new RuntimeRegion.Vertex(10, 0),
            new RuntimeRegion.Vertex(10, 10), new RuntimeRegion.Vertex(0, 10)),
            null, null,
            parent, priority, List.of(), policy);
    }

    private static RegionPolicy permission(RegionPolicy.PermissionMode mode, String... roles) {
        return new RegionPolicy(Map.of(), RegionPolicy.GameMode.INHERIT,
            RegionPolicy.Weather.INHERIT, RegionPolicy.EntitySet.inherited(),
            RegionPolicy.PeriodicEffect.inherited(), RegionPolicy.PeriodicEffect.inherited(),
            Map.of(), Map.of(RegionPolicy.StateRule.CHEST_ACCESS,
                new RegionPolicy.PermissionRule(mode, Set.of(roles))));
    }

    private static RegionPolicy policyWithMessages(
        Map<RegionPolicy.MessageRule, RegionPolicy.Message> messages
    ) {
        return new RegionPolicy(Map.of(), RegionPolicy.GameMode.INHERIT,
            RegionPolicy.Weather.INHERIT, RegionPolicy.EntitySet.inherited(),
            RegionPolicy.PeriodicEffect.inherited(), RegionPolicy.PeriodicEffect.inherited(),
            messages);
    }

    private static final class MutableProvider implements RegionProvider {
        private List<String> current = List.of();
        @Override public ApplyResult replace(Deployment deployment) {
            return new ApplyResult(0, 0, 0, Durability.DURABLE, List.of());
        }
        @Override public List<String> containing(Position position) { return current; }
        @Override public CatalogSnapshot catalog(String world) { return CatalogSnapshot.empty(world); }
        @Override public String describe() { return "permission-resolution-test"; }
    }
}
