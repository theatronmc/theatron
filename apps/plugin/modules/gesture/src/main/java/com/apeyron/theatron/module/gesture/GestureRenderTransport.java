package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.List;

interface GestureRenderTransport {
    CompiledProjection allocate(ProjectionKey key, RenderTarget target);
    /** {@code skin} dresses the ten visible bones in rig order (ADR-0112). */
    void spawn(CompiledProjection projection, RenderTarget target, List<SkinIndex.Dressed> skin, double[] pose);
    void pose(CompiledProjection projection, RenderTarget target, double[] pose);
    void destroy(CompiledProjection projection, boolean connected);
    void disconnect(java.util.UUID viewer);
}
