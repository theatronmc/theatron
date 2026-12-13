package com.apeyron.theatron.gradle.extension;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.gradle.testkit.runner.GradleRunner;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ProvidersAndKotlinTest {
    private static final SdkRelease SDK = SdkRelease.load();
    private static final String HOST_LEVEL = KotlinVersionGuard.majorMinor(SDK.kotlinVersion());

    @TempDir
    Path project;

    @Test
    void declaredPaperDependenciesBecomeTheManifestProviders() throws IOException {
        String output = runner("plugins { id(\"com.apeyron.theatron.extension\") }\n" + theatron("""
                paper {
                    dependency("LuckPerms")
                    dependency("Vault", "1.7..<2")
                }
                """) + """
                tasks.register("printProviders") {
                    val providers = theatron.extension.paper.dependencies
                    doLast { println("providers=" + providers.get()) }
                }
                """, "printProviders").build().getOutput();
        assertTrue(output.contains("providers=[ProviderDependency[plugin=LuckPerms, versions=null], "
                + "ProviderDependency[plugin=Vault, versions=1.7..<2]]"), output);
        assertEquals("[{\"plugin\":\"LuckPerms\"},{\"plugin\":\"Vault\",\"versions\":\"1.7..<2\"}]",
                TheatronExtensionPlugin.providersJson(List.of(new ProviderDependency("LuckPerms", null),
                        new ProviderDependency("Vault", "1.7..<2"))));
    }

    @Test
    void compilesKotlinAtTheHostLanguageAndApiVersion() throws IOException {
        String output = runner(kotlin(SDK.kotlinVersion()) + """
                tasks.register("printKotlinLevel") {
                    val api = kotlin.compilerOptions.apiVersion.map { it.version }
                    val language = kotlin.compilerOptions.languageVersion.map { it.version }
                    val jvmDefault = kotlin.compilerOptions.jvmDefault
                    doLast { println("kotlin=" + api.get() + "/" + language.get() + " " + jvmDefault.get()) }
                }
                """, "printKotlinLevel").build().getOutput();
        assertTrue(output.contains("kotlin=" + HOST_LEVEL + "/" + HOST_LEVEL + " NO_COMPATIBILITY"), output);
    }

    @Test
    void refusesAKotlinOlderThanTheHosts() throws IOException {
        String output = runner(kotlin("2.3.0"), "help").buildAndFail().getOutput();
        assertTrue(output.contains("Kotlin 2.3.0 is older than the Kotlin " + SDK.kotlinVersion()
                + " the Theatron host runs; apply Kotlin " + SDK.kotlinVersion() + " or newer."), output);
    }

    @Test
    void comparesPatchVersionsNumericallyAndRequiresTheStableHostVersion() {
        assertTrue(KotlinVersionGuard.olderThan("2.4.9", "2.4.10"));
        assertTrue(KotlinVersionGuard.olderThan("2.4.10-RC", "2.4.10"));
        assertFalse(KotlinVersionGuard.olderThan("2.4.11", "2.4.10"));
    }

    private static String kotlin(String version) {
        return "plugins {\n    kotlin(\"jvm\") version \"" + version + "\"\n    id(\"com.apeyron.theatron.extension\")\n}\n"
                + theatron("");
    }

    private static String theatron(String extension) {
        return """
                theatron {
                    namespace = "acme"
                    extension {
                        name = "Greeter"
                        description = "Greets players."
                        blueprint = "com.acme.greeter.GreeterBlueprint"
                        %s
                    }
                }
                """.formatted(extension);
    }

    private GradleRunner runner(String build, String task) throws IOException {
        Files.writeString(project.resolve("settings.gradle.kts"), "rootProject.name = \"greeter\"\n");
        Files.writeString(project.resolve("build.gradle.kts"), build);
        return GradleRunner.create().withProjectDir(project.toFile()).withPluginClasspath().withArguments(task);
    }
}
