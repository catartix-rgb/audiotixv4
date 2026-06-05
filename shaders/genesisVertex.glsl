// genesisVertex.glsl — GENESIS generative flow field.
//
// Reads the live MusicGenome (via uniforms) and builds a curl-noise flow field
// whose STRUCTURE is configured by the song's identity, not by a fixed preset:
//
//   uGenBright   → field scale (dark song = broad smooth structures;
//                  bright song = fine filigree detail)
//   uGenRough    → turbulence / extra octaves (pure tone = smooth flow;
//                  noisy/dense = chaotic)
//   uTension     → field distortion
//   uGenDensity  → dispersion of the cloud (sparse ↔ busy)
//   uGenArousal  → flow speed + travel distance (calm ↔ intense)
//   uGenDynamics → how far particles bloom from the core
//   uGenPulse    → how tightly the bloom locks to the beat phase
//   uGenWarmth   → biases vertical vs spherical spread (a "vibe" shape cue)
//   uSectionMix  → morph offset; shifts the whole field on each new section
//   uSectionChange → burst impulse when a section changes
//   uBpmPhase    → 0..1 phase synced to estimated tempo (rhythmic breathing)
//   uSeed        → per-session offset so the same song never renders identically
//
// Live audio (uBass/uMid/uHigh/uPunch/uBeat) modulates on top.

uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uPunch;
uniform float uBeat;
uniform float uIntensity;
uniform float uPixelRatio;

uniform float uGenBright;
uniform float uGenRough;
uniform float uGenDensity;
uniform float uGenArousal;
uniform float uGenDynamics;
uniform float uGenPulse;
uniform float uGenWarmth;
uniform float uTension;
uniform float uSectionMix;
uniform float uSectionChange;
uniform float uBpmPhase;
uniform float uSeed;

attribute vec3 aHome;
attribute float aSeed;

varying float vSeed;
varying float vSpeed;
varying float vDist;

vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod(i, 289.0);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0)) +
    i.y + vec4(0.0, i1.y, i2.y, 1.0)) +
    i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 1.0/7.0;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}

vec3 curlNoise(vec3 p) {
  const float e = 0.1;
  vec3 dx = vec3(e, 0.0, 0.0);
  vec3 dy = vec3(0.0, e, 0.0);
  vec3 dz = vec3(0.0, 0.0, e);
  float p_y0 = snoise(p - dy); float p_y1 = snoise(p + dy);
  float p_z0 = snoise(p - dz); float p_z1 = snoise(p + dz);
  vec3 q = p + vec3(31.4, 47.8, 12.7);
  float q_x0 = snoise(q - dx); float q_x1 = snoise(q + dx);
  float q_z0 = snoise(q - dz); float q_z1 = snoise(q + dz);
  vec3 r = p + vec3(73.1, 28.0, 51.4);
  float r_x0 = snoise(r - dx); float r_x1 = snoise(r + dx);
  float r_y0 = snoise(r - dy); float r_y1 = snoise(r + dy);
  float x = (r_y1 - r_y0) - (q_z1 - q_z0);
  float y = (p_z1 - p_z0) - (r_x1 - r_x0);
  float z = (q_x1 - q_x0) - (p_y1 - p_y0);
  return vec3(x, y, z) / (2.0 * e);
}

void main() {
  vec3 home = normalize(aHome);

  // ---- DNA → field parameters ----------------------------------------
  float flowScale = 0.6 + uGenBright * 2.6;                 // brightness = detail
  float flowSpeed = 0.1 + uGenArousal * 0.55 + uGenPulse * 0.1;
  float turb      = uGenRough * 1.6 + uTension * 0.8;       // roughness = chaos
  float bloom     = 0.6 + uGenDynamics * 1.6 + uGenArousal * 0.6;
  float spread    = 0.3 + uGenDensity * 1.4;

  float t = uTime * flowSpeed;

  // per-session + per-section offset into the noise field
  vec3 fieldOffset = vec3(uSeed * 0.013, uSeed * 0.029, uSeed * 0.017)
                   + vec3(uSectionMix * 6.0, uSectionMix * 3.0, -uSectionMix * 4.0);

  // base shell radius, dispersed by density; warmth biases toward a flatter,
  // more horizontal spread (a soft "vibe" shape difference)
  float baseR = 1.6 + aSeed * spread;
  vec3 shell = home * baseR;
  shell.y *= mix(1.0, 0.55, uGenWarmth * 0.6);

  // ---- flow advection (two octaves shaped by turbulence) -------------
  vec3 ni = shell * flowScale * 0.4 + fieldOffset;
  vec3 flow1 = curlNoise(ni + vec3(0.0, 0.0, t * 0.3));
  vec3 flow2 = curlNoise(ni * (2.0 + turb) + vec3(t * 0.5, 0.0, 0.0)) * (0.4 + turb * 0.2);
  vec3 flow = (flow1 + flow2);

  vSpeed = clamp(length(flow) * 0.5, 0.0, 1.0);

  vec3 pos = shell + flow * bloom;

  // ---- tempo-synced breathing ----------------------------------------
  // particles gently pulse outward on the beat phase, locked tighter when the
  // track's pulse is regular (uGenPulse high)
  float beatBreath = sin(uBpmPhase * 6.2831) * 0.5 + 0.5;
  pos *= 1.0 + beatBreath * (0.04 + uGenPulse * 0.06) * (0.5 + uGenArousal);

  // ---- section change → outward shockwave ----------------------------
  vec3 dir = normalize(pos + 0.0001);
  pos += dir * uSectionChange * (0.8 + uGenDynamics) * 1.2;

  // ---- live punch burst ----------------------------------------------
  pos += dir * uPunch * 0.6 * uIntensity;
  // high-freq shimmer
  pos += dir * sin(uTime * 9.0 + aSeed * 40.0) * uHigh * 0.15 * uIntensity;

  vDist = length(pos);
  vSeed = aSeed;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float size = (1.5 + uBass * 4.0 + uPunch * 9.0 + vSpeed * 4.0 + uSectionChange * 6.0)
             * uPixelRatio * (0.6 + aSeed * 0.8);
  gl_PointSize = size * (60.0 / -mvPosition.z);
}
