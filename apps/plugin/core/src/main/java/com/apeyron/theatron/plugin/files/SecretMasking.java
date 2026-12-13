package com.apeyron.theatron.plugin.files;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Replaces the value of every secret-looking key with {@code [masked]} (ADR-0130): YAML {@code key: value},
 * properties {@code key=value}, JSON {@code "key": "value"} and TOML {@code key = "value"}. A key matches
 * when it contains a secret word, so a near miss is masked rather than leaked.
 *
 * <p>A value may span lines: every line of a YAML block under a secret key (a {@code |}/{@code >} scalar, an
 * indented plain continuation or a nested block) and of a TOML {@code """}/{@code '''} string is masked too.
 * Only secret keys open a block, so what counts as secret on one line never depends on an earlier non-secret
 * line; and every line of a secret block is reported masked (blank ones and an empty-valued key included), so
 * an edit can never end a block early and expose its remaining lines.
 */
final class SecretMasking {
    static final String MASK = "[masked]";
    private static final String SECRET_WORD =
        "(?:password|passwd|secret|token|api[-_]?key|private[-_]?key|forwarding-secret|rcon\\.password)";
    private static final String SECRET_KEY = "(?<quote>[\"']?)[\\w .-]*" + SECRET_WORD + "[\\w .-]*\\k<quote>";
    private static final Pattern ASSIGNMENT = Pattern.compile(
        "(?i)" + SECRET_KEY + "\\s*[:=][ \\t]*"
            + "(?<value>\"(?:[^\"\\\\]|\\\\.)*\"|'(?:[^']|'')*'|\\S.*?(?=\\s+#|\\s*$))");
    /** A TOML multi-line string under a secret key; {@code rest} may close it on the same line. */
    private static final Pattern MULTILINE_STRING = Pattern.compile(
        "(?i)^(?<head>[ \\t]*" + SECRET_KEY + "[ \\t]*=[ \\t]*)(?<delimiter>\"\"\"|''')(?<rest>.*)$");
    /** A YAML secret key; the lines indented past its column belong to its value. */
    private static final Pattern YAML_KEY = Pattern.compile(
        "(?i)^[ \\t]*(?:-[ \\t]+)?" + SECRET_KEY + "[ \\t]*:(?<rest>(?:[ \\t].*)?)$");
    private static final Pattern EMPTY_VALUE = Pattern.compile("[ \\t]*(?:#.*)?");

    private SecretMasking() {}

    record Masked(List<String> lines, List<Integer> maskedLines) {}

    static Masked mask(List<String> lines) {
        List<String> masked = new ArrayList<>(lines.size());
        List<Integer> maskedLines = new ArrayList<>();
        int blockColumn = -1;
        boolean blockAllowsSequence = false;
        String closing = null;
        for (int index = 0; index < lines.size(); index++) {
            String line = lines.get(index);
            String shown = null;
            if (closing != null) {
                int end = line.indexOf(closing);
                shown = end < 0 ? continuation(line) : MASK + line.substring(end);
                if (end >= 0) closing = null;
            } else if (blockColumn >= 0) {
                int indent = indent(line);
                boolean sequence = blockAllowsSequence && indent == blockColumn && line.startsWith("-", indent);
                if (line.isBlank() || indent > blockColumn || sequence) shown = continuation(line);
                else blockColumn = -1;
            }
            if (shown == null) {
                Matcher string = MULTILINE_STRING.matcher(line);
                Matcher yaml = YAML_KEY.matcher(line);
                if (string.matches()) {
                    String delimiter = string.group("delimiter");
                    int end = string.group("rest").indexOf(delimiter);
                    shown = string.group("head") + delimiter + MASK
                        + (end < 0 ? "" : string.group("rest").substring(end));
                    if (end < 0) closing = delimiter;
                } else if (yaml.matches()) {
                    blockColumn = yaml.start("quote");
                    blockAllowsSequence = EMPTY_VALUE.matcher(yaml.group("rest")).matches();
                    shown = maskLine(line);
                } else {
                    shown = maskLine(line);
                    if (shown.equals(line)) {
                        masked.add(line);
                        continue;
                    }
                }
            }
            masked.add(shown);
            maskedLines.add(index + 1);
        }
        return new Masked(masked, maskedLines);
    }

    private static String continuation(String line) {
        return line.isBlank() ? line : line.substring(0, indent(line)) + MASK;
    }

    private static int indent(String line) {
        int indent = 0;
        while (indent < line.length() && (line.charAt(indent) == ' ' || line.charAt(indent) == '\t')) indent++;
        return indent;
    }

    private static String maskLine(String line) {
        Matcher matcher = ASSIGNMENT.matcher(line);
        StringBuilder out = new StringBuilder();
        int copied = 0;
        while (matcher.find()) {
            String value = matcher.group("value");
            char first = value.charAt(0);
            boolean quoted = first == '"' || first == '\'';
            out.append(line, copied, matcher.start("value"));
            out.append(quoted ? first + MASK + first : MASK);
            copied = matcher.end("value");
        }
        return copied == 0 ? line : out.append(line, copied, line.length()).toString();
    }
}
