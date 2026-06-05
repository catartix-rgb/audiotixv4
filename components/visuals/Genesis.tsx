'use client';

import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BufferGeometry,
  BufferAttribute,
  ShaderMaterial,
  Points,
  Color,
  AdditiveBlending,
} from 'three';
import { audioEngine } from '@/hooks/useAudio';
import { musicDNA } from '@/lib/musicDNA';
import { useStore } from '@/hooks/useStore';
import { getActivePalette } from '@/lib/palettes';

import vertex from '@/shaders/genesisVertex.glsl';
import fragment from '@/shaders/genesisFragment.glsl';

const COUNT = 9000;

/**
 * GENESIS — the generative mode.
 *
 * Reads the live MusicGenome (lib/musicDNA) and feeds it into a curl-flow
 * particle system. The genome configures the STRUCTURE of the field (frequency,
 * octaves, clustering, travel, speed, color temperature); live audio modulates
 * on top. Section changes morph the whole field. A per-session seed guarantees
 * the same track never renders identically twice.
 */
export function Genesis() {
  const pointsRef = useRef<Points>(null);
  const intensity = useStore((s) => s.intensity);
  const punchAmount = useStore((s) => s.punchAmount);
  const sensitivity = useStore((s) => s.sensitivity);
  const paletteName = useStore((s) => s.palette);
  const autoColor = useStore((s) => s.autoColor);

  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(COUNT * 3);
    const home = new Float32Array(COUNT * 3);
    const seed = new Float32Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      // uniform direction on sphere
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const x = Math.sin(phi) * Math.cos(theta);
      const y = Math.sin(phi) * Math.sin(theta);
      const z = Math.cos(phi);
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      home[i * 3] = x; home[i * 3 + 1] = y; home[i * 3 + 2] = z;
      seed[i] = Math.random();
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('aHome', new BufferAttribute(home, 3));
    g.setAttribute('aSeed', new BufferAttribute(seed, 1));
    return g;
  }, []);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uBass: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 },
      uPunch: { value: 0 }, uBeat: { value: 0 },
      uIntensity: { value: intensity },
      uPixelRatio: { value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio, 2) : 1 },
      // genome
      uGenBright: { value: 0.5 }, uGenRough: { value: 0.3 },
      uGenDensity: { value: 0.3 }, uGenArousal: { value: 0.3 },
      uGenDynamics: { value: 0.3 }, uGenPulse: { value: 0.5 },
      uGenWarmth: { value: 0.5 }, uTension: { value: 0.3 },
      uSectionMix: { value: 0 }, uSectionChange: { value: 0 },
      uBpmPhase: { value: 0 }, uSeed: { value: musicDNA.genome.seed },
      // palette tint
      uColorBase: { value: new Color() },
      uColorHighlight: { value: new Color() },
    }),
    [],
  );

  const material = useMemo(
    () => new ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
    [uniforms],
  );

  // smoothed section-mix target so morphs are gradual
  const sectionMix = useRef(0);
  const bpmPhase = useRef(0);

  useFrame((_, delta) => {
    const frame = audioEngine.update(sensitivity);
    const g = musicDNA.genome;

    uniforms.uTime.value += delta;
    uniforms.uBass.value = frame.bass;
    uniforms.uMid.value = frame.mid;
    uniforms.uHigh.value = frame.high;
    uniforms.uPunch.value = frame.punch * punchAmount;
    uniforms.uBeat.value = frame.beat;
    uniforms.uIntensity.value = intensity;

    // genome → uniforms (already smoothed inside the DNA engine)
    uniforms.uGenBright.value = g.brightness;
    uniforms.uGenRough.value = g.roughness;
    uniforms.uGenDensity.value = g.density;
    uniforms.uGenArousal.value = g.arousal;
    uniforms.uGenDynamics.value = g.dynamics;
    uniforms.uGenPulse.value = g.pulse;
    uniforms.uGenWarmth.value = g.warmth;
    uniforms.uTension.value = g.tension;
    uniforms.uSectionChange.value = g.sectionChange;

    // section index → a smooth morph offset (each section shifts the field)
    const sectionTarget = (g.section % 6) / 6 + g.warmth * 0.3;
    sectionMix.current += (sectionTarget - sectionMix.current) * Math.min(1, delta * 1.5);
    uniforms.uSectionMix.value = sectionMix.current;

    // tempo-synced phase (0..1 looping at the estimated BPM)
    const beatsPerSec = g.bpm / 60;
    bpmPhase.current = (bpmPhase.current + delta * beatsPerSec) % 1;
    uniforms.uBpmPhase.value = bpmPhase.current;

    // palette tint (respects Auto Beat Color)
    const p = getActivePalette(paletteName, autoColor);
    uniforms.uColorBase.value.copy(p.base);
    uniforms.uColorHighlight.value.copy(p.highlight);

    // slow overall rotation, speed tied to arousal
    if (pointsRef.current) {
      const rot = 0.02 + g.arousal * 0.06;
      pointsRef.current.rotation.y += delta * rot;
      pointsRef.current.rotation.x = Math.sin(uniforms.uTime.value * 0.05) * 0.15;
    }
  });

  return <points ref={pointsRef} geometry={geometry} material={material} />;
}
