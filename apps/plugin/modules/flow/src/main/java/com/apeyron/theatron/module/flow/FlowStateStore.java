package com.apeyron.theatron.module.flow;

import com.apeyron.theatron.api.runtime.RuntimeDeploymentContext;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class FlowStateStore {
    private static final String COMPLETION_PREFIX = "quest-completion:";
    /** Prefixes a deployment id follows in a key; the last four are NpcFlowTriggerRuntime's start cooldowns. */
    private static final List<String> DEPLOYMENT_KEY_PREFIXES = List.of("", "reward:", "global:",
        "right-click:", "left-click:", "damaged:", "proximity:");
    private final File file;
    private final Set<String> seen = new HashSet<>();
    private final Set<String> pending = new HashSet<>();
    private final Set<String> ambiguous = new HashSet<>();
    private final Map<String, String> outcomes = new HashMap<>();
    private final Map<String, Long> cooldowns = new HashMap<>();
    private RuntimeDeploymentContext deploymentContext = RuntimeDeploymentContext.local();
    private boolean available = true;

    FlowStateStore(File dataFolder) {
        this.file = new File(dataFolder, "flow-state.txt");
        load();
    }

    synchronized String activeDeploymentId() {
        return deploymentContext.activeDeploymentId();
    }

    synchronized void activateDeployment(RuntimeDeploymentContext deploymentContext) {
        RuntimeDeploymentContext next = deploymentContext == null ? RuntimeDeploymentContext.local() : deploymentContext;
        if (this.deploymentContext.equals(next)) return;
        this.deploymentContext = next;
        pending.forEach(ambiguous::add);
        pending.clear();
        if (!save()) throw new IllegalStateException("Flow durable state is unavailable");
    }

    /** Only called after the publication can no longer compensate back to its predecessor. */
    synchronized void retirePreviousDeployments(String expectedDeployment) {
        if (!activeDeploymentId().equals(expectedDeployment)) return;
        java.util.function.Predicate<String> current = key -> key.startsWith(COMPLETION_PREFIX)
            || DEPLOYMENT_KEY_PREFIXES.stream().anyMatch(prefix -> key.startsWith(prefix + expectedDeployment + ":"));
        outcomes.keySet().removeIf(key -> !current.test(key));
        seen.removeIf(key -> !current.test(key));
        cooldowns.keySet().removeIf(key -> !current.test(key));
        ambiguous.removeIf(key -> !current.test(key));
        if (!save()) throw new IllegalStateException("Flow durable state is unavailable");
    }

    synchronized boolean markFirst(String key) {
        if (!available) return false;
        boolean added = seen.add(key);
        if (added && !save()) {
            seen.remove(key);
            return false;
        }
        return added;
    }

    synchronized boolean reserve(String key) {
        if (!available || seen.contains(key) || pending.contains(key) || ambiguous.contains(key)) return false;
        pending.add(key);
        if (save()) return true;
        pending.remove(key);
        return false;
    }

    synchronized boolean reserveCooldown(String key, long now) {
        if (!available || pending.contains(key) || nextAllowedAt(key) > now) return false;
        pending.add(key);
        if (save()) return true;
        pending.remove(key);
        return false;
    }

    synchronized boolean completeReservation(String key) {
        if (!available || !pending.remove(key) && !ambiguous.remove(key)) return false;
        seen.add(key);
        if (save()) return true;
        seen.remove(key);
        ambiguous.add(key);
        pending.remove(key);
        return false;
    }

    synchronized String outcome(String key) { return available ? outcomes.get(key) : null; }

    synchronized boolean completeOutcome(String key, String outcome) {
        if (!available || !pending.remove(key)) return false;
        outcomes.put(key, outcome); seen.add(key);
        if (save()) return true;
        outcomes.remove(key); seen.remove(key); ambiguous.add(key); return false;
    }

    synchronized boolean isClaimed(String key) {
        return seen.contains(key);
    }

    synchronized boolean isAmbiguous(String key) {
        return ambiguous.contains(key);
    }

    synchronized boolean completeCooldownReservation(String key, long epochMillis) {
        if (!available || !pending.remove(key)) return false;
        Long previous = cooldowns.put(key, epochMillis);
        if (save()) return true;
        pending.add(key);
        if (previous == null) cooldowns.remove(key); else cooldowns.put(key, previous);
        return false;
    }

    synchronized boolean cancelReservation(String key) {
        if (!pending.remove(key)) return true;
        if (save()) return true;
        pending.add(key);
        return false;
    }

    synchronized boolean markAmbiguous(String key) {
        if (!available) return false;
        pending.remove(key);
        ambiguous.add(key);
        return save();
    }

    synchronized long nextAllowedAt(String key) {
        return cooldowns.getOrDefault(key, 0L);
    }

    synchronized void delayUntil(String key, long epochMillis) {
        if (!available) throw new IllegalStateException("Flow durable state is unavailable");
        Long previous = cooldowns.put(key, epochMillis);
        if (save()) return;
        if (previous == null) cooldowns.remove(key); else cooldowns.put(key, previous);
        throw new IllegalStateException("Flow durable state is unavailable");
    }

    synchronized boolean tryDelay(String key, long now, long epochMillis) {
        if (!available || nextAllowedAt(key) > now) return false;
        Long previous = cooldowns.put(key, epochMillis);
        if (save()) return true;
        if (previous == null) cooldowns.remove(key); else cooldowns.put(key, previous);
        return false;
    }

    synchronized boolean isAvailable() {
        return available;
    }

    private void load() {
        if (!file.isFile()) return;
        try {
            for (String line : Files.readAllLines(file.toPath())) {
                if (line.startsWith("deployment=")) deploymentContext = RuntimeDeploymentContext.active(line.substring("deployment=".length()));
                else if (line.startsWith("outcome=")) {
                    String raw = line.substring("outcome=".length()); int split = raw.indexOf('\t');
                    if (split < 1) throw new IOException("Invalid invocation outcome");
                    String encoded = raw.substring(split + 1);
                    com.apeyron.theatron.api.flow.InvocationOutcomeCodec.decode(encoded);
                    if (outcomes.put(raw.substring(0, split), encoded) != null) throw new IOException("Duplicate invocation outcome");
                }
                else if (line.startsWith("seen=")) seen.add(line.substring("seen=".length()));
                else if (line.startsWith("pending=")) {
                    pending.add(line.substring("pending=".length()));
                }
                else if (line.startsWith("ambiguous=")) {
                    ambiguous.add(line.substring("ambiguous=".length()));
                }
                else if (line.startsWith("cooldown=")) {
                    String raw = line.substring("cooldown=".length());
                    int split = raw.lastIndexOf('\t');
                    if (split > 0) cooldowns.put(raw.substring(0, split), Long.parseLong(raw.substring(split + 1)));
                }
                else if (!line.isBlank()) throw new IOException("Unknown Flow state record");
            }
        } catch (IOException | RuntimeException ignored) {
            outcomes.clear();
            seen.clear();
            pending.clear();
            ambiguous.clear();
            cooldowns.clear();
            deploymentContext = RuntimeDeploymentContext.local();
            available = false;
        }
        if (available) {
            pending.forEach(ambiguous::add);
            pending.clear();
        }
    }

    private boolean save() {
        if (!available) return false;
        if (!file.getParentFile().isDirectory() && !file.getParentFile().mkdirs()) {
            available = false;
            return false;
        }
        StringBuilder out = new StringBuilder("deployment=").append(deploymentContext.activeDeploymentId()).append('\n');
        outcomes.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(entry -> out.append("outcome=").append(entry.getKey()).append('\t').append(entry.getValue()).append('\n'));
        seen.stream().sorted().forEach(key -> out.append("seen=").append(key).append('\n'));
        ambiguous.stream().sorted().forEach(key -> out.append("ambiguous=").append(key).append('\n'));
        pending.stream().sorted().forEach(key -> out.append("pending=").append(key).append('\n'));
        cooldowns.entrySet().stream()
            .sorted(Map.Entry.comparingByKey())
            .forEach(entry -> out.append("cooldown=").append(entry.getKey()).append('\t').append(entry.getValue()).append('\n'));
        try {
            File temporary = new File(file.getParentFile(), file.getName() + ".tmp");
            Files.writeString(temporary.toPath(), out.toString());
            try {
                Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING);
            } catch (java.nio.file.AtomicMoveNotSupportedException ignored) {
                Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
            }
            return true;
        } catch (IOException ignored) {
            available = false;
            return false;
        }
    }
}
