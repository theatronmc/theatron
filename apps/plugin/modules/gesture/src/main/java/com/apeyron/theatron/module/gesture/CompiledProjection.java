package com.apeyron.theatron.module.gesture;

import com.apeyron.theatron.api.gesture.RenderTarget;
import java.util.Map;

final class CompiledProjection {
    final ProjectionKey key;
    final int[] ids;
    final long[] quantized = new long[CompiledGesture.BONES.size() * CompiledGesture.STRIDE];
    float yaw;
    double scale;
    /** Height of the passenger point the mounted displays ride, which moves when the target sneaks. */
    double attachment;
    Map<RenderTarget.EquipmentSlot, RenderTarget.EquipmentItem> equipment;
    boolean spawned;
    CompiledProjection(ProjectionKey key, int[] ids) { this.key = key; this.ids = ids; }
    private static long quantize(double value) { return Math.round(value * 4096); }
    void record(RenderTarget target, double[] pose) {
        yaw = target.bodyOrientation().bodyYaw();
        scale = target.metadata().scale();
        attachment = CompiledGesturePackets.passengerHeight(target);
        equipment = target.equipment();
        for (int i = 0; i < pose.length; i++) quantized[i] = quantize(pose[i]);
    }
}
