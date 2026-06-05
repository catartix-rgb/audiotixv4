'use client';

import type { AudioFrame } from '@/hooks/useAudio';

/**
 * MusicDNA — extracts the "identity" of a track in real time and turns it into
 * a genome that drives generative visuals.
 *
 * The philosophy: instead of one reactive effect applied to any song, we
 * measure the actual character of THIS song and let those measurements
 * configure how the visual behaves. Two different songs → different genomes →
 * different visuals. Same song, new session → same genome but a fresh seed →
 * recognizably similar yet never identical.
 *
 * WHAT'S ROBUST (solid DSP, reliable):
 *   - brightness (spectral centroid), roughness (spectral spread)
 *   - tonal balance (bass/mid/high distribution)
 *   - density (onset rate), dynamics (energy variance)
 *   - tempo estimate (inter-beat interval), pulse regularity
 *   - section / novelty detection (sustained spectral change)
 *
 * WHAT'S HEURISTIC (approximate, no ML):
 *   - "arousal" and "warmth" are derived blends, a reasonable proxy for vibe
 *   - valence (happy/sad) is NOT reliably detectable without harmonic ML, so
 *     we don't claim it — we expose "tension" from spectral roughness instead.
 *
 * The genome is exposed live; visuals read it each frame.
 */

export interface MusicGenome {
  // ---- timbre ----
  brightness: number;   // 0..1 spectral centroid (dark↔bright)
  roughness: number;    // 0..1 spectral spread (pure↔noisy/dense)
  rolloff: number;      // 0..1 freq below which 85% of energy sits

  // ---- rhythm ----
  bpm: number;          // estimated tempo
  pulse: number;        // 0..1 beat regularity (loose↔machine-tight)
  density: number;      // 0..1 onset rate (sparse↔busy)

  // ---- energy ----
  energy: number;       // 0..1 sustained loudness
  dynamics: number;     // 0..1 dynamic range (flat↔dramatic)

  // ---- tonal balance ----
  bassWeight: number;   // 0..1 share of energy in lows
  midWeight: number;
  highWeight: number;

  // ---- derived "vibe" (heuristic) ----
  arousal: number;      // 0..1 calm↔intense (energy+density+flux blend)
  warmth: number;       // 0..1 cool↔warm (tonal+brightness blend)
  tension: number;      // 0..1 consonant↔rough (spectral roughness)

  // ---- structure ----
  section: number;            // running section index (increments on change)
  sectionPhase: 'intro' | 'low' | 'build' | 'high' | 'drop' | 'break';
  sectionChange: number;      // 0..1 pulse, spikes when a new section starts
  novelty: number;            // 0..1 how different "now" is vs recent past

  // ---- identity ----
  seed: number;         // session seed (stable within a play)
  trackHash: number;    // identity of the track from its first seconds
  confidence: number;   // 0..1 how settled the genome is (grows after start)

  // ---- optional lyrics influence ----
  lyricSeed: number;    // derived from user-provided keywords (0 if none)
  lyricWarmth: number;  // -1..1 nudge from keyword sentiment (0 if none)
}

function clamp01(x: number) { return Math.max(0, Math.min(1, x)); }
function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }

// tiny string hash → 0..1
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

// very small positive/negative word lexicon for optional keyword sentiment
const POSITIVE = new Set([
  'love','light','sun','dream','dance','fly','free','joy','warm','gold','alive',
  'happy','shine','heart','hope','rise','glow','bright','heaven','smile','high',
  'amor','luz','sol','sueño','baila','libre','feliz','corazón','vida','cielo',
]);
const NEGATIVE = new Set([
  'dark','cold','death','pain','cry','lost','alone','fear','break','fall','night',
  'hate','blood','empty','numb','ghost','sad','war','burn','end','grey','gray',
  'oscuro','frío','muerte','dolor','llanto','solo','miedo','noche','vacío','fin',
]);

class MusicDNAEngine {
  genome: MusicGenome = this.blank();

  private prevFreq: Float32Array | null = null;
  private centroidHist: number[] = [];
  private energyHist: number[] = [];
  private fluxHist: number[] = [];
  private beatTimes: number[] = [];
  private onsetTimes: number[] = [];

  // long-window spectral profile for novelty / section detection
  private profileLong: Float32Array | null = null;  // slow EMA of band energies
  private profileShort: Float32Array | null = null;  // fast EMA
  private readonly PROFILE_BANDS = 16;
  private lastSectionTime = -10;
  private noveltyHold = 0;

  // track identity accumulation
  private accFrames = 0;
  private accBright = 0;
  private accEnergy = 0;
  private accBass = 0;
  private accHigh = 0;
  private accDensity = 0;
  private hashed = false;

  private blank(): MusicGenome {
    return {
      brightness: 0.5, roughness: 0.3, rolloff: 0.4,
      bpm: 120, pulse: 0.5, density: 0.3,
      energy: 0, dynamics: 0.3,
      bassWeight: 0.4, midWeight: 0.35, highWeight: 0.25,
      arousal: 0.3, warmth: 0.5, tension: 0.3,
      section: 0, sectionPhase: 'intro', sectionChange: 0, novelty: 0,
      seed: Math.random() * 1000,
      trackHash: Math.random(),
      confidence: 0,
      lyricSeed: 0, lyricWarmth: 0,
    };
  }

  /** Call when a new track loads — fresh session seed, reset accumulators. */
  reset() {
    const keepLyricSeed = this.genome.lyricSeed;
    const keepLyricWarmth = this.genome.lyricWarmth;
    this.genome = this.blank();
    this.genome.lyricSeed = keepLyricSeed;
    this.genome.lyricWarmth = keepLyricWarmth;
    this.prevFreq = null;
    this.centroidHist = [];
    this.energyHist = [];
    this.fluxHist = [];
    this.beatTimes = [];
    this.onsetTimes = [];
    this.profileLong = null;
    this.profileShort = null;
    this.lastSectionTime = -10;
    this.noveltyHold = 0;
    this.accFrames = 0;
    this.accBright = this.accEnergy = this.accBass = this.accHigh = this.accDensity = 0;
    this.hashed = false;
  }

  /** Optional: user-provided lyrics or keywords influence the genome. */
  setLyrics(text: string) {
    const words = text.toLowerCase().split(/[^a-záéíóúñ]+/).filter((w) => w.length > 2);
    if (words.length === 0) {
      this.genome.lyricSeed = 0;
      this.genome.lyricWarmth = 0;
      return;
    }
    let pos = 0, neg = 0;
    for (const w of words) {
      if (POSITIVE.has(w)) pos++;
      if (NEGATIVE.has(w)) neg++;
    }
    const total = pos + neg;
    this.genome.lyricWarmth = total > 0 ? (pos - neg) / total : 0;
    this.genome.lyricSeed = hashString(words.slice(0, 40).join(' '));
  }

  update(frame: AudioFrame, time: number, dt: number) {
    const freq = frame.freq;
    const n = freq.length;
    if (n === 0) return this.genome;

    // ---- spectral magnitude (normalized 0..1) -----------------------
    let totalMag = 0;
    let weightedSum = 0;
    for (let i = 0; i < n; i++) {
      const m = freq[i] / 255;
      totalMag += m;
      weightedSum += i * m;
    }
    const centroidBin = totalMag > 0.0001 ? weightedSum / totalMag : 0;
    const brightness = clamp01(centroidBin / (n * 0.5)); // most energy sits low half

    // spectral spread (around centroid)
    let spreadSum = 0;
    for (let i = 0; i < n; i++) {
      const m = freq[i] / 255;
      const d = i - centroidBin;
      spreadSum += d * d * m;
    }
    const spread = totalMag > 0.0001 ? Math.sqrt(spreadSum / totalMag) : 0;
    const roughness = clamp01(spread / (n * 0.35));

    // rolloff (85% energy)
    let cum = 0;
    const target = totalMag * 0.85;
    let rollBin = 0;
    for (let i = 0; i < n; i++) {
      cum += freq[i] / 255;
      if (cum >= target) { rollBin = i; break; }
    }
    const rolloff = clamp01(rollBin / n);

    // ---- smooth timbre into genome ----------------------------------
    const k = 0.06;
    this.genome.brightness = lerp(this.genome.brightness, brightness, k);
    this.genome.roughness = lerp(this.genome.roughness, roughness, k);
    this.genome.rolloff = lerp(this.genome.rolloff, rolloff, k);

    // ---- tonal balance from frame bands -----------------------------
    const bsum = frame.bass + frame.mid + frame.high + 0.0001;
    this.genome.bassWeight = lerp(this.genome.bassWeight, frame.bass / bsum, k);
    this.genome.midWeight = lerp(this.genome.midWeight, frame.mid / bsum, k);
    this.genome.highWeight = lerp(this.genome.highWeight, frame.high / bsum, k);

    // ---- energy + dynamics ------------------------------------------
    this.genome.energy = lerp(this.genome.energy, frame.energy, 0.08);
    this.energyHist.push(frame.energy);
    if (this.energyHist.length > 240) this.energyHist.shift(); // ~4s @60fps
    if (this.energyHist.length > 20) {
      let mn = 1, mx = 0, mean = 0;
      for (const e of this.energyHist) { mn = Math.min(mn, e); mx = Math.max(mx, e); mean += e; }
      mean /= this.energyHist.length;
      this.genome.dynamics = lerp(this.genome.dynamics, clamp01((mx - mn) * 1.4), 0.05);
    }

    // ---- onset density (from punch/transient) -----------------------
    if (frame.punch > 0.5 || frame.transient > 0.5) {
      const last = this.onsetTimes[this.onsetTimes.length - 1] ?? -1;
      if (time - last > 0.08) this.onsetTimes.push(time);
    }
    while (this.onsetTimes.length && time - this.onsetTimes[0] > 4) this.onsetTimes.shift();
    const onsetsPerSec = this.onsetTimes.length / 4;
    this.genome.density = lerp(this.genome.density, clamp01(onsetsPerSec / 8), 0.05);

    // ---- tempo + pulse from beats -----------------------------------
    if (frame.beat > 0.7) {
      const last = this.beatTimes[this.beatTimes.length - 1] ?? -1;
      if (time - last > 0.25) this.beatTimes.push(time); // ignore <240bpm doubles
    }
    while (this.beatTimes.length > 24) this.beatTimes.shift();
    if (this.beatTimes.length >= 4) {
      const intervals: number[] = [];
      for (let i = 1; i < this.beatTimes.length; i++) {
        intervals.push(this.beatTimes[i] - this.beatTimes[i - 1]);
      }
      intervals.sort((a, b) => a - b);
      const median = intervals[Math.floor(intervals.length / 2)];
      if (median > 0.2 && median < 2) {
        const bpm = 60 / median;
        this.genome.bpm = lerp(this.genome.bpm, bpm, 0.1);
      }
      // pulse regularity = inverse of interval variance
      let mean = 0; for (const iv of intervals) mean += iv; mean /= intervals.length;
      let varr = 0; for (const iv of intervals) varr += (iv - mean) ** 2; varr /= intervals.length;
      const reg = clamp01(1 - Math.sqrt(varr) / (mean + 0.0001) * 2);
      this.genome.pulse = lerp(this.genome.pulse, reg, 0.05);
    }

    // ---- derived vibe -----------------------------------------------
    this.genome.arousal = lerp(
      this.genome.arousal,
      clamp01(frame.energy * 0.5 + this.genome.density * 0.3 + frame.flux * 4 * 0.2),
      0.05,
    );
    // warmth: low/mid heavy + not too bright = warm; bright+highs = cool
    const warm = clamp01(
      this.genome.bassWeight * 0.6 + this.genome.midWeight * 0.3
      + (1 - this.genome.brightness) * 0.4,
    );
    let warmth = warm;
    if (this.genome.lyricWarmth !== 0) warmth = clamp01(warmth + this.genome.lyricWarmth * 0.2);
    this.genome.warmth = lerp(this.genome.warmth, warmth, 0.04);
    this.genome.tension = lerp(this.genome.tension, this.genome.roughness, 0.04);

    // ---- novelty / section detection --------------------------------
    this.updateSections(freq, n, time);

    // ---- track identity (first ~8s) ---------------------------------
    if (!this.hashed) {
      this.accFrames++;
      this.accBright += brightness;
      this.accEnergy += frame.energy;
      this.accBass += frame.bass;
      this.accHigh += frame.high;
      this.accDensity += this.genome.density;
      this.genome.confidence = clamp01(this.accFrames / 480); // ~8s
      if (this.accFrames >= 480) {
        const f = this.accFrames;
        const sig = `${(this.accBright / f).toFixed(3)}_${(this.accEnergy / f).toFixed(3)}_${(this.accBass / f).toFixed(3)}_${(this.accHigh / f).toFixed(3)}_${(this.accDensity / f).toFixed(3)}_${this.genome.bpm.toFixed(0)}`;
        this.genome.trackHash = hashString(sig);
        this.hashed = true;
      }
    } else {
      this.genome.confidence = 1;
    }

    // ---- section change pulse decays --------------------------------
    this.genome.sectionChange *= Math.pow(0.5, dt / 0.4);

    return this.genome;
  }

  private updateSections(freq: Uint8Array, n: number, time: number) {
    const B = this.PROFILE_BANDS;
    if (!this.profileLong) {
      this.profileLong = new Float32Array(B);
      this.profileShort = new Float32Array(B);
    }
    const bandSize = Math.floor(n / B);
    // build current band profile
    const cur = new Float32Array(B);
    for (let b = 0; b < B; b++) {
      let s = 0;
      for (let i = 0; i < bandSize; i++) s += freq[b * bandSize + i] / 255;
      cur[b] = s / bandSize;
    }
    // update EMAs
    const long = this.profileLong!;
    const short = this.profileShort!;
    for (let b = 0; b < B; b++) {
      long[b] = lerp(long[b], cur[b], 0.01);   // ~slow
      short[b] = lerp(short[b], cur[b], 0.12);  // ~fast
    }
    // novelty = distance between short and long profiles
    let dist = 0, norm = 0;
    for (let b = 0; b < B; b++) {
      dist += (short[b] - long[b]) ** 2;
      norm += long[b] + 0.001;
    }
    const novelty = clamp01(Math.sqrt(dist) / (norm * 0.15));
    this.genome.novelty = lerp(this.genome.novelty, novelty, 0.1);

    // section change: sustained high novelty + cooldown
    this.noveltyHold = novelty > 0.5 ? this.noveltyHold + 1 : Math.max(0, this.noveltyHold - 2);
    if (this.noveltyHold > 12 && time - this.lastSectionTime > 4) {
      this.lastSectionTime = time;
      this.noveltyHold = 0;
      this.genome.section++;
      this.genome.sectionChange = 1;
    }

    // classify current section phase from energy + dynamics trend
    const e = this.genome.energy;
    const recent = this.energyHist.slice(-30);
    const older = this.energyHist.slice(-90, -30);
    const rAvg = recent.reduce((s, x) => s + x, 0) / (recent.length || 1);
    const oAvg = older.reduce((s, x) => s + x, 0) / (older.length || 1);
    const rising = rAvg - oAvg;
    let phase: MusicGenome['sectionPhase'];
    if (this.genome.confidence < 0.3) phase = 'intro';
    else if (e < 0.18) phase = 'break';
    else if (e < 0.35) phase = 'low';
    else if (rising > 0.04) phase = 'build';
    else if (e > 0.55) phase = 'drop';
    else phase = 'high';
    this.genome.sectionPhase = phase;
  }
}

export const musicDNA = new MusicDNAEngine();
