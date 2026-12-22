import { createHash } from "node:crypto";
import type { GestureBundleDiagnostic, GestureBundlePreflightResult } from "./preflight.ts";
import { compileRigV1Bundle, type RigV1, type RigV1Artifact, type RigV1CompilationResult } from "./rig-v1.ts";

const COMPILER_VERSION = "gesture-compiler-v1";
const MAX_CLIPS = 16;
const MAX_DURATION_MS = 60_000;
const MAX_KEYFRAMES = 2048;
const MAX_MARKERS = 64;
const MAX_SEGMENT_MS = 500;
const RESOURCE_ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;
const BONE_IDS = [
  "root",
  "torso",
  "head",
  "left_upper_arm",
  "left_lower_arm",
  "right_upper_arm",
  "right_lower_arm",
  "left_upper_leg",
  "left_lower_leg",
  "right_upper_leg",
  "right_lower_leg",
] as const;
const BONE_UUIDS = BONE_IDS.map((id) => `bone-${id.replaceAll("_", "-")}`);
type Vec = number[];

export interface ClipV1Clip {
  id: string;
  durationMs: number;
  maskWords: number[];
  loopStartMs: number;
  loopEndMs: number;
  blendInMs: number;
  blendOutMs: number;
  segmentBoneIndices: number[];
  segmentChannelCodes: number[];
  segmentStartMs: number[];
  segmentEndMs: number[];
  segmentValueOffsets: number[];
  segmentFromValues: number[];
  segmentToValues: number[];
  markerTimesMs: number[];
  markerTypeCodes: number[];
  markerResources: string[];
  markerParameterOffsets: number[];
  markerParameters: number[];
}

export interface ClipV1 {
  schemaVersion: 1;
  compilerVersion: typeof COMPILER_VERSION;
  sourceSha256: string;
  clips: ClipV1Clip[];
}

export interface GestureCompilationResult {
  ok: boolean;
  rig: RigV1 | null;
  rigArtifact: RigV1Artifact | null;
  clip: ClipV1 | null;
  clipArtifact: RigV1Artifact | null;
  diagnostics: GestureBundleDiagnostic[];
  preflight: GestureBundlePreflightResult;
}

interface Key {
  timeMs: number;
  value: Vec;
  sourceIndex: number;
}
interface Segment {
  bone: number;
  channel: number;
  start: number;
  end: number;
  from: Vec;
  to: Vec;
}

export function compileGestureBundle(archive: Uint8Array): GestureCompilationResult {
  const rigResult = compileRigV1Bundle(archive);
  if (
    !rigResult.ok ||
    rigResult.rig === null ||
    rigResult.artifact === null ||
    rigResult.preflight.acceptedSource === null
  )
    return fromRigFailure(rigResult);
  const compiled = compileClips(rigResult.preflight.acceptedSource.model, rigResult.preflight.acceptedSource.modelPath);
  const diagnostics = [...rigResult.diagnostics, ...compiled.diagnostics].sort(compareDiagnostics);
  if (diagnostics.some((item) => item.severity === "error") || compiled.clip === null)
    return {
      ok: false,
      rig: rigResult.rig,
      rigArtifact: rigResult.artifact,
      clip: null,
      clipArtifact: null,
      diagnostics,
      preflight: rigResult.preflight,
    };
  return {
    ok: true,
    rig: rigResult.rig,
    rigArtifact: rigResult.artifact,
    clip: compiled.clip,
    clipArtifact: encodeClipV1(compiled.clip),
    diagnostics,
    preflight: rigResult.preflight,
  };
}

function compileClips(
  model: Readonly<Record<string, unknown>>,
  path: string,
): { clip: ClipV1 | null; diagnostics: GestureBundleDiagnostic[] } {
  const diagnostics: GestureBundleDiagnostic[] = [];
  const animations = Array.isArray(model.animations) ? model.animations : [];
  if (animations.length > MAX_CLIPS)
    diagnostics.push(
      diag(
        "clip_limit",
        `At most ${MAX_CLIPS} clips are allowed`,
        `${path}#/animations`,
        undefined,
        undefined,
        undefined,
        "clip-v1.clip-count",
      ),
    );
  const clips: ClipV1Clip[] = [];
  for (let clipIndex = 0; clipIndex < animations.length && clipIndex < MAX_CLIPS; clipIndex += 1) {
    const source = animations[clipIndex];
    if (!record(source) || !record(source.theatron)) {
      diagnostics.push(
        diag(
          "clip_metadata_missing",
          "Animation requires closed Theatron metadata",
          `${path}#/animations/${clipIndex}`,
          undefined,
          undefined,
          undefined,
          "clip-v1.metadata",
        ),
      );
      continue;
    }
    const metadata = source.theatron;
    const id = typeof metadata.clipId === "string" ? metadata.clipId : `#${clipIndex}`;
    const durationMs = milliseconds(source.length);
    if (!RESOURCE_ID.test(id))
      diagnostics.push(
        diag(
          "clip_id_invalid",
          "Clip id must be a namespaced resource id",
          `${path}#/animations/${clipIndex}`,
          id,
          undefined,
          undefined,
          "clip-v1.clip-id",
        ),
      );
    if (durationMs === null || durationMs <= 0 || durationMs > MAX_DURATION_MS)
      diagnostics.push(
        diag(
          "duration_limit",
          "Clip duration must be finite and between 1ms and 60s",
          `${path}#/animations/${clipIndex}`,
          id,
          undefined,
          undefined,
          "clip-v1.duration",
        ),
      );
    const duration = durationMs ?? 0;
    const loopStart = milliseconds(metadata.loopStart);
    const loopEnd = milliseconds(metadata.loopEnd);
    const blendIn = milliseconds(metadata.blendIn);
    const blendOut = milliseconds(metadata.blendOut);
    if (loopStart === null || loopEnd === null || loopStart < 0 || loopEnd <= loopStart || loopEnd > duration)
      diagnostics.push(
        diag(
          "loop_range_invalid",
          "Loop points must form a bounded range inside the clip",
          `${path}#/animations/${clipIndex}`,
          id,
          undefined,
          undefined,
          "clip-v1.loop",
        ),
      );
    if (blendIn === null || blendOut === null || blendIn < 0 || blendOut < 0 || blendIn > 5000 || blendOut > 5000)
      diagnostics.push(
        diag(
          "blend_limit",
          "Blend hints must be between 0 and 5 seconds",
          `${path}#/animations/${clipIndex}`,
          id,
          undefined,
          undefined,
          "clip-v1.blend",
        ),
      );
    const maskWords = compileMask(metadata.mask, id, path, diagnostics);
    const segments = compileSegments(source.animators, id, duration, path, diagnostics);
    const markers = compileMarkers(metadata.markers, id, duration, path, diagnostics);
    const allowed = new Set(["clipId", "mask", "loopStart", "loopEnd", "blendIn", "blendOut", "markers"]);
    for (const key of Object.keys(metadata))
      if (!allowed.has(key))
        diagnostics.push(
          diag(
            "clip_field_unsupported",
            `Unknown required clip field ${key}`,
            `${path}#/animations/${clipIndex}/theatron/${key}`,
            id,
            undefined,
            undefined,
            "clip-v1.owned-fields",
          ),
        );
    clips.push({
      id,
      durationMs: duration,
      maskWords,
      loopStartMs: loopStart ?? 0,
      loopEndMs: loopEnd ?? 0,
      blendInMs: blendIn ?? 0,
      blendOutMs: blendOut ?? 0,
      segmentBoneIndices: segments.map((item) => item.bone),
      segmentChannelCodes: segments.map((item) => item.channel),
      segmentStartMs: segments.map((item) => item.start),
      segmentEndMs: segments.map((item) => item.end),
      segmentValueOffsets: offsets(segments.map((item) => item.from.length)),
      segmentFromValues: segments.flatMap((item) => item.from),
      segmentToValues: segments.flatMap((item) => item.to),
      ...markers,
    });
  }
  return { clip: assembleClipV1(clips), diagnostics };
}

export const CLIP_V1_MAX_CLIPS = MAX_CLIPS;

export function assembleClipV1(clips: readonly ClipV1Clip[]): ClipV1 {
  const ordered = [...clips].sort((a, b) => compare(a.id, b.id));
  return {
    schemaVersion: 1,
    compilerVersion: COMPILER_VERSION,
    sourceSha256: createHash("sha256")
      .update(JSON.stringify(canonical(ordered)))
      .digest("hex"),
    clips: ordered,
  };
}

function compileMask(value: unknown, clip: string, path: string, diagnostics: GestureBundleDiagnostic[]): number[] {
  const names = Array.isArray(value) ? value : [];
  let word = 0;
  for (const name of names) {
    const index = BONE_IDS.indexOf(name as never);
    if (index < 0)
      diagnostics.push(
        diag(
          "mask_bone_unknown",
          `Unknown mask bone ${String(name)}`,
          `${path}#/animations`,
          clip,
          String(name),
          undefined,
          "clip-v1.mask",
        ),
      );
    else word |= 1 << index;
  }
  return [word >>> 0];
}

interface SegmentContext {
  clip: string;
  duration: number;
  path: string;
  diagnostics: GestureBundleDiagnostic[];
}

function normalizeKeyValue(channel: number, raw: Vec): Vec {
  if (channel === 1) return eulerQuaternion(raw);
  return channel === 0 ? raw.map((item) => item / 16) : raw;
}

function markerTypeCode(marker: unknown): number {
  if (!record(marker)) return -1;
  if (marker.type === "sound") return 0;
  return marker.type === "particle" ? 1 : -1;
}

function channelCode(channel: unknown): number {
  if (channel === "position") return 0;
  if (channel === "rotation") return 1;
  return channel === "scale" ? 2 : -1;
}

function translationAndScaleDiagnostics(
  context: SegmentContext,
  channel: number,
  raw: Vec,
  bone: number,
  index: number,
): void {
  const { clip, path, diagnostics } = context;
  if (channel === 0 && raw.some((component) => Math.abs(component) > 64))
    diagnostics.push(
      diag(
        "translation_limit",
        "Translation is limited to 64 Blockbench units",
        `${path}#/animations`,
        clip,
        BONE_IDS[bone],
        index,
        "clip-v1.translation",
      ),
    );
  if (channel === 2 && raw.some((component) => component < 0.01 || component > 8))
    diagnostics.push(
      diag(
        "scale_limit",
        "Scale components must be between 0.01 and 8",
        `${path}#/animations`,
        clip,
        BONE_IDS[bone],
        index,
        "clip-v1.scale",
      ),
    );
}

function collectChannelKey(
  context: SegmentContext,
  byChannel: Map<number, Key[]>,
  bone: number,
  key: unknown,
  index: number,
): void {
  const { clip, duration, path, diagnostics } = context;
  if (!record(key)) return;
  const channel = channelCode(key.channel);
  if (channel < 0) {
    diagnostics.push(
      diag(
        "channel_unsupported",
        `Unsupported channel ${String(key.channel)}`,
        `${path}#/animations`,
        clip,
        BONE_IDS[bone],
        index,
        "clip-v1.channels",
      ),
    );
    return;
  }
  if (key.interpolation !== "linear")
    diagnostics.push(
      diag(
        "interpolation_unsupported",
        "Only linear interpolation is accepted",
        `${path}#/animations`,
        clip,
        BONE_IDS[bone],
        index,
        "clip-v1.interpolation",
      ),
    );
  const time = milliseconds(key.time);
  const point = Array.isArray(key.data_points) ? key.data_points[0] : null;
  const raw = record(point) ? vector(point) : null;
  if (time === null || time < 0 || time > duration || raw === null) {
    diagnostics.push(
      diag(
        "keyframe_invalid",
        "Keyframe time and values must be finite and bounded",
        `${path}#/animations`,
        clip,
        BONE_IDS[bone],
        index,
        "clip-v1.keyframe",
      ),
    );
    return;
  }
  translationAndScaleDiagnostics(context, channel, raw, bone, index);
  const normalized = normalizeKeyValue(channel, raw);
  const channelKeys = byChannel.get(channel) ?? [];
  const previousKey = channelKeys.at(-1);
  if (channel === 1 && previousKey !== undefined && dot(previousKey.value, normalized) < 0)
    normalized.forEach((item, component) => {
      normalized[component] = -item;
    });
  channelKeys.push({ timeMs: time, value: normalized, sourceIndex: index });
  byChannel.set(channel, channelKeys);
}

function boneSegments(context: SegmentContext, bone: number, keys: unknown[]): Segment[] {
  const { clip, path, diagnostics } = context;
  const byChannel = new Map<number, Key[]>();
  for (let index = 0; index < keys.length; index += 1) collectChannelKey(context, byChannel, bone, keys[index], index);
  const segments: Segment[] = [];
  for (const [channel, channelKeys] of byChannel) {
    channelKeys.sort((a, b) => a.timeMs - b.timeMs || a.sourceIndex - b.sourceIndex);
    for (let index = 1; index < channelKeys.length; index += 1) {
      const current = channelKeys[index];
      const previous = channelKeys[index - 1];
      if (current && previous && current.timeMs <= previous.timeMs)
        diagnostics.push(
          diag(
            "keyframe_order_invalid",
            "Channel times must be unique and increasing",
            `${path}#/animations`,
            clip,
            BONE_IDS[bone],
            current.sourceIndex,
            "clip-v1.keyframe-order",
          ),
        );
    }
    segments.push(...segmentKeys(channelKeys, bone, channel));
  }
  return segments;
}

function compileSegments(
  value: unknown,
  clip: string,
  duration: number,
  path: string,
  diagnostics: GestureBundleDiagnostic[],
): Segment[] {
  if (!record(value)) {
    diagnostics.push(
      diag(
        "animators_invalid",
        "Animators must be an object",
        `${path}#/animations`,
        clip,
        undefined,
        undefined,
        "clip-v1.animators",
      ),
    );
    return [];
  }
  const context: SegmentContext = { clip, duration, path, diagnostics };
  const segments: Segment[] = [];
  let totalKeys = 0;
  for (const [uuid, animator] of Object.entries(value)) {
    const bone = BONE_UUIDS.indexOf(uuid);
    if (bone < 0 || !record(animator)) {
      diagnostics.push(
        diag(
          "animator_bone_unknown",
          `Animator ${uuid} does not target a canonical bone`,
          `${path}#/animations`,
          clip,
          uuid,
          undefined,
          "clip-v1.animators",
        ),
      );
      continue;
    }
    const keys = Array.isArray(animator.keyframes) ? animator.keyframes : [];
    totalKeys += keys.length;
    segments.push(...boneSegments(context, bone, keys));
  }
  if (totalKeys > MAX_KEYFRAMES)
    diagnostics.push(
      diag(
        "keyframe_limit",
        `At most ${MAX_KEYFRAMES} keyframes are allowed`,
        `${path}#/animations`,
        clip,
        undefined,
        undefined,
        "clip-v1.keyframe-count",
      ),
    );
  return segments.sort((a, b) => a.bone - b.bone || a.channel - b.channel || a.start - b.start);
}

function segmentKeys(keys: Key[], bone: number, channel: number): Segment[] {
  const result: Segment[] = [];
  for (let index = 0; index + 1 < keys.length;) {
    let end = index + 1;
    while (
      end + 1 < keys.length &&
      keyGap(keys, index, end + 1) <= MAX_SEGMENT_MS &&
      withinError(keys, index, end + 1, channel)
    )
      end += 1;
    const from = keys[index];
    const to = keys[end];
    if (!from || !to) break;
    const parts = Math.max(1, Math.ceil((to.timeMs - from.timeMs) / MAX_SEGMENT_MS));
    for (let part = 0; part < parts; part += 1) {
      const a = part / parts;
      const b = (part + 1) / parts;
      result.push({
        bone,
        channel,
        start: Math.round(from.timeMs + (to.timeMs - from.timeMs) * a),
        end: Math.round(from.timeMs + (to.timeMs - from.timeMs) * b),
        from: interpolate(from.value, to.value, a, channel),
        to: interpolate(from.value, to.value, b, channel),
      });
    }
    index = end;
  }
  return result;
}

function keyGap(keys: Key[], start: number, end: number): number {
  const first = keys[start];
  const last = keys[end];
  return first && last ? last.timeMs - first.timeMs : Number.POSITIVE_INFINITY;
}

function withinError(keys: Key[], start: number, end: number, channel: number): boolean {
  const first = keys[start];
  const last = keys[end];
  if (!first || !last) return false;
  for (let index = start + 1; index < end; index += 1) {
    const key = keys[index];
    if (!key) return false;
    const ratio = (key.timeMs - first.timeMs) / (last.timeMs - first.timeMs);
    const expected = interpolate(first.value, last.value, ratio, channel);
    const error =
      channel === 1
        ? (2 * Math.acos(Math.min(1, Math.abs(dot(expected, key.value)))) * 180) / Math.PI
        : Math.max(...expected.map((value, component) => Math.abs(value - componentAt(key.value, component))));
    if (error > (channel === 1 ? 0.25 : 1 / 1024)) return false;
  }
  return true;
}

function compileMarkers(
  value: unknown,
  clip: string,
  duration: number,
  path: string,
  diagnostics: GestureBundleDiagnostic[],
): Pick<
  ClipV1Clip,
  "markerTimesMs" | "markerTypeCodes" | "markerResources" | "markerParameterOffsets" | "markerParameters"
> {
  const source = Array.isArray(value) ? value : [];
  if (source.length > MAX_MARKERS)
    diagnostics.push(
      diag(
        "marker_limit",
        `At most ${MAX_MARKERS} markers are allowed`,
        `${path}#/animations`,
        clip,
        undefined,
        undefined,
        "clip-v1.marker-count",
      ),
    );
  const markers: Array<{
    time: number;
    type: number;
    resource: string;
    parameters: number[];
    source: number;
  }> = [];
  for (let index = 0; index < source.length && index < MAX_MARKERS; index += 1) {
    const marker = source[index];
    const type = markerTypeCode(marker);
    if (!record(marker) || type < 0) {
      diagnostics.push(
        diag(
          "marker_type_unsupported",
          "Only closed sound and particle markers are allowed",
          `${path}#/animations`,
          clip,
          undefined,
          undefined,
          "clip-v1.marker-types",
          index,
        ),
      );
      continue;
    }
    const time = milliseconds(marker.time);
    const resource = typeof marker.resource === "string" ? marker.resource : "";
    if (time === null || time < 0 || time > duration || !RESOURCE_ID.test(resource)) {
      diagnostics.push(
        diag(
          "marker_invalid",
          "Marker time and resource id must be bounded",
          `${path}#/animations`,
          clip,
          undefined,
          undefined,
          "clip-v1.markers",
          index,
        ),
      );
      continue;
    }
    const parameters =
      type === 0
        ? [number(marker.volume), number(marker.pitch)]
        : [number(marker.count), number(marker.spread), number(marker.speed)];
    const [first = Number.NaN, second = Number.NaN, third = Number.NaN] = parameters;
    const valid =
      type === 0
        ? inRange(first, 0, 4) && inRange(second, 0.5, 2)
        : Number.isInteger(first) && inRange(first, 0, 1000) && inRange(second, 0, 16) && inRange(third, 0, 4);
    if (!valid)
      diagnostics.push(
        diag(
          "marker_parameter_limit",
          "Marker parameters are invalid or out of range",
          `${path}#/animations`,
          clip,
          undefined,
          undefined,
          "clip-v1.marker-parameters",
          index,
        ),
      );
    const allowed = new Set(
      type === 0
        ? ["type", "time", "resource", "volume", "pitch"]
        : ["type", "time", "resource", "count", "spread", "speed"],
    );
    if (Object.keys(marker).some((key) => !allowed.has(key)))
      diagnostics.push(
        diag(
          "marker_field_unsupported",
          "Marker contains executable or unknown fields",
          `${path}#/animations`,
          clip,
          undefined,
          undefined,
          "clip-v1.marker-fields",
          index,
        ),
      );
    markers.push({ time, type, resource, parameters, source: index });
  }
  markers.sort((a, b) => a.time - b.time || a.type - b.type || compare(a.resource, b.resource) || a.source - b.source);
  return {
    markerTimesMs: markers.map((item) => item.time),
    markerTypeCodes: markers.map((item) => item.type),
    markerResources: markers.map((item) => item.resource),
    markerParameterOffsets: offsets(markers.map((item) => item.parameters.length)),
    markerParameters: markers.flatMap((item) => item.parameters),
  };
}

export function evaluateClipV1(
  clip: ClipV1Clip,
  timeMs: number,
  boneIndex: number,
  channelCode: number,
  output: number[] = [],
): number[] | null {
  for (let index = 0; index < clip.segmentBoneIndices.length; index += 1) {
    const startMs = componentAt(clip.segmentStartMs, index);
    const endMs = componentAt(clip.segmentEndMs, index);
    if (
      clip.segmentBoneIndices[index] !== boneIndex ||
      clip.segmentChannelCodes[index] !== channelCode ||
      !(timeMs >= startMs && timeMs <= endMs)
    )
      continue;
    const start = componentAt(clip.segmentValueOffsets, index);
    const end = componentAt(clip.segmentValueOffsets, index + 1);
    if (Number.isNaN(start + end)) continue;
    const ratio = endMs === startMs ? 0 : (timeMs - startMs) / (endMs - startMs);
    output.length = end - start;
    let lengthSquared = 0;
    for (let component = start; component < end; component += 1) {
      const from = componentAt(clip.segmentFromValues, component);
      const value = from + (componentAt(clip.segmentToValues, component) - from) * ratio;
      output[component - start] = value;
      lengthSquared += value * value;
    }
    if (channelCode === 1) {
      const inverseLength = 1 / Math.sqrt(lengthSquared);
      for (let component = 0; component < output.length; component += 1)
        output[component] = componentAt(output, component) * inverseLength;
    }
    return output;
  }
  return null;
}

export function encodeClipV1(clip: ClipV1): RigV1Artifact {
  const bytes = new TextEncoder().encode(`${JSON.stringify(canonical(clip))}\n`);
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}
export function decodeClipV1(bytes: Uint8Array): ClipV1 {
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (
    !record(value) ||
    value.schemaVersion !== 1 ||
    value.compilerVersion !== COMPILER_VERSION ||
    typeof value.sourceSha256 !== "string" ||
    !Array.isArray(value.clips)
  )
    throw new Error("Invalid ClipV1 artifact");
  return value as unknown as ClipV1;
}

function milliseconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 1000) : null;
}
function vector(value: Record<string, unknown>): Vec | null {
  const result = [value.x, value.y, value.z];
  return result.every((item) => typeof item === "number" && Number.isFinite(item)) ? (result as number[]) : null;
}
function componentAt(values: readonly number[], index: number): number {
  return values[index] ?? Number.NaN;
}
function eulerQuaternion(v: Vec): Vec {
  const [x = Number.NaN, y = Number.NaN, z = Number.NaN] = v.map((item) => (item * Math.PI) / 360);
  const q = [
    Math.sin(x) * Math.cos(y) * Math.cos(z) - Math.cos(x) * Math.sin(y) * Math.sin(z),
    Math.cos(x) * Math.sin(y) * Math.cos(z) + Math.sin(x) * Math.cos(y) * Math.sin(z),
    Math.cos(x) * Math.cos(y) * Math.sin(z) - Math.sin(x) * Math.sin(y) * Math.cos(z),
    Math.cos(x) * Math.cos(y) * Math.cos(z) + Math.sin(x) * Math.sin(y) * Math.sin(z),
  ];
  const length = Math.hypot(...q);
  return q.map((item) => item / length);
}
function interpolate(a: Vec, b: Vec, t: number, channel: number): Vec {
  const mixed = a.map((value, index) => value + (componentAt(b, index) - value) * t);
  if (channel !== 1) return mixed;
  const length = Math.hypot(...mixed);
  return mixed.map((value) => value / length);
}
function dot(a: Vec, b: Vec): number {
  return a.reduce((sum, value, index) => sum + value * componentAt(b, index), 0);
}
function offsets(lengths: number[]): number[] {
  const result = [0];
  let end = 0;
  for (const length of lengths) {
    end += length;
    result.push(end);
  }
  return result;
}
function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : NaN;
}
function inRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (record(value))
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => compare(a, b))
        .map(([key, child]) => [key, canonical(child)]),
    );
  return value;
}
function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
function compareDiagnostics(a: GestureBundleDiagnostic, b: GestureBundleDiagnostic): number {
  return (
    compare(a.path ?? "", b.path ?? "") ||
    compare(a.clip ?? "", b.clip ?? "") ||
    compare(a.bone ?? "", b.bone ?? "") ||
    (a.keyframe ?? -1) - (b.keyframe ?? -1) ||
    (a.marker ?? -1) - (b.marker ?? -1) ||
    compare(a.code, b.code)
  );
}
function diag(
  code: string,
  message: string,
  path?: string,
  clip?: string,
  bone?: string,
  keyframe?: number,
  rule?: string,
  marker?: number,
): GestureBundleDiagnostic {
  return {
    severity: "error",
    code,
    ...(path ? { path } : {}),
    ...(clip ? { clip } : {}),
    ...(bone ? { bone } : {}),
    ...(keyframe === undefined ? {} : { keyframe }),
    ...(marker === undefined ? {} : { marker }),
    ...(rule ? { rule } : {}),
    message,
  };
}
function fromRigFailure(result: RigV1CompilationResult): GestureCompilationResult {
  return {
    ok: false,
    rig: result.rig,
    rigArtifact: result.artifact,
    clip: null,
    clipArtifact: null,
    diagnostics: result.diagnostics,
    preflight: result.preflight,
  };
}
