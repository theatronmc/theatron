package com.apeyron.theatron.module.content;

import java.util.List;

@FunctionalInterface
interface RecipeTagResolver {
    /** Returns one immutable target-valid material key expansion for this preparation. */
    List<String> resolve(String tag);

    /** Block-domain expansion for custom block support filters; lambdas retain legacy test behavior. */
    default List<String> resolveSupportBlocks(String tag) {
        return resolve(tag);
    }
}
