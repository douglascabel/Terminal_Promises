import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeCloudNoise } from './textures';

/*
 * The sky dome: a clear-weather atmosphere with a layer of fair-weather cumulus and faint cirrus.
 *
 *  - Atmosphere: deep blue at the zenith, paling to a hazy horizon whose colour is exactly the scene
 *    fog's, so the fogged airfield, trees and skyline melt into the sky instead of standing against
 *    it. Brighter and warmer toward the sun (forward scattering), with a sun disc and glow.
 *  - Cumulus: a flat cloud deck seen in perspective (clouds shrink and crowd toward the horizon).
 *    Shape comes from a pre-baked noise texture (broad masses, domain-warped, eroded by fine detail);
 *    light comes from a second density sample toward the sun, so each cloud has bright sunlit
 *    flanks, grey-blue shaded bases and a silver lining when it crosses the sun.
 *  - Cirrus: thin, streaked ice cloud above, barely there.
 *  - Both layers drift slowly with the wind.
 *
 * Everything is texture lookups (no per-pixel noise maths), so the dome stays cheap to shade.
 */

export interface SkyOptions {
  sun: THREE.Vector3;
  /** Must match the scene fog colour so distant geometry fades seamlessly into the horizon. */
  haze: string;
}

/** Tuning, in one place. */
const SKY = {
  zenith: '#2C67AE',
  upper: '#5A8FCB',
  /** Fraction of the sky covered by cumulus (0 clear, 1 overcast). */
  coverage: 0.42,
  /** Wind drift of the cloud layer, in noise-texture units per second. */
  wind: new THREE.Vector2(0.0022, 0.0009),
  radius: 480,
};

const vertexShader = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uSun;
  uniform vec3 uZenith;
  uniform vec3 uUpper;
  uniform vec3 uHaze;
  uniform float uCoverage;
  uniform vec2 uDrift;
  varying vec3 vDirection;

  // Cloud density on the deck at p (noise-texture units).
  float cumulus(vec2 p) {
    vec2 warp = texture2D(uNoise, p * 0.31 + uDrift * 0.5).bb - 0.5;
    float base = texture2D(uNoise, p * 0.23 + warp * 0.22 + uDrift).r;
    float detail = texture2D(uNoise, p * 1.37 + uDrift * 1.6).g;
    float shape = base - (1.0 - uCoverage) * 0.55 - 0.28;
    // Erode the edges with fine detail: cauliflower borders instead of blobs.
    return clamp((shape - (detail - 0.5) * 0.16) * 3.2, 0.0, 1.0);
  }

  void main() {
    vec3 d = normalize(vDirection);
    float h = d.y;
    float mu = max(dot(d, uSun), 0.0);
    vec2 sunFlat = normalize(uSun.xz);

    // Atmosphere.
    float up = clamp(h, 0.0, 1.0);
    vec3 sky = mix(uUpper, uZenith, smoothstep(0.08, 0.9, up));
    sky = mix(uHaze, sky, smoothstep(0.0, 0.22, pow(up, 0.8)));
    // Brighter, warmer horizon on the sun's side.
    float sunSide = pow(max(dot(normalize(d.xz + 1e-4), sunFlat), 0.0), 3.0) * (1.0 - smoothstep(0.0, 0.5, up));
    sky += vec3(0.16, 0.12, 0.06) * sunSide;
    // Sun: glow, aureole, disc.
    sky += vec3(1.0, 0.86, 0.66) * (pow(mu, 8.0) * 0.18 + pow(mu, 64.0) * 0.45);
    sky += vec3(1.0, 0.95, 0.86) * smoothstep(0.99985, 0.99993, mu) * 14.0;

    // Cloud layers. No branches around the texture lookups: they need screen-space derivatives.
    float above = step(0.0, h);
    // Cumulus deck: project the ray onto a flat layer.
    vec2 p = d.xz / (max(h, 0.0) + 0.035) * 0.9;
    float density = cumulus(p);
    float toward = cumulus(p + sunFlat * 0.09);
    // Beer-Lambert through the cloud toward the sun, with a "powder" term darkening the thin
    // fringes facing away from it.
    float lit = exp(-toward * 2.0) * (1.0 - exp(-density * 3.0) * 0.35);
    vec3 cloud = mix(vec3(0.62, 0.68, 0.78), vec3(1.08, 1.04, 0.98), lit);
    // Thick centres read as shadowed undersides.
    cloud *= 1.0 - smoothstep(0.55, 1.0, density) * 0.16;
    // Silver lining: thin edges glow when the cloud crosses near the sun.
    cloud += vec3(1.0, 0.9, 0.72) * pow(mu, 12.0) * (1.0 - density) * 1.4;
    // Clouds fade into the haze toward the horizon (aerial perspective).
    cloud = mix(uHaze * 1.04, cloud, smoothstep(0.0, 0.16, h));
    float alpha = smoothstep(0.0, 0.55, density) * smoothstep(0.004, 0.05, h) * above;
    sky = mix(sky, cloud, alpha);
    // Cirrus: streaky, thin, high; stretched along one direction.
    vec2 q = d.xz / (max(h, 0.0) + 0.12);
    float streak = texture2D(uNoise, vec2(q.x * 0.08 + q.y * 0.02, q.y * 0.5) + uDrift * 0.4).a;
    float cirrus = smoothstep(0.58, 0.8, streak) * smoothstep(0.08, 0.35, h) * 0.22;
    sky = mix(sky, vec3(1.0, 0.99, 0.97), cirrus);

    gl_FragColor = vec4(sky, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export default function Sky({ sun, haze }: SkyOptions) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uNoise: { value: makeCloudNoise() },
          uSun: { value: sun },
          uZenith: { value: new THREE.Color(SKY.zenith) },
          uUpper: { value: new THREE.Color(SKY.upper) },
          uHaze: { value: new THREE.Color(haze) },
          uCoverage: { value: SKY.coverage },
          uDrift: { value: new THREE.Vector2() },
        },
        vertexShader,
        fragmentShader,
      }),
    [haze, sun],
  );
  useFrame(({ clock }) => {
    (material.uniforms.uDrift.value as THREE.Vector2).copy(SKY.wind).multiplyScalar(clock.elapsedTime);
  });
  return (
    <mesh material={material} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[SKY.radius, 48, 24]} />
    </mesh>
  );
}
