package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.standard.GraphPreflight
import com.google.gson.JsonObject

internal data class GraphExecutionEdge(val output: String, val node: String)
internal data class GraphInputEdge(val context: String, val node: String, val output: String)
internal class GraphNodePlan(val id: String, val definition: RuntimeDefinition, private val config: JsonObject,
    val execution: List<GraphExecutionEdge>, val inputs: List<GraphInputEdge>) {
    val evaluator get() = definition.descriptor["family"].asString in setOf("value", "condition")
    val event get() = definition.descriptor["family"].asString == "event"
    val outputContexts = definition.descriptor.getAsJsonArray("ports").filter {
        it.asJsonObject["direction"].asString == "output" && it.asJsonObject.has("context")
    }.associate { it.asJsonObject["id"].asString to it.asJsonObject["context"].asString }
    fun configuration(): JsonObject = config.deepCopy()
}
internal class GraphPlan(compiled: JsonObject, definitions: Map<String, RuntimeDefinition>) {
    val scope = compiled["scope"].asString
    val nodes: Map<String, GraphNodePlan>
    private val evaluations: Map<String, List<GraphNodePlan>>
    init {
        val detached = compiled.deepCopy()
        val errors = GraphPreflight.validate(detached, definitions.mapValues { it.value.descriptor })
        require(errors.isEmpty()) { errors.joinToString("; ") }
        nodes = detached.getAsJsonArray("nodes").associate { element ->
            val node = element.asJsonObject
            val id = node["id"].asString
            id to GraphNodePlan(id, definitions.getValue(node["entryId"].asString), node.getAsJsonObject("configuration"),
                node.getAsJsonArray("execution").map { GraphExecutionEdge(it.asJsonObject["output"].asString, it.asJsonObject["node"].asString) },
                node.getAsJsonArray("inputs").map { GraphInputEdge(it.asJsonObject["context"].asString, it.asJsonObject["node"].asString, it.asJsonObject["output"].asString) })
        }
        evaluations = nodes.mapValues { (_, node) ->
            val seen = mutableSetOf<String>(); val ordered = mutableListOf<GraphNodePlan>()
            fun visit(consumer: GraphNodePlan) {
                for (input in consumer.inputs) {
                    val source = nodes.getValue(input.node)
                    if (source.evaluator && seen.add(source.id)) { visit(source); ordered.add(source) }
                }
            }
            visit(node); ordered.toList()
        }
    }
    fun evaluations(node: GraphNodePlan) = evaluations.getValue(node.id)
}
