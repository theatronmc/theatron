package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID
import java.util.concurrent.CompletionStage
import java.util.function.LongBinaryOperator
import java.util.function.DoubleSupplier
import com.apeyron.theatron.api.value.Binary64Value
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

class SamplingRuntimeTest {
    private fun integerAction(random: LongBinaryOperator): ActionExecutor =
        action(LogicRuntime(integerRandom = random), "theatron:logic.random-integer")

    private fun action(runtime: LogicRuntime, entryId: String): ActionExecutor {
        var action: ActionExecutor? = null
        runtime.register(object : EntryRegistrar {
            override fun action(id: String, executor: ActionExecutor) {
                if (id == entryId) {
                    check(action == null)
                    action = executor
                }
            }
            override fun event(id: String, executor: EventExecutor) {}
            override fun condition(id: String, executor: ConditionExecutor) {}
            override fun value(id: String, executor: ValueExecutor) {}
            override fun behavior(id: String, executor: BehaviorExecutor) {}
        })
        return requireNotNull(action)
    }

    private fun execute(action: ActionExecutor, min: Long, max: Long): ExecutionOutcome = execute(action,
        mapOf("theatron:logic.minimum" to EntryValue.IntegerValue(min),
            "theatron:logic.maximum" to EntryValue.IntegerValue(max)))

    private fun execute(action: ActionExecutor, inputs: Map<String, EntryValue>): ExecutionOutcome {
        val context = object : ExecutionContext {
            override val values = inputs
            override val playerId: UUID? get() = error("Sampling must not require a player")
            override val generation: Long get() = error("Unexpected generation access")
            override val reads: ReadOnlyModuleContracts get() = error("Unexpected module read")
            override val contracts: ModuleContracts get() = error("Unexpected module effect")
            override fun configuration(): JsonObject = error("Bounds come from resolved inputs")
            override fun own(resource: AutoCloseable): Unit = error("Unexpected resource acquisition")
            override suspend fun pauseTicks(ticks: Long): Unit = error("Sampling must not suspend")
            override fun emit(output: String, values: Map<String, EntryValue>): Unit = error("Return one outcome")
            override suspend fun <T> awaitCompletion(completion: CompletionStage<T>): T = error("Unexpected async work")
        }
        var completion: Result<ExecutionOutcome>? = null
        val call: suspend () -> ExecutionOutcome = { action.execute(context) }
        call.startCoroutine(object : Continuation<ExecutionOutcome> {
            override val context = EmptyCoroutineContext
            override fun resumeWith(result: Result<ExecutionOutcome>) { check(completion == null); completion = result }
        })
        return requireNotNull(completion).getOrThrow()
    }

    @Test fun `binary64 sampling captures a numeric result once per execution`() {
        var draws = 0
        val sampler = action(LogicRuntime(random = DoubleSupplier { if (draws++ == 0) 0.25 else 0.75 }),
            "theatron:logic.random-binary64")
        fun binary64(value: Double) = EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(value).toJson())
        val inputs = mapOf("theatron:logic.minimum_binary64" to binary64(-2.0), "theatron:logic.maximum_binary64" to binary64(6.0))
        assertEquals(0, draws, "Registration must not sample")
        val first = execute(sampler, inputs)
        assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample_binary64" to binary64(0.0))), first)
        assertEquals(1, draws)
        assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample_binary64" to binary64(4.0))), execute(sampler, inputs))
        assertEquals(2, draws)
        assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample_binary64" to binary64(0.0))), first,
            "Later execution must not replace the captured first sample")
    }

    @Test fun `binary64 sampling validates bounds and draw without retry`() {
        fun binary64(value: String) = EntryValue.StructuredValue(Binary64Value.TYPE_ID,
            JsonObject().apply { addProperty("value", value) })
        var draws = 0
        val sampler = action(LogicRuntime(random = DoubleSupplier { draws++; 1.0 }),
            "theatron:logic.random-binary64")
        assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample_binary64" to binary64("7.0"))),
            execute(sampler, mapOf("theatron:logic.minimum_binary64" to binary64("7.0"),
                "theatron:logic.maximum_binary64" to binary64("7.0"))))
        assertEquals(0, draws)
        assertThrows(IllegalArgumentException::class.java) {
            execute(sampler, mapOf("theatron:logic.minimum_binary64" to binary64("8.0"),
                "theatron:logic.maximum_binary64" to binary64("-3.0")))
        }
        assertEquals(0, draws)
        assertThrows(IllegalArgumentException::class.java) {
            execute(sampler, mapOf("theatron:logic.minimum_binary64" to binary64("-3.0"),
                "theatron:logic.maximum_binary64" to binary64("8.0")))
        }
        assertEquals(1, draws)
    }

    @Test fun `binary64 sampling handles opposite extreme bounds inside half-open interval`() {
        val draws = ArrayDeque(listOf(0.0, Math.nextDown(1.0)))
        val sampler = action(LogicRuntime(random = DoubleSupplier { draws.removeFirst() }),
            "theatron:logic.random-binary64")
        fun binary64(value: Double) = EntryValue.StructuredValue(Binary64Value.TYPE_ID, Binary64Value(value).toJson())
        val minimum = -Double.MAX_VALUE
        val maximum = Double.MAX_VALUE
        val inputs = mapOf("theatron:logic.minimum_binary64" to binary64(minimum),
            "theatron:logic.maximum_binary64" to binary64(maximum))
        val results = listOf(execute(sampler, inputs), execute(sampler, inputs))
            .map { (it as ExecutionOutcome.Completed).values.getValue("theatron:logic.sample_binary64") }
        for (value in results) {
            val number = Binary64Value.fromJson((value as EntryValue.StructuredValue).value.asJsonObject).value()
            assertTrue(number.isFinite()); assertTrue(number >= minimum); assertTrue(number < maximum)
        }
    }

    @Test fun `binary64 random source failure propagates once`() {
        var draws = 0
        val failure = IllegalStateException("Binary64 random source unavailable")
        val sampler = action(LogicRuntime(random = DoubleSupplier { draws++; throw failure }),
            "theatron:logic.random-binary64")
        fun binary64(value: Double) = EntryValue.StructuredValue(Binary64Value.TYPE_ID,
            Binary64Value(value).toJson())
        val inputs = mapOf("theatron:logic.minimum_binary64" to binary64(-3.0),
            "theatron:logic.maximum_binary64" to binary64(8.0))
        assertSame(failure, assertThrows(IllegalStateException::class.java) { execute(sampler, inputs) })
        assertEquals(1, draws)
    }

    @Test fun `integer sampling captures one inclusive result per execution`() {
        val bounds = mutableListOf<Pair<Long, Long>>()
        val action = integerAction(LongBinaryOperator { minimum, exclusiveMaximum ->
            bounds.add(minimum to exclusiveMaximum)
            if (bounds.size == 1) minimum else exclusiveMaximum - 1
        })
        assertTrue(bounds.isEmpty(), "Registration must not sample")
        assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample" to EntryValue.IntegerValue(-3))),
            execute(action, -3, 7))
        assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample" to EntryValue.IntegerValue(7))),
            execute(action, -3, 7))
        assertEquals(listOf(-3L to 8L, -3L to 8L), bounds)
    }

    @Test fun `equal bounds and inverted ranges never request randomness`() {
        val action = integerAction(LongBinaryOperator { _, _ -> error("Unexpected random draw") })
        for (value in listOf(-9_007_199_254_740_991L, 0L, 9_007_199_254_740_991L)) {
            assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample" to EntryValue.IntegerValue(value))),
                execute(action, value, value))
        }
        assertThrows(IllegalArgumentException::class.java) { execute(action, 8, -3) }
    }

    @Test fun `full transport range reaches its upper endpoint without overflow`() {
        val bounds = mutableListOf<Pair<Long, Long>>()
        val action = integerAction(LongBinaryOperator { minimum, maximum ->
            bounds.add(minimum to maximum)
            9_007_199_254_740_991L
        })
        assertEquals(ExecutionOutcome.Completed("out", mapOf("theatron:logic.sample" to EntryValue.IntegerValue(9_007_199_254_740_991L))),
            execute(action, -9_007_199_254_740_991L, 9_007_199_254_740_991L))
        assertEquals(listOf(-9_007_199_254_740_991L to 9_007_199_254_740_992L), bounds)
    }

    @Test fun `out of range samples fail without retry or output`() {
        for (sample in listOf(-4L, 8L, Long.MIN_VALUE, Long.MAX_VALUE)) {
            var draws = 0
            val action = integerAction(LongBinaryOperator { _, _ -> draws++; sample })
            assertThrows(IllegalArgumentException::class.java) { execute(action, -3, 7) }
            assertEquals(1, draws)
        }
    }

    @Test fun `random source failure propagates once`() {
        var draws = 0
        val failure = IllegalStateException("Random source unavailable")
        val action = integerAction(LongBinaryOperator { _, _ -> draws++; throw failure })
        assertSame(failure, assertThrows(IllegalStateException::class.java) { execute(action, -3, 7) })
        assertEquals(1, draws)
    }
}
