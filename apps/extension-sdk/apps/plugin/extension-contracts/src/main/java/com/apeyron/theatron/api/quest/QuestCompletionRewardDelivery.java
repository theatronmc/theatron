package com.apeyron.theatron.api.quest;

import com.apeyron.theatron.api.Capability;

import java.util.concurrent.CompletionStage;

/**
 * Narrow callback used by Flow after a completion branch actually reaches a typed Quest reward.
 * Quest remains the owner of authorization, receipts and delivery recovery; Flow only selects the
 * node by evaluating the published graph.
 */
public interface QuestCompletionRewardDelivery {
    Capability<QuestCompletionRewardDelivery> CAPABILITY =
        new Capability<>("quest:completion-rewards", QuestCompletionRewardDelivery.class);

    CompletionStage<DispatchResult> request(
        QuestCompletionDispatcher.CommittedCompletion completion,
        String actionKey
    );

    enum DispatchResult { ACCEPTED, DUPLICATE, REJECTED }
}
