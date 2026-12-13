package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.permission.PermissionRoleResolver;
import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.region.RegionProvider;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class RegionAuthorizationServiceTest {
    private static final UUID ACTOR = UUID.fromString("00000000-0000-0000-0000-000000000101");
    private static final RegionProvider.Position TARGET = new RegionProvider.Position("world", 4, 64, 4);

    @Test
    void allowsAnEffectiveRoleAndDeniesAnUnmatchedRole() {
        RegionAuthorizationService.RegionRule rule = roleRule("backstage", 10, "role-moderator");

        assertEquals(RegionAuthorization.Decision.ALLOW,
            service(List.of(rule), available("role-moderator")).authorize(
                ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET).decision());
        assertEquals(RegionAuthorization.Reason.ROLE_NOT_ALLOWED,
            service(List.of(rule), available("role-guest")).authorize(
                ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET).reason());
    }

    @Test
    void roleRulesFailClosedWhenPermissionEvaluationIsUnavailable() {
        RegionAuthorization result = service(
            List.of(roleRule("backstage", 10, "role-moderator")),
            ignored -> PermissionRoleResolver.Result.unavailable());

        assertEquals(RegionAuthorization.Reason.PERMISSION_PROVIDER_UNAVAILABLE,
            result.authorize(ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET).reason());
    }

    @Test
    void everyoneAndNobodyRemainLocallyDecidable() {
        assertEquals(RegionAuthorization.Decision.ALLOW,
            service(List.of(rule("public", 10, RegionPolicy.PermissionMode.EVERYONE)),
                ignored -> PermissionRoleResolver.Result.unavailable())
                .authorize(ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET).decision());
        assertEquals(RegionAuthorization.Reason.NOBODY_ALLOWED,
            service(List.of(rule("locked", 10, RegionPolicy.PermissionMode.NOBODY)), available())
                .authorize(ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET).reason());
    }

    @Test
    void denialWinsAmongEqualPriorityRules() {
        RegionAuthorization result = service(List.of(
            roleRule("staff", 20, "role-moderator"),
            rule("locked", 20, RegionPolicy.PermissionMode.NOBODY)),
            available("role-moderator"));

        assertEquals(RegionAuthorization.Reason.NOBODY_ALLOWED,
            result.authorize(ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET).reason());
    }

    @Test
    void nativeProviderDenialRemainsAHardFloorForAnAllowedRole() {
        RegionAuthorization result = new RegionAuthorizationService(
            (ignored, action) -> List.of(roleRule("backstage", 10, "role-moderator")),
            () -> available("role-moderator"),
            (actor, action, target, scope) -> false);

        RegionAuthorization.Result decision = result.authorize(
            ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET);

        assertEquals(RegionAuthorization.Decision.DENY, decision.decision());
        assertEquals(RegionAuthorization.Reason.NATIVE_DENIED, decision.reason());
        assertEquals("backstage", decision.regionKey());
    }

    @Test
    void nativeDenialKeepsTheEqualPriorityNobodyRegionForItsMessage() {
        RegionAuthorization result = new RegionAuthorizationService(
            (ignored, action) -> List.of(
                rule("a-public", 10, RegionPolicy.PermissionMode.EVERYONE),
                rule("z-locked", 10, RegionPolicy.PermissionMode.NOBODY)),
            () -> available(),
            (actor, action, target, scope) -> false);

        assertEquals("z-locked", result.authorize(
            ACTOR, RegionPolicy.StateRule.CHEST_ACCESS, TARGET).regionKey());
    }

    @Test
    void boundaryScopeIgnoresRegionsThatWereAlreadyOccupied() {
        RegionAuthorization result = service(List.of(
            rule("already-inside", 50, RegionPolicy.PermissionMode.NOBODY),
            rule("new-region", 10, RegionPolicy.PermissionMode.EVERYONE)),
            available());

        assertEquals(RegionAuthorization.Decision.ALLOW, result.authorize(
            ACTOR, RegionPolicy.StateRule.ENTRY, TARGET, Set.of("new-region")).decision());
        assertEquals("new-region", result.authorize(
            ACTOR, RegionPolicy.StateRule.ENTRY, TARGET, Set.of("new-region")).regionKey());
    }

    @Test
    void boundaryScopeIsPartOfTheMandatoryNativeAndStructuredContracts() {
        AtomicReference<Set<String>> nativeScope = new AtomicReference<>();
        RegionAuthorization result = new RegionAuthorizationService(
            (ignored, action) -> List.of(
                rule("already-inside", 50, RegionPolicy.PermissionMode.NOBODY),
                rule("new-region", 10, RegionPolicy.PermissionMode.EVERYONE)),
            () -> available(),
            (actor, action, target, scope) -> {
                nativeScope.set(scope);
                return true;
            });

        RegionAuthorization.Result decision = result.authorize(
            ACTOR, RegionPolicy.StateRule.ENTRY, TARGET, Set.of("new-region"));

        assertEquals(Set.of("new-region"), nativeScope.get());
        assertEquals(RegionPolicy.StateRule.ENTRY, decision.action());
    }

    @Test
    void emptyBoundaryScopeHasNoAuthoredRestrictionButKeepsTheNativeFloor() {
        RegionAuthorization allowed = service(List.of(
            rule("locked", 50, RegionPolicy.PermissionMode.NOBODY)), available());
        RegionAuthorization denied = new RegionAuthorizationService(
            (ignored, action) -> List.of(), () -> available(),
            (actor, action, target, scope) -> false);

        assertEquals(RegionAuthorization.Reason.UNRESTRICTED, allowed.authorize(
            ACTOR, RegionPolicy.StateRule.ENTRY, TARGET, Set.of()).reason());
        assertEquals(RegionAuthorization.Reason.NATIVE_DENIED, denied.authorize(
            ACTOR, RegionPolicy.StateRule.ENTRY, TARGET, Set.of()).reason());
    }

    @Test
    void nativeInfrastructureFailureIsAStableFailClosedDiagnostic() {
        RegionAuthorization result = new RegionAuthorizationService(
            (ignored, action) -> List.of(rule(
                "spawn", 10, RegionPolicy.PermissionMode.EVERYONE)),
            () -> available(),
            (actor, action, target, scope) -> {
                throw new IllegalStateException("provider unavailable");
            });

        RegionAuthorization.Result decision = result.authorize(
            ACTOR, RegionPolicy.StateRule.USE, TARGET);

        assertEquals(RegionAuthorization.Decision.DENY, decision.decision());
        assertEquals(RegionAuthorization.Reason.NATIVE_PROVIDER_UNAVAILABLE, decision.reason());
        assertEquals(RegionPolicy.StateRule.USE, decision.action());
        assertEquals("spawn", decision.regionKey());
    }

    @Test
    void everyActorControlledRuleSupportsTheFiveAuthoredAudienceModes() {
        for (RegionPolicy.StateRule action : RegionMaterializer.permissionRules()) {
            assertEquals(RegionAuthorization.Reason.UNRESTRICTED,
                service(List.of(), available()).authorize(ACTOR, action, TARGET).reason(), action.name());
            assertEquals(RegionAuthorization.Decision.ALLOW,
                service(List.of(rule("region", 10, RegionPolicy.PermissionMode.EVERYONE)), available())
                    .authorize(ACTOR, action, TARGET).decision(), action.name());
            assertEquals(RegionAuthorization.Reason.NOBODY_ALLOWED,
                service(List.of(rule("region", 10, RegionPolicy.PermissionMode.NOBODY)), available())
                    .authorize(ACTOR, action, TARGET).reason(), action.name());
            assertEquals(RegionAuthorization.Reason.ROLE_ALLOWED,
                service(List.of(roleRule("region", 10, "role-citizen")), available("role-citizen"))
                    .authorize(ACTOR, action, TARGET).reason(), action.name());
            assertEquals(RegionAuthorization.Reason.ROLE_NOT_ALLOWED,
                service(List.of(roleRule("region", 10, "role-citizen")), available("role-visitor"))
                    .authorize(ACTOR, action, TARGET).reason(), action.name());
        }
    }

    private static RegionAuthorization service(
        List<RegionAuthorizationService.RegionRule> rules,
        PermissionRoleResolver resolver
    ) {
        return new RegionAuthorizationService(
            (ignored, action) -> rules,
            () -> resolver,
            (actor, action, target, scope) -> true);
    }

    private static PermissionRoleResolver available(String... roleIds) {
        return ignored -> PermissionRoleResolver.Result.available(Set.of(roleIds));
    }

    private static RegionAuthorizationService.RegionRule roleRule(
        String key, int priority, String roleId
    ) {
        return new RegionAuthorizationService.RegionRule(key, priority,
            new RegionPolicy.PermissionRule(RegionPolicy.PermissionMode.ROLES, Set.of(roleId)));
    }

    private static RegionAuthorizationService.RegionRule rule(
        String key, int priority, RegionPolicy.PermissionMode mode
    ) {
        return new RegionAuthorizationService.RegionRule(key, priority,
            new RegionPolicy.PermissionRule(mode, Set.of()));
    }
}
