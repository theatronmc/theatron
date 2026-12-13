package com.apeyron.theatron.module.content;

/** Side-effect-free prepared Content deployment whose mutations are main-thread owned. */
interface ContentDeployment extends AutoCloseable {
    ContentPlan plan();
    void apply() throws Exception;
    default void discard() {}
    @Override void close() throws Exception;
}
