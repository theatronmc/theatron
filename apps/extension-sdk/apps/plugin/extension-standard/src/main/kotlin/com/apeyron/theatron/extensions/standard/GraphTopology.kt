package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import java.util.PriorityQueue

internal data class GraphEdge(val from: String, val output: String, val to: String, val input: String)
internal data class GraphModel(val nodes: Map<String, JsonElement>, val entries: Map<String, JsonObject>,
    val execution: List<GraphEdge>, val data: List<GraphEdge>, val order: List<String>) {
    fun entry(id: String) = entries.getValue(nodes.getValue(id).text("entryId"))
}
internal fun evaluates(entry: JsonElement) = entry.text("family") in setOf("condition", "value")
internal fun graphOrder(ids: List<String>, edges: List<GraphEdge>): List<String> {
    val remaining = ids.associateWith { 0 }.toMutableMap()
    for (edge in edges) remaining[edge.to] = remaining.getValue(edge.to) + 1
    val ready = PriorityQueue(ids.filter { remaining[it] == 0 })
    val order = mutableListOf<String>()
    while (ready.isNotEmpty()) {
        val id = ready.remove(); order.add(id)
        for (edge in edges.filter { it.from == id }) {
            val count = remaining.getValue(edge.to) - 1; remaining[edge.to] = count
            if (count == 0) ready.add(edge.to)
        }
    }
    return order
}

internal fun graphTopology(input: JsonElement, entries: Map<String, JsonObject>, fail: (String) -> Unit): GraphModel? {
    val nodes = input.items("nodes").associateBy { it.text("id") }
    val execution = mutableListOf<GraphEdge>(); val data = mutableListOf<GraphEdge>()
    var invalid = false
    fun reject(message: String) { invalid = true; fail(message) }
    fun entry(id: String) = entries.getValue(nodes.getValue(id).text("entryId"))
    fun port(id: String, name: String) = entry(id).items("ports").find { it.text("id") == name }
    for ((id, node) in nodes) {
        for (edge in node.items("execution")) {
            val target = edge.text("node")
            val from = port(id, edge.text("output")); val to = port(target, edge.text("input"))
            if (from == null || to == null || from.text("direction") != "output" || to.text("direction") != "input" ||
                from.text("channel") != "execution" || to.text("channel") != "execution" || evaluates(entry(id)) || evaluates(entry(target))) {
                reject("$id: Invalid execution ports"); continue
            }
            execution.add(GraphEdge(id, edge.text("output"), target, edge.text("input")))
        }
        for (edge in node.items("inputs")) {
            val source = edge.text("node")
            val from = port(source, edge.text("output"))
            val to = entry(id).items("ports").singleOrNull { it.text("direction") == "input" && it.optionalText("context") == edge.text("context") }
            if (from == null || to == null || from.text("direction") != "output" || from.text("channel") == "execution" ||
                from.text("channel") != to.text("channel") || from.obj()["type"] != to.obj()["type"]) {
                reject("$id: Invalid typed input binding"); continue
            }
            data.add(GraphEdge(source, edge.text("output"), id, to.text("id")))
        }
    }
    if (invalid) return null
    val executable = nodes.keys.filter { !evaluates(entry(it)) }
    val order = graphOrder(executable, execution)
    if (order.size != executable.size) reject("Execution cycle requires bounded repetition")
    if (graphOrder(nodes.keys.toList(), data).size != nodes.size) reject("Data dependency cycle")
    if (nodes.keys.none { entry(it).text("family") == "event" }) reject("Graph requires an event")
    for (id in executable) if (entry(id).text("family") != "event" && execution.none { it.to == id }) reject("$id: Executable node is not reachable from an event")
    if (input.items("executionOrder").map { it.asString } != order) reject("Execution order differs from deterministic topology")
    return if (invalid) null else GraphModel(nodes, entries, execution, data, order)
}
