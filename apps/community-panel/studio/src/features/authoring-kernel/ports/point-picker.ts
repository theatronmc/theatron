"use client";

import { createPort } from "./create-port";

export interface PointPickerProps {
  serverId?: string;
  world: string;
  center: { x: number; z: number };
  value: { x: number; z: number } | null;
  /** Other occurrences in this world, drawn faintly for orientation. */
  others?: ReadonlyArray<{ x: number; z: number }>;
  /** Which way the picked point faces, as Minecraft's yaw (0 south, 90 west); null draws no direction. */
  facing?: number | null;
  label?: string;
  onPick: (point: { x: number; z: number }) => void;
}

export const { Provider: PointPickerProvider, usePort: usePointPicker } =
  createPort<PointPickerProps>("usePointPicker");
