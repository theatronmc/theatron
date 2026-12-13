package com.apeyron.theatron.extensions.host.lifecycle

import com.apeyron.theatron.extensions.host.RegisteredEntry
import com.apeyron.theatron.extensions.sdk.runtime.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.util.UUID
import java.util.concurrent.CompletableFuture
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

class EffectAdmissionTest {
    data class Write(val actor: UUID?, val amount: Int) : EffectRequest { override fun playerId() = actor }
    interface Writes : AtMostOnceModuleContract { fun submit(request: Write): EffectOperation<Int> }
    interface Invalid : AtMostOnceModuleContract { fun submit(): String }
    interface HiddenRead : ReadOnlyModuleContract { fun read(): EffectOperation<Int> }
    private val key = ContractKey("fixture:writes", "1.0.0", Writes::class.java)
    private val other = ContractKey("fixture:other", "1.0.0", Writes::class.java)
    private val player = UUID.randomUUID()
    private fun fixture(provider: Writes, effect: String = "at-most-once", server: Boolean = false, action: ActionExecutor) = LifecycleFixture(
        overrideEntry = "example:message" to RegisteredEntry.Action("example:message", action),
        manifestPatch = { manifest ->
            for (id in listOf(key.id, other.id)) manifest.getAsJsonArray("modules").add(
                JsonParser.parseString("""{"id":"$id","version":"1.0.0"}"""))
            val entry = manifest.getAsJsonArray("entries").single { it.asJsonObject["id"].asString == "example:message" }.asJsonObject
            if (server) entry.add("scopes", JsonParser.parseString("[\"player\",\"server\"]"))
            entry.getAsJsonObject("lifecycle").addProperty("contract", key.id)
            entry.getAsJsonObject("lifecycle").addProperty("effect", effect)
        },
        configureBindings = { it.provide(key, provider); it.provide(other, provider) })
    private fun execute(f: LifecycleFixture, outcomes: MutableList<ExecutionOutcome>) =
        f.host.execute("example:message", "effect", player, JsonObject(),
            mapOf("example:welcome_text" to EntryValue.StringValue("Hello")), outcomes::add)

    @Test fun serverOperationKeepsNullAttributionAndRejectsAnInventedPlayer() {
        var submitted = 0
        val provider = object : Writes { override fun submit(request: Write): EffectOperation<Int> {
            assertNull(request.actor); submitted++; return EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(2))
        } }
        val f = fixture(provider, server = true) { context ->
            assertNull(context.playerId)
            assertThrows(IllegalArgumentException::class.java) { context.contracts.require(key).submit(Write(player, 9)) }
            val operation = context.contracts.require(key).submit(Write(null, 2))
            assertEquals(2, context.awaitCompletion(operation.completion)); ExecutionOutcome.Completed("out")
        }
        val outcomes = mutableListOf<ExecutionOutcome>()
        f.host.execute("example:message", "server-write", null, JsonObject(), mapOf("example:welcome_text" to EntryValue.StringValue("Hello")), outcomes::add)
        f.scheduler.advance(2)
        assertEquals(1, submitted); assertTrue(outcomes.single() is ExecutionOutcome.Completed); f.host.close()
    }

    @Test fun aNewerMinorOfTheContractServesAnExtensionBuiltAgainstTheOlderOne() {
        // The extension declares and asks for 1.0.0; the module binds 1.1.0 (ADR-0114, amended).
        var submitted = 0
        val provider = object : Writes { override fun submit(request: Write): EffectOperation<Int> {
            submitted++; return EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(1))
        } }
        val f = LifecycleFixture(
            overrideEntry = "example:message" to RegisteredEntry.Action("example:message") { context ->
                val operation = context.contracts.require(key).submit(Write(player, 1))
                assertEquals(1, context.awaitCompletion(operation.completion)); ExecutionOutcome.Completed("out")
            },
            manifestPatch = { manifest ->
                manifest.getAsJsonArray("modules").add(JsonParser.parseString("""{"id":"${key.id}","version":"1.0.0"}"""))
                val entry = manifest.getAsJsonArray("entries").single { it.asJsonObject["id"].asString == "example:message" }.asJsonObject
                entry.getAsJsonObject("lifecycle").addProperty("contract", key.id)
                entry.getAsJsonObject("lifecycle").addProperty("effect", "at-most-once")
            },
            configureBindings = { it.provide(ContractKey(key.id, "1.1.0", Writes::class.java), provider) })
        val outcomes = mutableListOf<ExecutionOutcome>()
        execute(f, outcomes)
        f.scheduler.advance(2)
        assertEquals(1, submitted); assertTrue(outcomes.single() is ExecutionOutcome.Completed); f.host.close()
    }

    @Test fun oneTypedSubmissionWaitsForCompletionAndRecordsItsModuleIdentity() {
        val source = CompletableFuture<Int>()
        val operationId = UUID.randomUUID()
        val requests = mutableListOf<Write>()
        val provider = object : Writes {
            override fun submit(request: Write): EffectOperation<Int> {
                requests.add(request); return EffectOperation(operationId, source)
            }
        }
        val f = fixture(provider) { context ->
            val operation = context.contracts.require(key).submit(Write(context.playerId, 2))
            assertEquals(2, context.awaitCompletion(operation.completion))
            ExecutionOutcome.Completed("out")
        }
        val outcomes = mutableListOf<ExecutionOutcome>()
        execute(f, outcomes)
        assertEquals(listOf(Write(player, 2)), requests)
        assertTrue(outcomes.isEmpty())
        assertTrue(f.diagnostics.single { it.code == "effect.submitted" }.message.contains(operationId.toString()))
        Thread { source.complete(2) }.apply { start(); join() }
        f.scheduler.advance()
        assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
        assertEquals(0, f.scheduler.pending)
        f.host.close()
    }

    @Test fun aFreshProxyCannotSubmitAgainEvenWhenTheModuleInvocationFails() {
        for (fails in listOf(false, true)) {
            var calls = 0
            val provider = object : Writes {
                override fun submit(request: Write): EffectOperation<Int> {
                    calls++
                    if (fails) throw IllegalStateException("module refused")
                    return EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(1))
                }
            }
            val f = fixture(provider) { context ->
                try { context.contracts.require(key).submit(Write(context.playerId, 1)) }
                catch (failure: IllegalStateException) { assertTrue(fails) }
                assertThrows(IllegalStateException::class.java) {
                    context.contracts.require(key).submit(Write(context.playerId, 1))
                }
                ExecutionOutcome.Completed("out")
            }
            val outcomes = mutableListOf<ExecutionOutcome>()
            execute(f, outcomes)
            assertEquals(1, calls)
            assertEquals(listOf(ExecutionOutcome.Completed("out")), outcomes)
            f.host.close()
        }
    }

    @Test fun foreignPlayersOtherContractsAndEphemeralExecutorsCannotSubmit() {
        for (mode in listOf("player", "contract", "ephemeral")) {
            var calls = 0
            val provider = object : Writes {
                override fun submit(request: Write): EffectOperation<Int> {
                    calls++; return EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(1))
                }
            }
            val f = fixture(provider, if (mode == "ephemeral") "ephemeral" else "at-most-once") { context ->
                context.contracts.require(if (mode == "contract") other else key)
                    .submit(Write(if (mode == "player") UUID.randomUUID() else context.playerId, 1))
                ExecutionOutcome.Completed("out")
            }
            val outcomes = mutableListOf<ExecutionOutcome>()
            execute(f, outcomes)
            assertEquals(0, calls, mode)
            assertTrue(outcomes.single() is ExecutionOutcome.Failed, mode)
            f.host.close()
        }
    }

    @Test fun retirementDoesNotCancelAcceptedWorkOrPermitAnotherCall() {
        val source = CompletableFuture<Int>()
        var captured: Writes? = null
        val provider = object : Writes {
            override fun submit(request: Write) = EffectOperation(UUID.randomUUID(), source)
        }
        val f = fixture(provider) { context ->
            captured = context.contracts.require(key)
            context.awaitCompletion(captured!!.submit(Write(context.playerId, 1)).completion)
            ExecutionOutcome.Completed("out")
        }
        val outcomes = mutableListOf<ExecutionOutcome>()
        val handle = execute(f, outcomes)
        handle.close()
        assertFalse(source.isDone)
        assertThrows(IllegalStateException::class.java) { captured!!.submit(Write(player, 1)) }
        source.complete(1)
        f.scheduler.advance()
        assertTrue(outcomes.isEmpty())
        assertEquals(0, f.scheduler.pending)
        f.host.close()
    }

    @Test fun operationCompletionCannotBeForgedByCompletingItsFutureCopy() {
        val source = CompletableFuture<Int>()
        val operation = EffectOperation(UUID.randomUUID(), source)
        operation.completion.toCompletableFuture().complete(99)
        assertFalse(source.isDone)
        source.complete(1)
        assertEquals(1, operation.completion.toCompletableFuture().join())
    }

    @Test fun declaringDurabilityDoesNotTurnAnOrdinaryModuleIntoAnEffectProvider() {
        assertThrows(IllegalArgumentException::class.java) {
            LifecycleFixture(manifestPatch = { manifest ->
                val entry = manifest.getAsJsonArray("entries").single {
                    it.asJsonObject["id"].asString == "example:message"
                }.asJsonObject
                entry.getAsJsonObject("lifecycle").addProperty("effect", "at-most-once")
            })
        }
    }

    @Test fun malformedEffectSurfacesAndHiddenAsyncReadsAreRefused() {
        val bindings = ModuleBindings(TestScheduler())
        assertThrows(IllegalArgumentException::class.java) {
            bindings.provide(ContractKey("fixture:invalid", "1.0.0", Invalid::class.java), object : Invalid {
                override fun submit() = "invalid"
            })
        }
        assertThrows(IllegalArgumentException::class.java) {
            bindings.provide(ContractKey("fixture:hidden", "1.0.0", HiddenRead::class.java), object : HiddenRead {
                override fun read() = EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(1))
            })
        }
        val provider = object : Writes {
            override fun submit(request: Write) = EffectOperation(UUID.randomUUID(), CompletableFuture.completedFuture(1))
        }
        assertThrows(IllegalArgumentException::class.java) {
            fixture(provider, "idempotent") { ExecutionOutcome.Completed("out") }
        }
    }
}
