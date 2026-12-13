package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.runtime.RuntimeContractConstraints;
import org.bukkit.inventory.ItemStack;

import java.util.UUID;

/** Non-blocking facade over durable backpack state owned outside deployment-scoped listeners. */
interface ContentBackpackStateStore {
    /**
     * Returns the record, or null when this container has never been written. A withdrawn container
     * throws {@link ContentBackpackConflict} instead: null means "never written", so returning it would
     * open the container empty and the next close would write a fresh record over the evidence.
     */
    BackpackState load(UUID backpackId);

    /**
     * Commits unconditionally and returns the revision the write produced. {@code rows} records the
     * capacity the instance was granted; zero keeps whatever capacity the record already holds.
     */
    long save(UUID backpackId, String itemKey, ItemStack[] contents, int rows);

    default long save(UUID backpackId, String itemKey, ItemStack[] contents) {
        return save(backpackId, itemKey, contents, 0);
    }

    /**
     * Two physical instances presented one container identity. The container is withdrawn from
     * gameplay with its last snapshot and the context preserved. Clearing it is a future explicit
     * recovery decision, never an automatic merge, refund or replay.
     */
    void quarantineConflict(UUID backpackId, String context);

    /**
     * Durably records that a session is about to admit transfers, before any transfer is possible.
     * A marker still present at the next start means that session never reached a durable close,
     * and the container is quarantined rather than trusted. Completes once the marker is on disk.
     *
     * <p>A container has one marker, whichever session wrote it, so each call takes it over: a release
     * still pending for an earlier session of the same container no longer removes it.
     */
    java.util.concurrent.CompletionStage<Void> markDirty(UUID backpackId, String itemKey, UUID viewer,
                                                         long admittedRevision);

    /**
     * Removes the marker once a write at or beyond {@code closingRevision} has landed on disk, unless a
     * newer {@link #markDirty} took it over meanwhile.
     */
    void clearDirtyWhenDurable(UUID backpackId, long closingRevision);

    /**
     * Releases the marker of a session that never opened its view, once the latest committed write has
     * landed: the marker may still be guarding an earlier session's close that is not yet on disk.
     */
    void abandonDirty(UUID backpackId);

    /** Returned when there was nothing to write. */
    long STALE = -1L;

    /** What a caller that must not open a container may know of it (a furniture removal asking whether it is empty). */
    enum Condition {
        /** The store has not started, or failed to. */
        UNAVAILABLE,
        /** Withdrawn: its contents are kept as evidence and nothing opens it. */
        QUARANTINED,
        /** Its latest contents exist only in memory: its writes spent their attempts. */
        FAILING,
        /** It holds at least one item. */
        HOLDS,
        /** Empty or never written, with a write or a session's dirty marker still on its way to disk. */
        SAVING,
        /** Empty or never written, and nothing of it waits for disk. */
        EMPTY
    }

    /** Never schedules anything and never throws. A store that cannot tell says {@code UNAVAILABLE}. */
    default Condition condition(UUID containerId) {
        return Condition.UNAVAILABLE;
    }

    /**
     * Forgets an empty container whose owner is gone: its record is deleted once nothing of it waits for disk. A container that
     * holds anything, or is saving, failing or quarantined, is left exactly as it is. True when the discard was queued.
     */
    default boolean discardEmpty(UUID containerId) {
        return false;
    }

    record BackpackState(String itemKey, ItemStack[] contents, long revision, int rows) {
        public BackpackState {
            try {
                RuntimeContractConstraints.requireNamespacedKey(itemKey);
            } catch (IllegalArgumentException invalid) {
                throw new IllegalArgumentException("backpack state requires a namespaced item key");
            }
            // Zero means the record predates grant-time capacity and follows the current Definition.
            if (rows < 0 || rows > 6) throw new IllegalArgumentException("backpack capacity must be 0-6 rows");
            contents = copy(contents);
        }

        @Override public ItemStack[] contents() { return copy(contents); }

        private static ItemStack[] copy(ItemStack[] source) {
            if (source == null) return new ItemStack[0];
            ItemStack[] result = new ItemStack[source.length];
            for (int index = 0; index < source.length; index++) {
                result[index] = source[index] == null ? null : source[index].clone();
            }
            return result;
        }
    }
}
