package com.apeyron.theatron.module.bedrock;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * One-key edits of third-party YAML files that keep every other byte: comments, order, quoting and
 * line endings. A YAML round-trip would drop the comments Geyser and ViaVersion ship, so these
 * edits work on lines, and only on the simple shapes those plugins write themselves. Any other
 * shape of a key they must edit is refused with {@link UnsupportedShape}: nothing is written.
 */
final class YamlLines {
    private static final Pattern CLONE_REMOTE_PORT =
        Pattern.compile("^(\\s+clone-remote-port:)([ \\t]*)([^#\\r\\n]*?)([ \\t]*#[^\\r\\n]*)?(\\r?\\n)?$");
    private static final Pattern SEQUENCE_ITEM = Pattern.compile("^[ \\t]*-[ \\t]+([^#\\r\\n]*?)[ \\t]*(#.*)?(\\r?\\n)?$");

    /** A key this class must edit is written in a form it does not parse safely. */
    static final class UnsupportedShape extends Exception {
        UnsupportedShape(String message) {
            super(message);
        }
    }

    private YamlLines() {}

    /**
     * Geyser's {@code bedrock.clone-remote-port} set to {@code true}, else the text unchanged when it
     * already is; null when the file has no top-level {@code bedrock:} block to edit.
     */
    static String enableCloneRemotePort(String text) {
        List<String> lines = lines(text);
        int header = -1;
        for (int i = 0; i < lines.size(); i++) {
            if (lines.get(i).matches("^bedrock:[ \\t]*(#.*)?\\r?\\n?$")) {
                header = i;
                break;
            }
        }
        if (header < 0) return null;
        String indent = null;
        int portLine = -1;
        int end = header + 1;
        for (; end < lines.size(); end++) {
            String line = lines.get(end);
            if (line.isBlank()) continue;
            if (!Character.isWhitespace(line.charAt(0))) break;
            String trimmed = line.strip();
            if (trimmed.startsWith("#")) continue;
            String lead = line.substring(0, line.length() - line.stripLeading().length());
            if (indent == null) indent = lead;
            if (!lead.equals(indent)) continue;
            Matcher key = CLONE_REMOTE_PORT.matcher(line);
            if (key.matches()) {
                if ("true".equals(key.group(3))) return text;
                String spacing = key.group(2).isEmpty() ? " " : key.group(2);
                lines.set(end, key.group(1) + spacing + "true"
                    + Objects.toString(key.group(4), "") + Objects.toString(key.group(5), ""));
                return String.join("", lines);
            }
            if (trimmed.startsWith("port:")) portLine = end;
        }
        if (indent == null) indent = "  ";
        int after = portLine >= 0 ? portLine : header;
        String newline = newline(text);
        if (!lines.get(after).endsWith("\n")) lines.set(after, lines.get(after) + newline);
        lines.add(after + 1, indent + "clone-remote-port: true" + newline);
        return String.join("", lines);
    }

    /** ViaVersion's {@code block-versions} set to exactly {@code versions}; unchanged when it already is. */
    static String replaceBlockVersions(String text, List<String> versions) throws UnsupportedShape {
        TopLevelList list = list(text, "block-versions");
        String rendered = "block-versions: " + flow(versions.stream().map(YamlLines::quoted).toList());
        if (list == null) {
            String newline = newline(text);
            return text + (text.isEmpty() || text.endsWith("\n") ? "" : newline) + rendered + newline;
        }
        if (list.values().equals(versions)) return text;
        // The header and item lines become one flow line; comments and blanks between items stay.
        List<String> out = new ArrayList<>(list.lines().subList(0, list.header()));
        out.add(rendered + list.headerComment() + list.newline());
        for (int i = list.header() + 1; i < list.end(); i++) {
            if (!list.itemLines().contains(i)) out.add(list.lines().get(i));
        }
        out.addAll(list.lines().subList(list.end(), list.lines().size()));
        return String.join("", out);
    }

    /**
     * ViaVersion's {@code block-versions} without the one exact entry {@code version}; every other
     * line and entry keeps its own spelling. Unchanged when the entry, or the key, is absent.
     */
    static String removeBlockedVersion(String text, String version) throws UnsupportedShape {
        TopLevelList list = list(text, "block-versions");
        if (list == null || !list.values().contains(version)) return text;
        List<String> out = new ArrayList<>(list.lines());
        if (list.flow()) {
            List<String> kept = new ArrayList<>();
            for (int i = 0; i < list.values().size(); i++) {
                if (!list.values().get(i).equals(version)) kept.add(list.raw().get(i));
            }
            out.set(list.header(), "block-versions: " + flow(kept) + list.headerComment() + list.newline());
            return String.join("", out);
        }
        List<Integer> removed = new ArrayList<>();
        for (int i = 0; i < list.values().size(); i++) {
            if (list.values().get(i).equals(version)) removed.add(list.itemLines().get(i));
        }
        if (removed.size() == list.values().size()) {
            out.set(list.header(), "block-versions: []" + list.headerComment() + list.newline());
        }
        for (int i = removed.size() - 1; i >= 0; i--) out.remove((int) removed.get(i));
        return String.join("", out);
    }

    /**
     * The plain scalar at a block-mapping {@code path} (e.g. {@code proxies}, {@code proxy-protocol}),
     * quotes and trailing comment removed; null when any key on the path is absent.
     */
    static String scalar(String text, String... path) {
        int line = find(lines(text), path);
        if (line < 0) return null;
        Matcher value = leaf(path[path.length - 1]).matcher(lines(text).get(line));
        return value.matches() ? unquoted(value.group(3)) : null;
    }

    /**
     * The scalar at {@code path} set to {@code value}, keeping its spacing, comment and line ending;
     * the text unchanged when it already is; null when the key is absent or not a plain scalar line.
     * Nothing is ever added: a file without the key is not one this edit knows.
     */
    static String setScalar(String text, String value, String... path) {
        List<String> lines = lines(text);
        int line = find(lines, path);
        if (line < 0) return null;
        Matcher key = leaf(path[path.length - 1]).matcher(lines.get(line));
        if (!key.matches() || key.group(3).isEmpty()) return null;
        if (value.equals(key.group(3))) return text;
        String spacing = key.group(2).isEmpty() ? " " : key.group(2);
        lines.set(line, key.group(1) + spacing + value
            + Objects.toString(key.group(4), "") + Objects.toString(key.group(5), ""));
        return String.join("", lines);
    }

    private static Pattern leaf(String key) {
        return Pattern.compile("^([ \\t]*" + Pattern.quote(key)
            + ":)([ \\t]*)([^#\\r\\n]*?)([ \\t]*#[^\\r\\n]*)?(\\r?\\n)?$");
    }

    /**
     * The line of the last key on a block-mapping path, walking one indentation level per key: a
     * key counts only at its parent's child indent, so a same-named key elsewhere never matches.
     */
    private static int find(List<String> lines, String... path) {
        int from = 0;
        int to = lines.size();
        String indent = "";
        for (int depth = 0; depth < path.length; depth++) {
            int found = -1;
            for (int i = from; i < to; i++) {
                String line = lines.get(i);
                if (line.isBlank() || line.strip().startsWith("#")) continue;
                String lead = line.substring(0, line.length() - line.stripLeading().length());
                if (!lead.equals(indent)) continue;
                String rest = line.substring(lead.length());
                if (rest.startsWith(path[depth] + ":")) {
                    found = i;
                    break;
                }
            }
            if (found < 0) return -1;
            if (depth == path.length - 1) return found;
            // The child block: every following line indented deeper than this key.
            from = found + 1;
            int end = from;
            String child = null;
            for (; end < to; end++) {
                String line = lines.get(end);
                if (line.isBlank() || line.strip().startsWith("#")) continue;
                String lead = line.substring(0, line.length() - line.stripLeading().length());
                if (lead.length() <= indent.length()) break;
                if (child == null) child = lead;
            }
            if (child == null) return -1;
            to = end;
            indent = child;
        }
        return -1;
    }

    /** The entries of a top-level list, or null when the key is absent. */
    static List<String> values(String text, String key) throws UnsupportedShape {
        TopLevelList list = list(text, key);
        return list == null ? null : list.values();
    }

    /**
     * A top-level list and where it sits: {@code header} is the key's line, {@code end} is one past
     * its last item line, and blank or comment lines may sit between items.
     */
    private record TopLevelList(List<String> lines, int header, int end, boolean flow, List<String> raw,
                                List<String> values, List<Integer> itemLines, String headerComment,
                                String newline) {}

    private static TopLevelList list(String text, String key) throws UnsupportedShape {
        List<String> lines = lines(text);
        Pattern header = Pattern.compile(
            "^" + Pattern.quote(key) + ":[ \\t]*(\\[[^\\]#]*\\])?[ \\t]*(#[^\\r\\n]*)?(\\r?\\n)?$");
        for (int i = 0; i < lines.size(); i++) {
            if (!lines.get(i).startsWith(key + ":")) continue;
            Matcher match = header.matcher(lines.get(i));
            if (!match.matches()) throw new UnsupportedShape(key + " is not a list Theatron edits");
            String newline = match.group(3) == null ? newline(text) : match.group(3);
            String comment = match.group(2) == null ? "" : " " + match.group(2);
            List<String> raw = new ArrayList<>();
            List<Integer> itemLines = new ArrayList<>();
            int end = i + 1;
            boolean flow = match.group(1) != null;
            if (flow) {
                String inner = match.group(1).substring(1, match.group(1).length() - 1);
                for (String item : inner.split(",")) if (!item.isBlank()) raw.add(item.strip());
            } else {
                for (int j = i + 1; j < lines.size(); j++) {
                    String line = lines.get(j);
                    if (line.isBlank() || line.strip().startsWith("#")) continue;
                    Matcher item = SEQUENCE_ITEM.matcher(line);
                    if (item.matches()) {
                        raw.add(item.group(1));
                        itemLines.add(j);
                        end = j + 1;
                        continue;
                    }
                    if (Character.isWhitespace(line.charAt(0))) {
                        throw new UnsupportedShape(key + " has a nested entry Theatron does not edit");
                    }
                    break;
                }
            }
            for (String item : raw) {
                if (!balancedQuotes(item)) throw new UnsupportedShape(key + " has an entry Theatron does not parse");
            }
            List<String> values = raw.stream().map(YamlLines::unquoted).toList();
            return new TopLevelList(lines, i, end, flow, raw, values, itemLines, comment, newline);
        }
        return null;
    }

    private static boolean balancedQuotes(String item) {
        String v = item.strip();
        boolean quoted = v.startsWith("\"") || v.startsWith("'");
        if (!quoted) return !v.contains("\"") && !v.contains("'");
        return v.length() >= 2 && v.charAt(v.length() - 1) == v.charAt(0)
            && v.substring(1, v.length() - 1).indexOf(v.charAt(0)) < 0;
    }

    private static List<String> lines(String text) {
        List<String> lines = new ArrayList<>();
        int start = 0;
        for (int i = 0; i < text.length(); i++) {
            if (text.charAt(i) == '\n') {
                lines.add(text.substring(start, i + 1));
                start = i + 1;
            }
        }
        if (start < text.length()) lines.add(text.substring(start));
        return lines;
    }

    private static String newline(String text) {
        return text.contains("\r\n") ? "\r\n" : "\n";
    }

    private static String flow(List<String> items) {
        return "[" + String.join(", ", items) + "]";
    }

    private static String quoted(String value) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }

    private static String unquoted(String value) {
        String v = value.strip();
        if (v.length() >= 2 && (v.startsWith("\"") && v.endsWith("\"") || v.startsWith("'") && v.endsWith("'"))) {
            return v.substring(1, v.length() - 1);
        }
        return v;
    }
}
