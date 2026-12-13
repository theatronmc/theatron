package com.apeyron.theatron.extensions.logic

import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.util.UUID
import java.util.concurrent.CompletionStage
import java.util.function.DoubleSupplier
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

class ChanceRuntimeTest {
    private fun action(random: DoubleSupplier): ActionExecutor {
        var chance: ActionExecutor? = null
        LogicRuntime(random).register(object : EntryRegistrar {
            override fun action(id: String, executor: ActionExecutor) {
                if (id == "theatron:logic.chance") {
                    check(chance == null) { "Duplicate chance registration" }
                    chance = executor
                }
            }
            override fun event(id: String, executor: EventExecutor) {}
            override fun condition(id: String, executor: ConditionExecutor) {}
            override fun value(id: String, executor: ValueExecutor) {}
            override fun behavior(id: String, executor: BehaviorExecutor) {}
        })
        return requireNotNull(chance)
    }

    private fun probability(text: String): EntryValue = EntryValue.StructuredValue("theatron:binary64",
        JsonObject().apply { addProperty("value", text) })

    private fun execute(action: ActionExecutor, probability: EntryValue?): ExecutionOutcome {
        val context = object : ExecutionContext {
            override val values = if (probability == null) emptyMap() else mapOf("theatron:logic.probability" to probability)
            override val playerId: UUID? get() = throw AssertionError("Chance must not require a player")
            override val generation: Long get() = throw AssertionError("Unexpected generation access")
            override val reads: ReadOnlyModuleContracts get() = throw AssertionError("Unexpected module read")
            override val contracts: ModuleContracts get() = throw AssertionError("Unexpected module effect")
            override fun configuration(): JsonObject = throw AssertionError("Probability must come from its connected input")
            override fun own(resource: AutoCloseable): Unit = throw AssertionError("Unexpected resource acquisition")
            override suspend fun pauseTicks(ticks: Long): Unit = throw AssertionError("Chance must not suspend")
            override fun emit(output: String, values: Map<String, EntryValue>): Unit = throw AssertionError("Return one outcome, do not emit")
            override suspend fun <T> awaitCompletion(completion: CompletionStage<T>): T = throw AssertionError("Unexpected asynchronous work")
        }
        var completion: Result<ExecutionOutcome>? = null
        val call: suspend () -> ExecutionOutcome = { action.execute(context) }
        call.startCoroutine(object : Continuation<ExecutionOutcome> {
            override val context = EmptyCoroutineContext
            override fun resumeWith(result: Result<ExecutionOutcome>) {
                check(completion == null) { "Action completed twice" }
                completion = result
            }
        })
        return requireNotNull(completion) { "Chance did not complete synchronously" }.getOrThrow()
    }

    @Test fun `strict threshold preserves more than nine fractional digits and draws once per call`() {
        val threshold = 0.1234567891
        val draws = listOf(Math.nextDown(threshold), threshold, Math.nextUp(threshold))
        var count = 0
        val chance = action(DoubleSupplier { draws[count++] })
        assertEquals(0, count, "Registration must not sample")
        for ((index, output) in listOf("yes", "no", "no").withIndex()) {
            assertEquals(ExecutionOutcome.Completed(output), execute(chance, probability("0.1234567891")))
            assertEquals(index + 1, count)
        }
    }

    @Test fun `probability endpoints still draw exactly once`() {
        for ((text, output) in listOf("0.0" to "no", "-0.0" to "no", "1.0" to "yes")) {
            for (draw in listOf(0.0, Math.nextDown(1.0))) {
                var count = 0
                val chance = action(DoubleSupplier { count++; draw })
                assertEquals(0, count)
                assertEquals(ExecutionOutcome.Completed(output), execute(chance, probability(text)))
                assertEquals(1, count)
            }
        }
    }

    @Test fun `invalid inputs fail before sampling`() {
        val malformed = listOf<EntryValue?>(null, EntryValue.DecimalValue("0.5"),
            EntryValue.StructuredValue("theatron:other", JsonParser.parseString("""{"value":"0.5"}""")),
            EntryValue.StructuredValue("theatron:binary64", JsonObject()),
            EntryValue.StructuredValue("theatron:binary64", JsonParser.parseString("""{"value":0}"""))) +
            listOf("-0.1", "1.0000000001", "NaN", "Infinity", "-Infinity", "0.50", "", "1.0E-999").map(::probability)
        var draws = 0
        val chance = action(DoubleSupplier { draws++; throw AssertionError("Invalid input sampled randomness") })
        for (input in malformed) assertThrows(RuntimeException::class.java) { execute(chance, input) }
        assertEquals(0, draws)
    }

    @Test fun `invalid draws fail after one sample and supplier errors are not retried`() {
        for (draw in listOf(Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY, -0.1, 1.0, 2.0)) {
            var count = 0
            val chance = action(DoubleSupplier { count++; draw })
            assertThrows(IllegalArgumentException::class.java) { execute(chance, probability("0.5")) }
            assertEquals(1, count)
        }
        var count = 0
        val failure = IllegalStateException("Random source unavailable")
        val chance = action(DoubleSupplier { count++; throw failure })
        assertSame(failure, assertThrows(IllegalStateException::class.java) { execute(chance, probability("0.5")) })
        assertEquals(1, count)
    }

    @Test fun `repeated invocations do not cache a prior outcome`() {
        var count = 0
        val chance = action(DoubleSupplier { if (count++ % 2 == 0) 0.25 else 0.75 })
        for (expected in listOf("yes", "no", "yes", "no"))
            assertEquals(ExecutionOutcome.Completed(expected), execute(chance, probability("0.5")))
        assertEquals(4, count)
    }
}
