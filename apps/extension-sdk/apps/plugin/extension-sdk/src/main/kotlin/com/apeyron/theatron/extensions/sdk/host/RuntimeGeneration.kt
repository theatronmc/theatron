package com.apeyron.theatron.extensions.sdk.host

import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import java.util.UUID

/**
 * Module-facing execution seam; authoring/publication owns the graph that invokes these entries.
 * Direct condition/value/execute calls supply already-resolved input values. Graph programs own
 * literal-versus-connection resolution; the host validates field constraints on both paths.
 */
interface RuntimeGeneration : AutoCloseable {
    val generation: Long
    val active: Boolean
    val instanceCount: Int
    val subscriptionCount: Int
    val queuedEvents: Int
    val ownedResources: Int
    val pendingJobs: Int
    fun prepareGraph(programId: String, compiled: JsonObject): RuntimeGraphProgram
    fun subscribe(id: String, instanceId: String, configuration: JsonObject, callback: (EventOccurrence) -> Unit): AutoCloseable
    fun execute(id: String, instanceId: String, player: UUID?, configuration: JsonObject, values: Map<String, EntryValue>, completion: (ExecutionOutcome) -> Unit): AutoCloseable
    fun condition(id: String, player: UUID?, configuration: JsonObject, values: Map<String, EntryValue>): Boolean
    fun value(id: String, player: UUID?, configuration: JsonObject, values: Map<String, EntryValue>): EntryValue
    fun retirePlayer(player: UUID)
}
