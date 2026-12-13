package com.apeyron.theatron.packcompiler;

import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import javax.imageio.ImageIO;

public final class CompilerMain {
    private CompilerMain() {}

    public static void main(String[] args) throws Exception {
        // The Bedrock icons and atlases are drawn in memory; no display is ever needed.
        System.setProperty("java.awt.headless", "true");
        // Images are read and written in memory, PackConverter's included: ImageIO's default cache writes temporary files
        // the worker's sandbox may refuse.
        ImageIO.setUseCache(false);
        int status = args.length > 0 && args[0].equals(VanillaPacks.COMMAND)
            ? VanillaPacks.run(Arrays.copyOfRange(args, 1, args.length), System.out)
            : run(args, System.err);
        if (status != 0) System.exit(status);
    }

    static int run(String[] args, PrintStream error) throws Exception {
        if (args.length != 3) {
            throw new IllegalArgumentException("usage: compiler <input.json> <sources-directory> <output-directory>"
                + " | compiler " + VanillaPacks.COMMAND + " <directory> <minecraft-version>...");
        }
        Path inputFile = Path.of(args[0]).toAbsolutePath().normalize();
        Path sources = Path.of(args[1]).toAbsolutePath().normalize();
        Path output = Path.of(args[2]).toAbsolutePath().normalize();
        CompilerInput input = Json.read(Files.readString(inputFile, StandardCharsets.UTF_8), CompilerInput.class);
        try {
            CompilationResult result = new ResourcePackCompiler().compile(input, sources, output);
            Files.writeString(output.resolve("result.json"), Json.write(result) + "\n", StandardCharsets.UTF_8);
            return 0;
        } catch (CompilationException exception) {
            error.println(Json.write(new FailureEnvelope(
                1,
                exception.code(),
                exception.path(),
                exception.getMessage())));
            return 2;
        }
    }

    private record FailureEnvelope(int schemaVersion, String code, String path, String message) {}
}
