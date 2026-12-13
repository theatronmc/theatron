package com.apeyron.theatron.module.ui;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.TextComponent;
import net.kyori.adventure.text.format.Style;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class DialogueText {
    private static final Pattern GRAPHEME = Pattern.compile("\\X");

    private DialogueText() {}

    static int graphemeCount(String value) {
        int count = 0;
        Matcher matcher = GRAPHEME.matcher(value);
        while (matcher.find()) count++;
        return count;
    }

    static String prefix(String value, int graphemes) {
        if (graphemes <= 0) return "";
        Matcher matcher = GRAPHEME.matcher(value);
        int count = 0;
        int end = 0;
        while (count < graphemes && matcher.find()) {
            count++;
            end = matcher.end();
        }
        return value.substring(0, end);
    }

    static List<String> wrap(String value, int width) {
        List<String> lines = new ArrayList<>();
        for (String paragraph : value.split("\\R", -1)) {
            if (paragraph.isBlank()) {
                lines.add("");
                continue;
            }
            StringBuilder line = new StringBuilder();
            for (String rawWord : paragraph.strip().split("\\s+")) {
                String word = rawWord;
                if (!line.isEmpty() && graphemeCount(line + " " + word) > width) {
                    lines.add(line.toString());
                    line.setLength(0);
                }
                while (graphemeCount(word) > width) {
                    String chunk = prefix(word, width);
                    lines.add(chunk);
                    word = word.substring(chunk.length());
                }
                if (!line.isEmpty()) line.append(' ');
                line.append(word);
            }
            if (!line.isEmpty()) lines.add(line.toString());
        }
        return List.copyOf(lines);
    }

    static int graphemeCount(Component value) {
        return units(value).stream().mapToInt(unit -> unit.lineBreak ? 0 : 1).sum();
    }

    static Component prefix(Component value, int graphemes) {
        if (graphemes <= 0) return Component.empty();
        Component out = Component.empty();
        int visible = 0;
        for (Unit unit : units(value)) {
            if (!unit.lineBreak && visible >= graphemes) break;
            out = out.append(unit.component());
            if (!unit.lineBreak) visible++;
        }
        return out;
    }

    static List<Component> wrap(Component value, int width) {
        List<Component> lines = new ArrayList<>();
        List<Unit> line = new ArrayList<>();
        List<Unit> word = new ArrayList<>();
        Unit separator = null;
        boolean endedWithBreak = false;
        for (Unit unit : units(value)) {
            if (unit.lineBreak) {
                appendWord(lines, line, word, separator, width);
                if (!line.isEmpty()) lines.add(component(line));
                else lines.add(Component.empty());
                line.clear();
                word.clear();
                separator = null;
                endedWithBreak = true;
            } else if (unit.value.isBlank()) {
                endedWithBreak = false;
                if (!word.isEmpty()) {
                    appendWord(lines, line, word, separator, width);
                    word.clear();
                }
                separator = unit;
            } else {
                endedWithBreak = false;
                word.add(unit);
            }
        }
        appendWord(lines, line, word, separator, width);
        if (!line.isEmpty()) lines.add(component(line));
        else if (endedWithBreak) lines.add(Component.empty());
        return List.copyOf(lines);
    }

    private static void appendWord(
        List<Component> lines,
        List<Unit> line,
        List<Unit> word,
        Unit separator,
        int width
    ) {
        if (word.isEmpty()) return;
        if (!line.isEmpty() && line.size() + 1 + word.size() > width) {
            lines.add(component(line));
            line.clear();
        }
        while (word.size() > width) {
            if (!line.isEmpty()) {
                lines.add(component(line));
                line.clear();
            }
            lines.add(component(word.subList(0, width)));
            word.subList(0, width).clear();
        }
        if (!line.isEmpty()) {
            Style style = separator == null ? Style.empty() : separator.style;
            line.add(new Unit(" ", style, false));
        }
        line.addAll(word);
    }

    private static Component component(List<Unit> units) {
        Component out = Component.empty();
        for (Unit unit : units) out = out.append(unit.component());
        return out;
    }

    private static List<Unit> units(Component value) {
        List<Unit> out = new ArrayList<>();
        flatten(value, Style.empty(), out);
        return out;
    }

    private static void flatten(Component component, Style inherited, List<Unit> out) {
        Style effective = component.style().merge(inherited, Style.Merge.Strategy.IF_ABSENT_ON_TARGET);
        if (component instanceof TextComponent text) {
            Matcher matcher = GRAPHEME.matcher(text.content());
            while (matcher.find()) {
                String value = matcher.group();
                out.add(new Unit(value, effective, value.matches("\\R")));
            }
        }
        for (Component child : component.children()) flatten(child, effective, out);
    }

    private record Unit(String value, Style style, boolean lineBreak) {
        private Component component() {
            return lineBreak ? Component.newline() : Component.text(value, style);
        }
    }
}
