package com.apeyron.theatron.extensions.standard

import com.google.gson.JsonElement

private data class ContextFrame(var values: MutableMap<String, JsonElement>, val ancestors: MutableSet<String>)

/** Incoming execution paths are independent invocations, never a synchronization barrier. */
internal fun validateGraphContext(model: GraphModel, fail: (String) -> Unit) {
    val frames = mutableMapOf<String, ContextFrame>(); val paths = mutableMapOf<String, Int>(); val used = mutableSetOf<String>()
    var work = 0
    fun budget(): Boolean {
        work++
        if (work > 4096) { if (work == 4097) fail("Expanded evaluation budget exceeds 4096"); return false }
        return true
    }
    fun inputs(id: String, frame: ContextFrame, visiting: MutableSet<String>, memo: MutableSet<String>): MutableMap<String, JsonElement> {
        val entry = model.entry(id)
        val values = frame.values.toMutableMap()
        val configuration = model.nodes.getValue(id).obj()["configuration"].obj()
        for (port in entry.items("ports").filter { it.obj().has("literalField") }) {
            values.remove(port.text("context"))
            val literal = configuration.has(port.text("literalField"))
            val connected = model.data.any { it.to == id && it.input == port.text("id") }
            if (literal == connected) fail("$id: Choose exactly one literal or connected input source")
            if (literal) values[port.text("context")] = port.obj()["type"]
        }
        for (edge in model.data.filter { it.to == id }) {
            val source = model.entry(edge.from)
            val output = source.items("ports").first { it.text("id") == edge.output }
            val input = entry.items("ports").first { it.text("id") == edge.input }
            if (evaluates(source)) {
                used.add(edge.from)
                if (edge.from !in memo && edge.from !in visiting && budget()) {
                    visiting.add(edge.from); inputs(edge.from, frame, visiting, memo)
                    visiting.remove(edge.from); memo.add(edge.from)
                }
            } else if (edge.from !in frame.ancestors) fail("$id: Data source must execute earlier on every incoming path")
            values[input.text("context")] = output.obj()["type"]
        }
        for (consumed in entry.items("consumes")) {
            if (values[consumed.text("key")] != consumed.obj()["type"]) fail("$id: Consumed context is not guaranteed with the required type")
        }
        if (values.size > 64) fail("$id: Invocation context exceeds 64 keys")
        return values
    }
    var totalPaths = 0
    for (id in model.order) {
        val entry = model.entry(id)
        val parents = model.execution.filter { it.to == id }.map { it.from }
        val inherited = parents.map { frames.getValue(it) }
        val frame = ContextFrame(inherited.firstOrNull()?.values?.toMutableMap() ?: mutableMapOf(),
            inherited.firstOrNull()?.ancestors?.toMutableSet() ?: mutableSetOf())
        for (parent in inherited.drop(1)) {
            frame.values.entries.removeIf { (key, type) -> parent.values[key] != type }
            frame.ancestors.retainAll(parent.ancestors)
        }
        val count = if (parents.isEmpty()) 1 else parents.sumOf { paths.getValue(it) }.coerceAtMost(4097)
        paths[id] = count; totalPaths += count
        if (totalPaths > 4096) { fail("Expanded execution budget exceeds 4096"); return }
        val memo = mutableSetOf<String>()
        frame.values = inputs(id, frame, mutableSetOf(), memo)
        totalPaths += count * memo.size
        if (totalPaths > 4096) { fail("Expanded invocation budget exceeds 4096"); return }
        for (produced in entry.items("produces")) frame.values[produced.text("key")] = produced.obj()["type"]
        if (frame.values.size > 64) fail("$id: Produced context exceeds 64 keys")
        frame.ancestors.add(id); frames[id] = frame
    }
    for (id in model.nodes.keys) if (evaluates(model.entry(id)) && id !in used) fail("$id: Evaluator is not used by executable flow")
}
