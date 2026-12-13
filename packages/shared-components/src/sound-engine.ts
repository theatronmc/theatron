/**
 * THE SOUND PALETTE — nine clips, synthesised in WebAudio rather than shipped as files.
 *
 * ## Why there is no `public/sfx/` directory
 *
 * ADR-0026. The rules the sound system owes are: every clip under 200ms, low-frequency,
 * soft-attack, no request at interaction time, off by default, and never the only signal for
 * anything. As committed audio files those are properties somebody has to verify by
 * listening, and they drift the first time a clip is swapped. As code they are the
 * *arguments* — `SOUND_SPECS` below names a frequency, an attack, a decay and a duration per
 * clip, and `MAX_DURATION_MS` is asserted against it in the same file. A clip cannot fall out
 * of spec without the spec changing on the adjacent line.
 *
 * It also means there is no sprite to fetch, no decode step, no failed-network branch, and no
 * licence obligation outliving whoever added the assets.
 *
 * If a designer ever supplies real recordings, `renderClip` is the one function to replace.
 * Callers name a clip and are unaffected.
 *
 * ## Why the clips sound the way they do
 *
 * These are interface sounds, not game sounds. Every one is a sine or triangle in the
 * 180–700Hz range with a 4–12ms attack: soft enough that it reads as a texture under the
 * click rather than an event competing with it. Nothing here has a sharp transient, because a
 * sharp transient is what makes an interface sound like a notification — and a notification
 * you did not ask for is the thing that gets a product muted permanently.
 *
 * `hover` is deliberately near-inaudible. It fires far more often than anything else, and a
 * hover sound at the volume of a click turns a mouse crossing a list into a machine gun.
 */

/**
 * The clips. `hover` and `click` are the high-frequency pair; the rest mark an outcome or a
 * state change, and `online` is the one moment in the product that gets to feel like an
 * arrival (the onboarding connect step — see the prompt's §8).
 */
export type SoundName =
  | "hover"
  | "click"
  | "success"
  | "error"
  | "open"
  | "close"
  | "online"
  | "offline"
  | "complete";

/** §6 rule 5. Enforced below rather than trusted — see `assertWithinBudget`. */
const MAX_DURATION_MS = 200;

interface Partial_ {
  /** Hz. Kept in the 180–700 band; higher reads as a chime, lower as a thud. */
  freq: number;
  /** Sine unless the clip wants a little edge to be audible over a UI at low volume. */
  type: OscillatorType;
  /** Seconds from clip start. Lets a clip be two notes without a second scheduler. */
  at: number;
  /** Relative weight within the clip; the sum is normalised by `gain` below. */
  level: number;
}

interface SoundSpec {
  /** Total clip length in ms. Must be <= MAX_DURATION_MS. */
  durationMs: number;
  /** Attack in ms. Never 0 — a zero attack is a click artefact, audible as a tick. */
  attackMs: number;
  /** Peak gain before the master volume. Relative loudness between clips lives here. */
  gain: number;
  partials: Partial_[];
}

/**
 * THE PALETTE, and the only place a clip's character is named — the same seam the colour
 * tokens have in `globals.css`.
 *
 * The intervals are not arbitrary. `success`, `online` and `complete` rise (a perfect fifth,
 * 2:3); `error` and `offline` fall. That mapping is a convention old enough to be
 * pre-attentive, and it is why these still read correctly at a volume where you would not be
 * able to name the notes.
 */
const SOUND_SPECS: Record<SoundName, SoundSpec> = {
  // Barely there. Fires on every pointer crossing, so it is the one clip tuned to be
  // noticed only in its absence.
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

  // Rising fifth. The generic "that worked".
  success: {
    durationMs: 180,
    attackMs: 6,
    gain: 0.26,
    partials: [
      { freq: 440, type: "sine", at: 0, level: 1 },
      { freq: 660, type: "sine", at: 0.07, level: 0.9 },
    ],
  },

  // Falling minor third, triangle for a touch of edge. NEVER the only report of a failure —
  // §6 rule 2, and the reason every error path in the UI also writes text.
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

  // The onboarding peak. Three rising partials — the largest clip in the palette, and still
  // under 200ms, because "confident" is about interval and gain, not length.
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

  // A wizard step landing. Quieter than `online`: it happens several times, and a peak that
  // repeats is not a peak.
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

/**
 * The §6 budget, checked rather than trusted. This runs at module load, which means a clip
 * edited past the cap fails loudly in development instead of shipping as a sound that
 * outstays its welcome by an amount nobody can quite name.
 */
function assertWithinBudget() {
  for (const [name, spec] of Object.entries(SOUND_SPECS)) {
    if (spec.durationMs > MAX_DURATION_MS) {
      throw new Error(
        `sound: clip "${name}" is ${spec.durationMs}ms, over the ${MAX_DURATION_MS}ms budget ` +
          `(prompt §6 rule 5). Shorten it rather than raising the cap.`,
      );
    }
    if (spec.attackMs <= 0) {
      throw new Error(
        `sound: clip "${name}" has a zero attack, which is audible as a click artefact.`,
      );
    }
  }
}
assertWithinBudget();

/** Master trim over the per-clip gains, so the palette can be balanced in one place. */
const MASTER_GAIN = 0.5;

const SAMPLE_RATE = 44100;

/**
 * Render one clip to an `AudioBuffer` offline.
 *
 * OFFLINE, not scheduled live, and that is the whole "sprite" idea from §6 restated: the
 * expensive part happens once, and an interaction later is a `BufferSource` start with no
 * allocation of oscillators, no envelope maths and no request. It is the same property a
 * sprite file buys, without the file.
 */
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

    /*
     * A linear ramp up and an EXPONENTIAL decay down. The asymmetry is not decoration:
     * loudness is perceived logarithmically, so a linear fade-out is heard as a sound that
     * hangs and then stops abruptly. `exponentialRampToValueAtTime` cannot reach zero — it
     * throws on a zero target — hence the 0.0001 floor, which is 80dB down and inaudible.
     */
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

/**
 * The engine. One instance per document, owned by `SoundProvider`.
 *
 * It holds an `AudioContext`, which browsers will not let a page create-and-run without a
 * user gesture. That constraint decides the shape: nothing is built until `unlock()` is
 * called from inside a real click — which is exactly the moment the user switches sound ON,
 * so the requirement costs nothing and no code path has to work around it.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<SoundName, AudioBuffer>();
  private rendering: Promise<void> | null = null;

  /** Whether the palette is rendered and playback can start immediately. */
  get ready(): boolean {
    return (
      this.ctx !== null && this.buffers.size === Object.keys(SOUND_SPECS).length
    );
  }

  /**
   * Create the context and render every clip. Idempotent, and safe to call again while a
   * previous call is still rendering — the in-flight promise is returned rather than a
   * second pass started.
   *
   * MUST be called from a user gesture. Returns false when WebAudio is unavailable, which is
   * a supported outcome and not an error: the product is fully usable silent, by design.
   */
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
      const rendered = await Promise.all(
        names.map((name) => renderClip(SOUND_SPECS[name])),
      );
      names.forEach((name, i) => this.buffers.set(name, rendered[i]!));
    })();

    try {
      await this.rendering;
      return true;
    } catch {
      // A browser that refuses to render is a browser that gets a silent product, not a
      // broken one. Reset so a later gesture may retry.
      this.ctx = null;
      this.buffers.clear();
      this.rendering = null;
      return false;
    }
  }

  /**
   * Play a clip. A no-op before `unlock()`, deliberately — a caller should never have to ask
   * whether sound is available, and a dropped `hover` is not worth a branch at every call
   * site.
   */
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

  /** Release the hardware. Called when the user switches sound off, and on unmount. */
  async dispose() {
    const ctx = this.ctx;
    this.ctx = null;
    this.buffers.clear();
    this.rendering = null;
    if (ctx && ctx.state !== "closed") await ctx.close();
  }
}

/** Exported for the test that asserts the palette stays inside its budget. */
export const SOUND_NAMES = Object.keys(SOUND_SPECS) as SoundName[];
export { SOUND_SPECS, MAX_DURATION_MS };
