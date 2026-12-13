package com.apeyron.theatron.module.quest;

import com.apeyron.theatron.api.story.StoryValues;
import com.apeyron.theatron.api.story.StoryState;

import java.math.BigDecimal;
import java.util.Set;

record StoryVariableDefinition(
    String key,
    StoryValues.ValueType type,
    StoryValues.Scope scope,
    StoryValues.Value initialValue,
    Long integerMin,
    Long integerMax,
    BigDecimal decimalMin,
    BigDecimal decimalMax,
    Integer decimalScale,
    Set<String> enumValues,
    EvolutionPolicy evolutionPolicy,
    String renameFromKey
) {
    enum EvolutionPolicy { NONE, RESET, RENAME, MIGRATE, RETAIN }
    StoryVariableDefinition(String key, boolean initialValue) {
        this(key, StoryValues.ValueType.BOOLEAN, StoryValues.Scope.PLAYER,
            new StoryValues.BooleanValue(initialValue), null, null, null, null, null, Set.of(), EvolutionPolicy.NONE, null);
    }

    StoryValues.Value normalizeAndValidate(StoryValues.Value value) {
        if (value == null || value.type() != type) {
            throw new IllegalArgumentException("Variable " + key + " expects " + type.name().toLowerCase());
        }
        return switch (value) {
            case StoryValues.BooleanValue booleanValue -> booleanValue;
            case StoryValues.IntegerValue integerValue -> {
                long raw = integerValue.value();
                if (integerMin != null && raw < integerMin || integerMax != null && raw > integerMax) {
                    throw new IllegalArgumentException("Variable " + key + " is outside its integer bounds");
                }
                yield integerValue;
            }
            case StoryValues.DecimalValue decimalValue -> {
                BigDecimal raw;
                try { raw = new BigDecimal(decimalValue.value()); }
                catch (NumberFormatException error) {
                    throw new IllegalArgumentException("Variable " + key + " has an invalid decimal", error);
                }
                if (raw.scale() > decimalScale
                    || decimalMin != null && raw.compareTo(decimalMin) < 0
                    || decimalMax != null && raw.compareTo(decimalMax) > 0) {
                    throw new IllegalArgumentException("Variable " + key + " is outside its decimal constraints");
                }
                yield new StoryValues.DecimalValue(canonical(raw));
            }
            case StoryValues.EnumValue enumValue -> {
                if (!enumValues.contains(enumValue.value())) {
                    throw new IllegalArgumentException("Variable " + key + " rejects enum value " + enumValue.value());
                }
                yield enumValue;
            }
        };
    }

    StoryValues.Value apply(StoryValues.Value current, StoryState.MutationOperation operation, StoryValues.Value operand) {
        if (operation == StoryState.MutationOperation.SET) {
            return normalizeAndValidate(operand);
        }
        if (type == StoryValues.ValueType.INTEGER && operand instanceof StoryValues.IntegerValue delta) {
            long base = ((StoryValues.IntegerValue) current).value();
            return normalizeAndValidate(new StoryValues.IntegerValue(Math.addExact(base, delta.value())));
        }
        if (type == StoryValues.ValueType.DECIMAL && operand instanceof StoryValues.DecimalValue delta) {
            BigDecimal base = new BigDecimal(((StoryValues.DecimalValue) current).value());
            BigDecimal amount = new BigDecimal(delta.value());
            return normalizeAndValidate(new StoryValues.DecimalValue(canonical(base.add(amount))));
        }
        throw new IllegalArgumentException(operation + " requires a numeric Variable and matching operand");
    }

    static String canonical(BigDecimal value) {
        BigDecimal normalized = value.signum() == 0 ? BigDecimal.ZERO : value.stripTrailingZeros();
        if ((long) normalized.precision() - normalized.scale() > 18 || normalized.scale() > 8)
            throw new IllegalArgumentException("Story decimal exceeds the exact shared value domain");
        return normalized.toPlainString();
    }
}
