package com.apeyron.theatron.api.gesture;

/** The closed v1 audience policies for a gesture projection. */
public enum ViewPolicy {
    /** Only the immutable participant set supplied by the caller can receive the gesture. */
    PRIVATE,
    /** The renderer resolves the current trackers of the target; callers cannot expand that set. */
    TRACKING,
    /** Only the immutable scene-participant set supplied by the caller can receive the gesture. */
    GLOBAL_SCENE
}
