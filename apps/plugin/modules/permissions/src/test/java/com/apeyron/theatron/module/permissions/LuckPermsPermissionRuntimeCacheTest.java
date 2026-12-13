package com.apeyron.theatron.module.permissions;

import net.luckperms.api.cacheddata.CachedDataManager;
import net.luckperms.api.model.user.User;
import net.luckperms.api.model.user.UserManager;
import net.luckperms.api.model.group.Group;
import net.luckperms.api.query.QueryOptions;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;

final class LuckPermsPermissionRuntimeCacheTest {
    @Test
    void invalidatesEveryLoadedUserAndOnlyTheRequestedUserForTargetedChanges() {
        UUID firstId = UUID.fromString("00000000-0000-0000-0000-000000000101");
        UUID secondId = UUID.fromString("00000000-0000-0000-0000-000000000202");
        AtomicInteger firstInvalidations = new AtomicInteger();
        AtomicInteger secondInvalidations = new AtomicInteger();
        User first = user(firstInvalidations);
        User second = user(secondInvalidations);
        UserManager users = users(Map.of(firstId, first, secondId, second));
        PermissionRuntimeCache cache = new LuckPermsPermissionRuntimeCache(users);

        cache.invalidateAllLoaded();
        cache.invalidate(firstId);
        cache.invalidate(UUID.fromString("00000000-0000-0000-0000-000000000303"));

        assertEquals(2, firstInvalidations.get());
        assertEquals(1, secondInvalidations.get());
    }

    @Test
    void readsInheritedGroupsWithTheOnlineUsersActiveQueryOptions() {
        UUID playerId = UUID.fromString("00000000-0000-0000-0000-000000000101");
        QueryOptions options = proxy(QueryOptions.class,
            (method, ignored) -> { throw new UnsupportedOperationException(method); });
        Group moderator = proxy(Group.class, (method, ignored) -> {
            if (method.equals("getName")) return "moderator";
            throw new UnsupportedOperationException(method);
        });
        User user = proxy(User.class, (method, arguments) -> switch (method) {
            case "getQueryOptions" -> options;
            case "getInheritedGroups" -> {
                assertEquals(options, arguments[0]);
                yield java.util.List.of(moderator);
            }
            default -> throw new UnsupportedOperationException(method);
        });
        PermissionRuntimeCache cache = new LuckPermsPermissionRuntimeCache(
            users(Map.of(playerId, user)));

        assertEquals(Set.of("moderator"), cache.effectiveProviderGroups(playerId));
    }

    @Test
    void reflectsContextAndTemporaryMembershipChangesWithoutASecondCacheOrClock() {
        UUID playerId = UUID.fromString("00000000-0000-0000-0000-000000000101");
        QueryOptions backstage = proxy(QueryOptions.class,
            (method, ignored) -> { throw new UnsupportedOperationException(method); });
        QueryOptions lobby = proxy(QueryOptions.class,
            (method, ignored) -> { throw new UnsupportedOperationException(method); });
        Group temporaryModerator = proxy(Group.class, (method, ignored) -> {
            if (method.equals("getName")) return "moderator";
            throw new UnsupportedOperationException(method);
        });
        AtomicInteger reads = new AtomicInteger();
        User user = proxy(User.class, (method, arguments) -> switch (method) {
            case "getQueryOptions" -> reads.get() == 0 ? backstage : lobby;
            case "getInheritedGroups" -> {
                int read = reads.getAndIncrement();
                assertEquals(read == 0 ? backstage : lobby, arguments[0]);
                yield read == 0 ? java.util.List.of(temporaryModerator) : java.util.List.of();
            }
            default -> throw new UnsupportedOperationException(method);
        });
        PermissionRuntimeCache cache = new LuckPermsPermissionRuntimeCache(
            users(Map.of(playerId, user)));

        assertEquals(Set.of("moderator"), cache.effectiveProviderGroups(playerId));
        assertEquals(Set.of(), cache.effectiveProviderGroups(playerId));
    }

    private static UserManager users(Map<UUID, User> loaded) {
        return proxy(UserManager.class, (method, arguments) -> switch (method) {
            case "getLoadedUsers" -> Set.copyOf(loaded.values());
            case "getUser" -> loaded.get(arguments[0]);
            default -> throw new UnsupportedOperationException(method);
        });
    }

    private static User user(AtomicInteger invalidations) {
        CachedDataManager cachedData = proxy(CachedDataManager.class, (method, ignored) -> {
            if (!method.equals("invalidate")) throw new UnsupportedOperationException(method);
            invalidations.incrementAndGet();
            return null;
        });
        return proxy(User.class, (method, ignored) -> {
            if (method.equals("getCachedData")) return cachedData;
            throw new UnsupportedOperationException(method);
        });
    }

    @SuppressWarnings("unchecked")
    private static <T> T proxy(Class<T> type, Invocation invocation) {
        return (T) Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type},
            (proxy, method, arguments) -> switch (method.getName()) {
                case "hashCode" -> System.identityHashCode(proxy);
                case "equals" -> proxy == arguments[0];
                case "toString" -> type.getSimpleName() + "TestProxy";
                default -> invocation.call(method.getName(), arguments == null ? new Object[0] : arguments);
            });
    }

    @FunctionalInterface
    private interface Invocation {
        Object call(String method, Object[] arguments);
    }
}
