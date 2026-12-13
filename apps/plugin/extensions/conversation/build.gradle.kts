plugins {
    kotlin("jvm")
    id("com.apeyron.theatron.extension")
}

theatron {
    namespace = "theatron"
    extension {
        name = "Conversations"
        description = "Opens a dialogue with an NPC and continues when the conversation completes."
        blueprint = "com.apeyron.theatron.extensions.conversation.ConversationBlueprint"
        artifactName = "theatron-conversation"
    }
}
