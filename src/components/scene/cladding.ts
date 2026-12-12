import * as THREE from 'three';

/*
 * Profiled-steel cladding for the hangar and the cargo shed, shaded procedurally in world space (no
 * textures, no UVs needed):
 *  - trapezoidal ribs run vertically up the walls and over the vault, modelled as a normal
 *    perturbation across the sheet; they fade out where they would be smaller than a pixel, so
 *    distant buildings never shimmer;
 *  - sheets (three ribs wide) vary slightly in tone, as real panels from different batches do;
 *  - rain streaks run down from the eaves, grime and splash darken the bottom couple of metres;
 *  - broad weathering patches break up the large faces;
 *  - roughness follows the grime (dirty steel is matte, clean coated steel has a soft sheen).
 *
 * The rib direction is the horizontal tangent of each face (up x normal), so walls get vertical
 * ribs and the barrel vault gets ribs running over its curve, whatever the building's yaw.
 */

export interface CladdingOptions {
  color: string;
  /** Distance between ribs (m). */
  ribPitch?: number;
  /** Rib strength in the lighting. */
  ribDepth?: number;
  /** World height of the ground at the building's foot, for the grime band. */
  groundY: number;
  roughness?: number;
  metalness?: number;
  side?: THREE.Side;
}

const VERTEX_DECLARATIONS = /* glsl */ `
varying vec3 vClWorld;
varying vec3 vClNormal;
`;

const VERTEX_BODY = /* glsl */ `
#include <project_vertex>
vClWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vClNormal = normalize( mat3( modelMatrix ) * objectNormal );
`;

const FRAGMENT_DECLARATIONS = /* glsl */ `
varying vec3 vClWorld;
varying vec3 vClNormal;
uniform float uClPitch;
uniform float uClDepth;
uniform float uClGround;
float clHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float clNoise( vec2 p ) {
  vec2 i = floor( p ); vec2 f = fract( p ); vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( clHash( i ), clHash( i + vec2( 1.0, 0.0 ) ), u.x ), mix( clHash( i + vec2( 0.0, 1.0 ) ), clHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
`;

/** Shared by colour, roughness and normal: the surface coordinates and the weathering terms. */
const FRAGMENT_SETUP = /* glsl */ `
vec3 clN = normalize( vClNormal );
vec3 clT = cross( vec3( 0.0, 1.0, 0.0 ), clN );
clT = dot( clT, clT ) < 1e-4 ? vec3( 1.0, 0.0, 0.0 ) : normalize( clT );
float clS = dot( vClWorld, clT );
float clY = vClWorld.y - uClGround;
float clSheet = floor( clS / ( uClPitch * 3.0 ) );
float clSheetTone = ( clHash( vec2( clSheet, floor( clY / 9.0 ) ) ) - 0.5 ) * 0.07;
// Rain streaks: narrow in s, long in y, strongest under the eaves.
float clStreak = clNoise( vec2( clS * 1.7, clY * 0.07 ) ) * clNoise( vec2( clS * 0.31, clY * 0.02 + 7.0 ) );
float clGrime = 1.0 - smoothstep( 0.0, 2.6, clY ) + smoothstep( 0.35, 0.75, clStreak ) * 0.55;
float clPatch = clNoise( vClWorld.xz * 0.05 + clY * 0.04 ) * 0.6 + clNoise( vec2( clS, clY ) * 0.13 ) * 0.4;
`;

const FRAGMENT_MAP = /* glsl */ `
#include <map_fragment>
${FRAGMENT_SETUP}
diffuseColor.rgb *= ( 1.0 + clSheetTone + ( clPatch - 0.5 ) * 0.14 ) * ( 1.0 - clGrime * 0.22 );
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.96, 0.93, 0.88 ), clamp( clGrime, 0.0, 1.0 ) * 0.5 );
`;

const FRAGMENT_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
roughnessFactor = clamp( roughnessFactor + clGrime * 0.2 + ( clPatch - 0.5 ) * 0.1, 0.0, 1.0 );
`;

const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  // Trapezoidal rib profile: flat pan, sloped web, flat crown. Slope = derivative of the height.
  float u = fract( clS / uClPitch );
  float slope = ( smoothstep( 0.22, 0.3, u ) - smoothstep( 0.3, 0.38, u ) ) - ( smoothstep( 0.62, 0.7, u ) - smoothstep( 0.7, 0.78, u ) );
  // Fade the ribs out where a rib spans less than about two pixels.
  float footprint = fwidth( clS ) / uClPitch;
  float fade = 1.0 - smoothstep( 0.25, 0.6, footprint );
  vec3 tView = normalize( ( viewMatrix * vec4( clT, 0.0 ) ).xyz );
  normal = normalize( normal + tView * slope * uClDepth * fade );
}
`;

const cache = new Map<string, THREE.MeshStandardMaterial>();

export function makeCladdingMaterial({
  color,
  ribPitch = 0.33,
  ribDepth = 1.4,
  groundY,
  roughness = 0.55,
  metalness = 0.35,
  side = THREE.FrontSide,
}: CladdingOptions): THREE.MeshStandardMaterial {
  const key = [color, ribPitch, ribDepth, groundY, roughness, metalness, side].join('|');
  const existing = cache.get(key);
  if (existing) return existing;
  const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, side });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uClPitch = { value: ribPitch };
    shader.uniforms.uClDepth = { value: ribDepth };
    shader.uniforms.uClGround = { value: groundY };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECLARATIONS}`)
      .replace('#include <project_vertex>', VERTEX_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLARATIONS}`)
      .replace('#include <map_fragment>', FRAGMENT_MAP)
      .replace('#include <roughnessmap_fragment>', FRAGMENT_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL);
  };
  material.customProgramCacheKey = () => 'cladding';
  cache.set(key, material);
  return material;
}
