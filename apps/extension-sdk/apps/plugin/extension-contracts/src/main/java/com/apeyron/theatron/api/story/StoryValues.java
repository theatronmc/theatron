package com.apeyron.theatron.api.story;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

/** Typed read-only Story values and condition evaluation; no mutation or subscription authority. */
public interface StoryValues {
    enum ValueType { BOOLEAN, INTEGER, DECIMAL, ENUM }
    enum Scope { PLAYER, SERVER }

    sealed interface Value permits BooleanValue, IntegerValue, DecimalValue, EnumValue {
        ValueType type();
    }

    record BooleanValue(boolean value) implements Value {
        @Override public ValueType type() { return ValueType.BOOLEAN; }
    }

    record IntegerValue(long value) implements Value {
        public IntegerValue {
            if (value < -9_007_199_254_740_991L || value > 9_007_199_254_740_991L)
                throw new IllegalArgumentException("Story integer exceeds the exact shared value domain");
        }
        @Override public ValueType type() { return ValueType.INTEGER; }
    }

    /** Canonical, locale-independent decimal text. */
    record DecimalValue(String value) implements Value {
        private static final java.util.regex.Pattern FORMAT = java.util.regex.Pattern.compile("-?(?:0|[1-9]\\d{0,17})(?:\\.\\d{1,8})?");
        public DecimalValue {
            if (value == null || value.length() > 28 || !FORMAT.matcher(value).matches())
                throw new IllegalArgumentException("Story decimal requires at most 18 integer and 8 fractional digits, without exponents");
        }
        @Override public ValueType type() { return ValueType.DECIMAL; }
    }

    record EnumValue(String value) implements Value {
        public EnumValue { Objects.requireNonNull(value, "value"); }
        @Override public ValueType type() { return ValueType.ENUM; }
    }

    record ValueSnapshot(Value value, long revision) {
        public ValueSnapshot { Objects.requireNonNull(value, "value"); }
    }

    enum Comparison { EQ, NEQ, GT, GTE, LT, LTE }
    sealed interface Operand permits VariableOperand, ExternalOperand, LiteralOperand {}
    record VariableOperand(String variableKey) implements Operand {}
    record ExternalOperand(String externalKey) implements Operand {}
    record LiteralOperand(Value value) implements Operand {}
    sealed interface Condition permits ComparisonCondition, AndCondition, OrCondition, NotCondition {}
    record ComparisonCondition(Comparison comparison, Operand left, Operand right) implements Condition {}
    record AndCondition(List<Condition> conditions) implements Condition {}
    record OrCondition(List<Condition> conditions) implements Condition {}
    record NotCondition(Condition condition) implements Condition {}

    /** Memory-only effective value, including the authored default. Empty means unknown Variable. */
    Optional<ValueSnapshot> valueFor(UUID playerId, String variableKey);

    default Optional<ValueType> externalValueType(String externalKey) { return Optional.empty(); }
    default Value externalValue(UUID playerId, String externalKey) {
        throw new IllegalStateException("External Value is unavailable: " + externalKey);
    }

    /** Evaluates one publication-validated condition from the committed memory projection. */
    default boolean evaluate(UUID playerId, Condition condition) {
        return switch (condition) {
            case ComparisonCondition comparison -> compareValues(
                operandValue(playerId, comparison.left()), operandValue(playerId, comparison.right()), comparison.comparison());
            case AndCondition and -> and.conditions().stream().allMatch(item -> evaluate(playerId, item));
            case OrCondition or -> or.conditions().stream().anyMatch(item -> evaluate(playerId, item));
            case NotCondition not -> !evaluate(playerId, not.condition());
        };
    }

    private Value operandValue(UUID playerId, Operand operand) {
        return switch (operand) {
            case LiteralOperand literal -> literal.value();
            case VariableOperand variable -> valueFor(playerId, variable.variableKey()).orElseThrow(() ->
                new IllegalArgumentException("Unknown Variable: " + variable.variableKey())).value();
            case ExternalOperand external -> externalValue(playerId, external.externalKey());
        };
    }

    private static boolean compareValues(Value left, Value right, Comparison comparison) {
        if (left.type() != right.type()) throw new IllegalArgumentException("Condition operands have incompatible types");
        int order = switch (left) {
            case BooleanValue value -> Boolean.compare(value.value(), ((BooleanValue) right).value());
            case IntegerValue value -> Long.compare(value.value(), ((IntegerValue) right).value());
            case DecimalValue value -> new java.math.BigDecimal(value.value()).compareTo(
                new java.math.BigDecimal(((DecimalValue) right).value()));
            case EnumValue value -> value.value().compareTo(((EnumValue) right).value());
        };
        if ((left instanceof BooleanValue || left instanceof EnumValue)
            && comparison != Comparison.EQ && comparison != Comparison.NEQ) {
            throw new IllegalArgumentException("Ordering is not supported for " + left.type().name().toLowerCase());
        }
        return switch (comparison) {
            case EQ -> order == 0; case NEQ -> order != 0; case GT -> order > 0;
            case GTE -> order >= 0; case LT -> order < 0; case LTE -> order <= 0;
        };
    }
}
