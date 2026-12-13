package com.apeyron.theatron.gradle.extension;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import groovy.json.JsonSlurper;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import org.gradle.testkit.runner.BuildResult;
import org.gradle.testkit.runner.GradleRunner;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ReleaseFilesTest {
    private static final SdkRelease SDK = SdkRelease.load();
    private static final String SETTINGS_REPOSITORY_WARNING = "was added by plugin";

    @TempDir
    Path project;

    @Test
    void namesTheReleaseFilesAfterTheJarOfEachTarget() throws IOException {
        writeProject("rootProject.name = \"greeter\"\n", """
                tasks.register("printPackage") {
                    val jar = tasks.named<Jar>("jar").flatMap { it.archiveFileName }
                    val release = tasks.named("writeExtensionRelease").map { it.outputs.files.singleFile.name }
                    val catalog = tasks.named("writeExtensionCatalogEntry").map { it.outputs.files.singleFile.name }
                    doLast { println("package=" + jar.get() + " " + release.get() + " " + catalog.get()) }
                }
                """);
        for (String target : SDK.targetNames().subList(0, 2)) {
            String output = runner("printPackage", "-Ptheatron.target=" + target).build().getOutput();
            String name = "greeter-" + target;
            assertTrue(output.contains("package=" + name + ".jar " + name + ".release.json " + name + ".catalog.json"), output);
        }
    }

    @Test
    void recordsTheUnknownRevisionWithoutCommitOrCheckout() throws IOException {
        String output = writeRelease(Map.of()).getOutput();
        String target = SDK.targetNames().get(SDK.targetNames().size() - 1);
        assertTrue(output.contains("is not a git checkout with a commit; greeter-" + target
                + ".release.json records the unknown source revision " + WriteExtensionRelease.UNKNOWN_SOURCE_REVISION), output);
        assertEquals(WriteExtensionRelease.UNKNOWN_SOURCE_REVISION, sourceRevision(target));
    }

    @Test
    void recordsTheStampedCommit() throws IOException {
        String commit = "ab".repeat(20);
        String output = writeRelease(Map.of("CI_COMMIT_SHA", commit)).getOutput();
        assertFalse(output.contains("unknown source revision"), output);
        assertEquals(commit, sourceRevision(SDK.targetNames().get(SDK.targetNames().size() - 1)));
    }

    @Test
    void addsPaperToProjectRepositories() throws IOException {
        writeProject("rootProject.name = \"greeter\"\n", "repositories { mavenCentral() }\n" + PRINT_REPOSITORIES);
        String output = runner("printRepositories").build().getOutput();
        assertTrue(output.contains("repositories=[PaperMC, MavenRepo]"), output);
    }

    @Test
    void movesAnExplicitPaperRepositoryToTheFront() throws IOException {
        writeProject("rootProject.name = \"greeter\"\n", """
                repositories {
                    mavenCentral()
                    maven("%s") { name = "PreferredPaper" }
                }
                """.formatted(TheatronExtensionPlugin.PAPER_REPOSITORY.replaceFirst("/$", "")) + PRINT_REPOSITORIES);
        String output = runner("printRepositories").build().getOutput();
        assertTrue(output.contains("repositories=[PreferredPaper, MavenRepo]"), output);
    }

    @Test
    void leavesSettingsRepositoriesAlone() throws IOException {
        for (String mode : new String[] {"PREFER_PROJECT", "PREFER_SETTINGS", "FAIL_ON_PROJECT_REPOS"}) {
            writeProject("""
                    dependencyResolutionManagement {
                        repositoriesMode = RepositoriesMode.%s
                        repositories {
                            mavenCentral()
                            maven("%s") { name = "PaperMC" }
                        }
                    }
                    rootProject.name = "greeter"
                    """.formatted(mode, TheatronExtensionPlugin.PAPER_REPOSITORY), PRINT_REPOSITORIES);
            String output = runner("printRepositories").build().getOutput();
            assertTrue(output.contains("repositories=[]"), output);
            assertFalse(output.contains(SETTINGS_REPOSITORY_WARNING), output);
        }
    }

    private static final String PRINT_REPOSITORIES = """
            tasks.register("printRepositories") {
                val names = provider { repositories.map { it.name } }
                doLast { println("repositories=" + names.get()) }
            }
            """;

    private BuildResult writeRelease(Map<String, String> variables) throws IOException {
        Files.writeString(project.resolve("extension.json"), "{\"id\":\"acme:greeter\",\"version\":\"1.0.0\"}");
        Files.write(project.resolve("greeter.jar"), new byte[] {1, 2, 3});
        writeProject("rootProject.name = \"greeter\"\n", """
                tasks.named<com.apeyron.theatron.gradle.extension.WriteExtensionRelease>("writeExtensionRelease") {
                    artifact.set(file("greeter.jar"))
                    manifest.set(file("extension.json"))
                }
                """);
        Map<String, String> environment = new HashMap<>(System.getenv());
        environment.remove("CI_COMMIT_SHA");
        // The project is a source copy without .git, wherever the temporary directory lives.
        environment.put("GIT_CEILING_DIRECTORIES", project.getParent() + ":" + project.toRealPath().getParent());
        environment.putAll(variables);
        return runner("writeExtensionRelease").withEnvironment(environment).build();
    }

    private String sourceRevision(String target) throws IOException {
        Path release = project.resolve("build/libs/greeter-" + target + ".release.json");
        Map<?, ?> envelope = (Map<?, ?>) new JsonSlurper().parse(release.toFile());
        return (String) ((Map<?, ?>) envelope.get("provenance")).get("sourceRevision");
    }

    private void writeProject(String settings, String build) throws IOException {
        Files.writeString(project.resolve("settings.gradle.kts"), settings);
        Files.writeString(project.resolve("build.gradle.kts"), """
                plugins { id("com.apeyron.theatron.extension") }
                theatron {
                    namespace = "acme"
                    extension {
                        name = "Greeter"
                        description = "Greets players."
                        blueprint = "com.acme.greeter.GreeterBlueprint"
                        artifactName = "greeter"
                    }
                }
                """ + build);
    }

    private GradleRunner runner(String... arguments) {
        return GradleRunner.create().withProjectDir(project.toFile()).withPluginClasspath().withArguments(arguments);
    }
}
