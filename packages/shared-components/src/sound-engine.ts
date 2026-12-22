export type SoundName = "hover" | "click" | "success" | "error" | "open" | "close" | "online" | "offline" | "complete";

const MAX_DURATION_MS = 200;

interface ClipPartial {
  freq: number;
  type: OscillatorType;
  at: number;
  level: number;
}

interface SoundSpec {
  durationMs: number;
  attackMs: number;
  gain: number;
  partials: ClipPartial[];
}

const SOUND_SPECS: Record<SoundName, SoundSpec> = {
  hover: {
    durationMs: 45,
    attackMs: 4,
    gain: 0.05,
    partials: [{ freq: 520, type: "sine", at: 0, level: 1 }],
  },

  click: {
    durationMs: 70,
    attackMs: 4,
    gain: 0.22,
    partials: [
      { freq: 320, type: "sine", at: 0, level: 1 },
      { freq: 640, type: "sine", at: 0, level: 0.25 },
    ],
  },

  success: {
    durationMs: 180,
    attackMs: 6,
    gain: 0.26,
    partials: [
      { freq: 440, type: "sine", at: 0, level: 1 },
      { freq: 660, type: "sine", at: 0.07, level: 0.9 },
    ],
  },

  error: {
    durationMs: 190,
    attackMs: 5,
    gain: 0.24,
    partials: [
      { freq: 300, type: "triangle", at: 0, level: 1 },
      { freq: 240, type: "triangle", at: 0.08, level: 0.85 },
    ],
  },

  open: {
    durationMs: 120,
    attackMs: 8,
    gain: 0.16,
    partials: [{ freq: 380, type: "sine", at: 0, level: 1 }],
  },

  close: {
    durationMs: 110,
    attackMs: 6,
    gain: 0.14,
    partials: [{ freq: 260, type: "sine", at: 0, level: 1 }],
  },

  online: {
    durationMs: 200,
    attackMs: 6,
    gain: 0.3,
    partials: [
      { freq: 392, type: "sine", at: 0, level: 1 },
      { freq: 523, type: "sine", at: 0.06, level: 0.95 },
      { freq: 659, type: "sine", at: 0.12, level: 0.8 },
    ],
  },

  offline: {
    durationMs: 170,
    attackMs: 8,
    gain: 0.18,
    partials: [
      { freq: 330, type: "sine", at: 0, level: 1 },
      { freq: 247, type: "sine", at: 0.07, level: 0.8 },
    ],
  },

  complete: {
    durationMs: 160,
    attackMs: 6,
    gain: 0.22,
    partials: [
      { freq: 466, type: "sine", at: 0, level: 1 },
      { freq: 622, type: "sine", at: 0.06, level: 0.85 },
    ],
  },
};

function assertWithinBudget() {
  for (const [name, spec] of Object.entries(SOUND_SPECS)) {
    if (spec.durationMs > MAX_DURATION_MS) {
      throw new Error(
        `sound: clip "${name}" is ${spec.durationMs}ms, over the ${MAX_DURATION_MS}ms budget ` +
          `Shorten it rather than raising the cap.`,
      );
    }
    if (spec.attackMs <= 0) {
      throw new Error(`sound: clip "${name}" has a zero attack, which is audible as a click artefact.`);
    }
  }
}
assertWithinBudget();

const MASTER_GAIN = 0.5;

const SAMPLE_RATE = 44100;

async function renderClip(spec: SoundSpec): Promise<AudioBuffer> {
  const length = Math.ceil((spec.durationMs / 1000) * SAMPLE_RATE);
  const ctx = new OfflineAudioContext(1, length, SAMPLE_RATE);

  const master = ctx.createGain();
  master.gain.value = spec.gain;
  master.connect(ctx.destination);

  const totalLevel = spec.partials.reduce((sum, p) => sum + p.level, 0);

  for (const partial of spec.partials) {
    const osc = ctx.createOscillator();
    osc.type = partial.type;
    osc.frequency.value = partial.freq;

    const env = ctx.createGain();
    const peak = partial.level / totalLevel;
    const start = partial.at;
    const end = spec.durationMs / 1000;
    const attack = spec.attackMs / 1000;

    // exponentialRampToValueAtTime throws on a zero target, hence the 0.0001 floor.
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(peak, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(end);
  }

  return ctx.startRendering();
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<SoundName, AudioBuffer>();
  private rendering: Promise<void> | null = null;

  get ready(): boolean {
    return this.ctx !== null && this.buffers.size === Object.keys(SOUND_SPECS).length;
  }

  /** MUST be called from a user gesture. Returns false when WebAudio is unavailable. */
  async unlock(): Promise<boolean> {
    if (this.rendering) {
      await this.rendering;
      return this.ready;
    }

    if (typeof window === "undefined") return false;
    if (typeof window.AudioContext === "undefined") return false;
    if (typeof window.OfflineAudioContext === "undefined") return false;

    this.rendering = (async () => {
      this.ctx = new AudioContext();
      // Safari hands back a suspended context even inside a gesture.
      if (this.ctx.state === "suspended") await this.ctx.resume();

      const names = Object.keys(SOUND_SPECS) as SoundName[];
      const rendered = await Promise.all(names.map((name) => renderClip(SOUND_SPECS[name])));
      names.forEach((name, i) => {
        const buffer = rendered[i];
        if (buffer) this.buffers.set(name, buffer);
      });
    })();

    try {
      await this.rendering;
      return true;
    } catch {
      this.ctx = null;
      this.buffers.clear();
      this.rendering = null;
      return false;
    }
  }

  play(name: SoundName) {
    const ctx = this.ctx;
    const buffer = this.buffers.get(name);
    if (!ctx || !buffer) return;

    // Self-heal: a context can fall back to "suspended" after the tab is backgrounded or the
    // OS reclaims audio. Nudge it back (best-effort, async) and skip THIS clip — the next one
    // lands on a running context. Without this a restored session goes silent until a re-toggle.
    if (ctx.state === "suspended") void ctx.resume();
    if (ctx.state !== "running") return;

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const gain = ctx.createGain();
    gain.gain.value = MASTER_GAIN;

    source.connect(gain);
    gain.connect(ctx.destination);
    source.start();
  }

  async dispose() {
    const ctx = this.ctx;
    this.ctx = null;
    this.buffers.clear();
    this.rendering = null;
    if (ctx && ctx.state !== "closed") await ctx.close();
  }
}

export const SOUND_NAMES = Object.keys(SOUND_SPECS) as SoundName[];
export { SOUND_SPECS, MAX_DURATION_MS };
