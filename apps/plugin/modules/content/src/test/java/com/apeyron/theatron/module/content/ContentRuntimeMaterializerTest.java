package com.apeyron.theatron.module.content;

import com.apeyron.theatron.api.MainThread;
import com.apeyron.theatron.api.Registration;
import com.apeyron.theatron.api.runtime.InvalidRuntimeResourceException;
import com.apeyron.theatron.api.runtime.PreparedRuntimeMaterialization;
import com.apeyron.theatron.api.runtime.RuntimeMaterializationContext;
import com.apeyron.theatron.api.runtime.RuntimeResourceView;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockbukkit.mockbukkit.MockBukkit;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

final class ContentRuntimeMaterializerTest {
    @Test void keepsPreviousItemPolicyVisibleUntilGraphFinalizationPhase() throws Exception {
        var visible = new ActiveContentRuntime(StatefulContentFixture.items(), ContentPlan.empty("initial", "0".repeat(64)));
        var runtime = new ContentDeploymentRuntime(ContentRuntimeMaterializerTest::deployment, visible::activate);
        var materializer = new ContentRuntimeMaterializer(new ImmediateMainThread(), runtime, ContentRuntimeFixture::resolveTag, () -> {}, () -> {});
        var firstJson = ContentRuntimeFixture.json();
        firstJson.getAsJsonObject("body").add("interactions", com.google.gson.JsonParser.parseString(
            "[{\"id\":\"use\",\"cooldownTicks\":20,\"consumeOne\":true}]"));
        var firstResource = ContentRuntimeFixture.resource(firstJson);
        var context = ContentRuntimeFixture.context().withResources((kind, key) -> java.util.Optional.of(
            new RuntimeResourceView(key, kind, 1, ItemInteractionProgramPlanTest.program(), List.of(), List.of())));
        var first = materializer.prepare(context, List.of(firstResource));
        first.apply(); first.publish(); first.finalizePublication(); first.afterPublish();
        var nextJson = firstJson.deepCopy();
        nextJson.getAsJsonObject("body").getAsJsonArray("interactions").get(0).getAsJsonObject().addProperty("cooldownTicks", 40);
        var next = materializer.prepare(context, List.of(ContentRuntimeFixture.resource(nextJson)));
        next.apply(); next.publish(); next.awaitDurability();
        assertEquals(20, visible.snapshot().items().get("theatron:lightning_sword").interactionBindings().get(0).cooldownTicks(),
            "Existing graphs must not observe candidate policy while durability is pending");
        next.finalizePublication();
        assertEquals(40, visible.snapshot().items().get("theatron:lightning_sword").interactionBindings().get(0).cooldownTicks());
        next.compensate(context, List.of(firstResource));
        assertEquals(20, visible.snapshot().items().get("theatron:lightning_sword").interactionBindings().get(0).cooldownTicks());
        runtime.close(); visible.close();
    }

    @Test void refusesMalformedOrAmbiguousFrozenItemIdentities() throws Exception {
        var runtime = new ContentDeploymentRuntime(ContentRuntimeMaterializerTest::deployment, ignored -> {});
        var materializer = new ContentRuntimeMaterializer(new ImmediateMainThread(), runtime, ContentRuntimeFixture::resolveTag, () -> {}, () -> {});
        var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:item", "theatron:lightning_sword");
        for (String hash : List.of("", "C".repeat(64), "c".repeat(63))) {
            var fixture = ContentRuntimeFixture.json();
            fixture.getAsJsonObject("body").addProperty("definitionSha256", hash);
            assertThrows(InvalidRuntimeResourceException.class, () -> materializer.resolveReferences(
                ContentRuntimeFixture.context(), List.of(ContentRuntimeFixture.resource(fixture)), java.util.Set.of(reference)));
        }
        var fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").addProperty("definitionSha256", "c".repeat(64));
        var resource = ContentRuntimeFixture.resource(fixture);
        assertThrows(InvalidRuntimeResourceException.class, () -> materializer.resolveReferences(
            ContentRuntimeFixture.context(), List.of(resource, resource), java.util.Set.of(reference)));
    }

    @Test void resolvesOnlyVerifiedFrozenItemIdentitiesWithoutPreparingMutation() throws Exception {
        AtomicInteger prepared = new AtomicInteger();
        var runtime = new ContentDeploymentRuntime(plan -> { prepared.incrementAndGet(); return deployment(plan); }, ignored -> {});
        var materializer = new ContentRuntimeMaterializer(new ImmediateMainThread(), runtime, ContentRuntimeFixture::resolveTag, () -> {}, () -> {});
        var fixture = ContentRuntimeFixture.json();
        fixture.getAsJsonObject("body").addProperty("definitionSha256", "c".repeat(64));
        fixture.getAsJsonObject("body").add("interactions", com.google.gson.JsonParser.parseString(
            "[{\"id\":\"use\",\"cooldownTicks\":0,\"consumeOne\":false}]"));
        var reference = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:item", "theatron:lightning_sword");
        var missing = new com.apeyron.theatron.api.runtime.RuntimeResourceReference("theatron:item", "theatron:missing");
        var resource = ContentRuntimeFixture.resource(fixture);
        assertEquals(java.util.Set.of("theatron:item"), materializer.referenceKinds());
        var referenceContext = ContentRuntimeFixture.context().withResources((kind, key) -> {
            throw new AssertionError("Item identity resolution must not resolve program resources recursively");
        });
        assertEquals(java.util.Map.of(reference, "c".repeat(64)), materializer.resolveReferences(
            referenceContext, List.of(resource), java.util.Set.of(reference, missing)));
        assertEquals(java.util.Map.of(), materializer.resolveReferences(
            RuntimeMaterializationContext.local(), List.of(resource), java.util.Set.of(reference)));
        assertEquals(java.util.Map.of(), materializer.resolveReferences(ContentRuntimeFixture.context(),
            List.of(ContentRuntimeFixture.resource(ContentRuntimeFixture.json())), java.util.Set.of(reference)));
        assertEquals(0, prepared.get());
    }

    @BeforeAll
    static void startServer() {
        MockBukkit.mock();
    }

    @AfterAll
    static void stopServer() {
        MockBukkit.unmock();
    }

    @Test
    void appliesReplacesEmptiesAndCompensatesFromPreviousResources() throws Exception {
        RuntimeResourceView resource = ContentRuntimeFixture.resource(ContentRuntimeFixture.json());
        AtomicReference<ContentPlan> published = new AtomicReference<>();
        ContentDeploymentRuntime runtime = new ContentDeploymentRuntime(
            plan -> deployment(plan), published::set);
        ImmediateMainThread mainThread = new ImmediateMainThread();
        ContentRuntimeMaterializer materializer = new ContentRuntimeMaterializer(
            mainThread, runtime, ContentRuntimeFixture::resolveTag, () -> {}, () -> {});

        PreparedRuntimeMaterialization first = materializer.prepare(
            ContentRuntimeFixture.context(), List.of(resource));
        assertEquals(null, runtime.activePlan());
        first.apply();
        assertEquals(null, published.get());
        first.publish();
        assertEquals(null, published.get());
        first.finalizePublication();
        assertEquals(1, published.get().items().size());
        assertEquals("acq_R7m2kP9", published.get().acquiredDeploymentId());

        PreparedRuntimeMaterialization empty = materializer.prepare(
            ContentRuntimeFixture.context(), List.of());
        empty.apply();
        assertEquals(1, published.get().items().size());
        empty.publish();
        assertEquals(1, published.get().items().size());
        empty.finalizePublication();
        assertEquals(0, published.get().items().size());
        assertEquals("acq_R7m2kP9", published.get().acquiredDeploymentId());

        empty.compensate(ContentRuntimeFixture.context(), List.of(resource));
        assertEquals(1, published.get().items().size());
        assertEquals("acq_R7m2kP9", published.get().acquiredDeploymentId());
        assertEquals(5, mainThread.executions.get());
    }

    @Test
    void presentationMismatchFailsBeforePreparingAMutation() throws Exception {
        AtomicInteger prepared = new AtomicInteger();
        ContentDeploymentRuntime runtime = new ContentDeploymentRuntime(plan -> {
            prepared.incrementAndGet();
            return deployment(plan);
        }, ignored -> {});
        ContentRuntimeMaterializer materializer = new ContentRuntimeMaterializer(
            new ImmediateMainThread(), runtime, ContentRuntimeFixture::resolveTag, () -> {}, () -> {});
        RuntimeMaterializationContext wrong = RuntimeMaterializationContext.verified(
            "acq_wrong",
            "f".repeat(64),
            "paper-1.21.4",
            "9".repeat(64),
            ContentRuntimeFixture.context().resourcePack().orElseThrow());

        assertThrows(InvalidRuntimeResourceException.class, () -> materializer.prepare(
            wrong, List.of(ContentRuntimeFixture.resource(ContentRuntimeFixture.json()))));
        assertEquals(0, prepared.get());
    }

    private static ContentDeployment deployment(ContentPlan plan) {
        return new ContentDeployment() {
            @Override public ContentPlan plan() { return plan; }
            @Override public void apply() {}
            @Override public void close() {}
        };
    }

    private static final class ImmediateMainThread implements MainThread {
        private final AtomicInteger executions = new AtomicInteger();

        @Override public void execute(Runnable task) { executions.incrementAndGet(); task.run(); }
        @Override public Registration later(long delayTicks, Runnable task) { throw new UnsupportedOperationException(); }
        @Override public Registration repeating(long delayTicks, long periodTicks, Runnable task) {
            throw new UnsupportedOperationException();
        }
    }
}
