// genesisFragment.glsl — soft additive particles for GENESIS.
// Colored by speed (fast = highlight, slow = base) with a hot core.

uniform vec3 uColorBase;
uniform vec3 uColorHighlight;
uniform float uBeat;
uniform float uPunch;

varying float vSeed;
varying float vSpeed;
varying float vDist;

void main() {
  vec2 uv = gl_PointCoord - 0.5;
  float d = length(uv);
  float alpha = smoothstep(0.5, 0.05, d);
  if (alpha < 0.01) discard;

  vec3 col = mix(uColorBase, uColorHighlight, clamp(vSpeed * 1.3, 0.0, 1.0));

  // depth fade toward the base color far from center
  col = mix(col * 0.6, col, smoothstep(0.0, 3.5, vDist));

  // hot core, brighter on hits
  float core = smoothstep(0.28, 0.0, d);
  col += vec3(1.0) * core * (0.3 + uPunch * 0.6);
  col += uColorHighlight * uBeat * 0.15;

  gl_FragColor = vec4(col, alpha * (0.45 + vSpeed * 0.55));
}
