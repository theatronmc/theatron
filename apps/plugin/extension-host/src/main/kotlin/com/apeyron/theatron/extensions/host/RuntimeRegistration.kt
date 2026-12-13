package com.apeyron.theatron.extensions.host

import com.apeyron.theatron.extensions.sdk.runtime.*
import java.util.Collections

sealed class RegisteredEntry(val id: String, val family: String) {
    class Event(id: String, val executor: EventExecutor) : RegisteredEntry(id, "event")
    class Condition(id: String, val executor: ConditionExecutor) : RegisteredEntry(id, "condition")
    class Value(id: String, val executor: ValueExecutor) : RegisteredEntry(id, "value")
    class Action(id: String, val executor: ActionExecutor) : RegisteredEntry(id, "action")
    class Behavior(id: String, val executor: BehaviorExecutor) : RegisteredEntry(id, "behavior")
}

internal class RuntimeRegistration(artifact: VerifiedArtifact) : EntryRegistrar {
    private val expected = artifact.manifest().getAsJsonArray("entries").associate {
        it.asJsonObject["id"].asString to it.asJsonObject["family"].asString
    }
    private val registered = linkedMapOf<String, RegisteredEntry>()
    private var sealed = false
    private val owner = Thread.currentThread()
    override fun event(id: String, executor: EventExecutor) = add(RegisteredEntry.Event(id, executor))
    override fun condition(id: String, executor: ConditionExecutor) = add(RegisteredEntry.Condition(id, executor))
    override fun value(id: String, executor: ValueExecutor) = add(RegisteredEntry.Value(id, executor))
    override fun action(id: String, executor: ActionExecutor) = add(RegisteredEntry.Action(id, executor))
    override fun behavior(id: String, executor: BehaviorExecutor) = add(RegisteredEntry.Behavior(id, executor))
    private fun add(entry: RegisteredEntry) {
        admission(Thread.currentThread() === owner, "registration.thread") { "Registration must stay on the loading thread" }
        admission(!sealed, "registration.closed") { "Registration is closed" }
        admission(expected[entry.id] == entry.family, "registration.mismatch") { "${entry.id} does not declare ${entry.family}" }
        admission(!registered.containsKey(entry.id), "registration.duplicate") { "${entry.id} registered twice" }
        registered[entry.id] = entry
    }
    fun abort() { sealed = true; registered.clear() }
    fun seal(): Map<String, RegisteredEntry> {
        sealed = true
        admission(registered.keys == expected.keys, "registration.incomplete") { "Missing executors: ${expected.keys - registered.keys}" }
        return Collections.unmodifiableMap(registered.toMap())
    }
}
