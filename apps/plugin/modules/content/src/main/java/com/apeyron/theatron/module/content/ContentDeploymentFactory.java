package com.apeyron.theatron.module.content;

@FunctionalInterface
interface ContentDeploymentFactory {
    ContentDeployment prepare(ContentPlan plan) throws Exception;
}
