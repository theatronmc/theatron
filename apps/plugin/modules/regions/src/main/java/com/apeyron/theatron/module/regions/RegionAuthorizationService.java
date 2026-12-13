package com.apeyron.theatron.module.regions;

import com.apeyron.theatron.api.permission.PermissionRoleResolver;
import com.apeyron.theatron.api.region.RegionPolicy;
import com.apeyron.theatron.api.region.RegionProvider;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiFunction;
import java.util.function.Supplier;

final class RegionAuthorizationService implements RegionAuthorization {
    private final BiFunction<RegionProvider.Position, RegionPolicy.StateRule, List<RegionRule>> rulesAt;
    private final Supplier<PermissionRoleResolver> roleResolver;
    private final NativePolicy nativePolicy;

    RegionAuthorizationService(
        BiFunction<RegionProvider.Position, RegionPolicy.StateRule, List<RegionRule>> rulesAt,
        Supplier<PermissionRoleResolver> roleResolver,
        NativePolicy nativePolicy
    ) {
        this.rulesAt = java.util.Objects.requireNonNull(rulesAt);
        this.roleResolver = java.util.Objects.requireNonNull(roleResolver);
        this.nativePolicy = java.util.Objects.requireNonNull(nativePolicy);
    }

    @Override
    public Result authorize(
        UUID actorId,
        RegionPolicy.StateRule action,
        RegionProvider.Position target,
        Set<String> regionKeys
    ) {
        List<RegionRule> allCandidates = rulesAt.apply(target, action);
        List<RegionRule> candidates = regionKeys == null
            ? allCandidates
            : allCandidates.stream().filter(rule -> regionKeys.contains(rule.regionKey())).toList();
        final boolean nativeAllowed;
        try {
            nativeAllowed = nativePolicy.allows(actorId, action, target, regionKeys);
        } catch (RuntimeException unavailable) {
            return Result.deny(
                Reason.NATIVE_PROVIDER_UNAVAILABLE, winningRegionKey(candidates), action);
        }
        if (!nativeAllowed) {
            return Result.deny(Reason.NATIVE_DENIED, winningRegionKey(candidates), action);
        }
        if (candidates.isEmpty()) return Result.allow(Reason.UNRESTRICTED, null, action);
        int priority = candidates.stream().mapToInt(RegionRule::priority).max().orElse(Integer.MIN_VALUE);
        List<RegionRule> winners = candidates.stream()
            .filter(rule -> rule.priority() == priority)
            .toList();

        for (RegionRule winner : winners) {
            if (winner.rule().mode() == RegionPolicy.PermissionMode.NOBODY) {
                return Result.deny(Reason.NOBODY_ALLOWED, winner.regionKey(), action);
            }
        }

        List<RegionRule> restricted = winners.stream()
            .filter(rule -> rule.rule().mode() == RegionPolicy.PermissionMode.ROLES)
            .toList();
        if (restricted.isEmpty()) return Result.allow(
            Reason.UNRESTRICTED, winners.getFirst().regionKey(), action);

        PermissionRoleResolver resolver = roleResolver.get();
        PermissionRoleResolver.Result roles = resolver == null
            ? PermissionRoleResolver.Result.unavailable()
            : resolver.resolve(actorId);
        if (roles.availability() == PermissionRoleResolver.Availability.UNAVAILABLE) {
            return Result.deny(Reason.PERMISSION_PROVIDER_UNAVAILABLE,
                restricted.getFirst().regionKey(), action);
        }
        for (RegionRule winner : restricted) {
            if (java.util.Collections.disjoint(winner.rule().roleIds(), roles.roleIds())) {
                return Result.deny(Reason.ROLE_NOT_ALLOWED, winner.regionKey(), action);
            }
        }
        return Result.allow(Reason.ROLE_ALLOWED, restricted.getFirst().regionKey(), action);
    }

    private static String winningRegionKey(List<RegionRule> candidates) {
        int priority = candidates.stream().mapToInt(RegionRule::priority).max()
            .orElse(Integer.MIN_VALUE);
        return candidates.stream()
            .filter(candidate -> candidate.priority() == priority)
            .sorted(java.util.Comparator
                .comparing((RegionRule candidate) ->
                    candidate.rule().mode() == RegionPolicy.PermissionMode.NOBODY ? 0 : 1)
                .thenComparing(RegionRule::regionKey))
            .map(RegionRule::regionKey)
            .findFirst()
            .orElse(null);
    }

    record RegionRule(String regionKey, int priority, RegionPolicy.PermissionRule rule) {}

    @FunctionalInterface
    interface NativePolicy {
        boolean allows(
            UUID actorId,
            RegionPolicy.StateRule action,
            RegionProvider.Position target,
            Set<String> authoredRegionKeys
        );
    }
}
