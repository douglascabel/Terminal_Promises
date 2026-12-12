import * as THREE from 'three';
import { makeWhiteConcrete } from './textures';

/*
 * One white-concrete finish for every interior concrete surface: the vault, its rims and skylight
 * curbs, the piers, the side walls and balconies, the flight-tube portals and the lounge parapets.
 *
 * The texture is projected in world space from three directions and blended by the surface normal
 * (triplanar mapping), so the grain has the same size and orientation everywhere, whatever the
 * geometry's own UVs: no stretching up the piers, no change of scale between wall and ceiling.
 */

/** Size of one texture tile, in metres. */
const TILE_METRES = 1.6;
/** Strength of the grain in the lighting (0 = flat). */
const NORMAL_STRENGTH = 0.55;
const COLOR = '#F3F1EB';

interface WhiteConcreteOptions {
  /** Multiply by the geometry's vertex colours (the vault's baked ambient occlusion). */
  vertexColors?: boolean;
  side?: THREE.Side;
}

const VERTEX_DECLARATIONS = /* glsl */ `
varying vec3 vTpPosition;
varying vec3 vTpNormal;
`;

const VERTEX_BODY = /* glsl */ `
#include <project_vertex>
vTpPosition = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vTpNormal = normalize( mat3( modelMatrix ) * objectNormal );
`;

const FRAGMENT_DECLARATIONS = /* glsl */ `
uniform sampler2D tpMap;
uniform sampler2D tpNormalMap;
uniform sampler2D tpRoughnessMap;
uniform float tpScale;
uniform float tpNormalScale;
varying vec3 vTpPosition;
varying vec3 vTpNormal;
vec4 tpSample( sampler2D tex, vec3 p, vec3 w ) {
  return texture2D( tex, p.zy ) * w.x + texture2D( tex, p.xz ) * w.y + texture2D( tex, p.xy ) * w.z;
}
`;

const FRAGMENT_MAP = /* glsl */ `
vec3 tpN = normalize( vTpNormal );
vec3 tpW = pow( abs( tpN ), vec3( 4.0 ) );
tpW /= tpW.x + tpW.y + tpW.z;
vec3 tpP = vTpPosition * tpScale;
diffuseColor *= tpSample( tpMap, tpP, tpW );
`;

const FRAGMENT_ROUGHNESS = /* glsl */ `
float roughnessFactor = roughness * tpSample( tpRoughnessMap, tpP, tpW ).g;
`;

// Whiteout-blended triplanar normal mapping (after Ben Golus), then into view space.
const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  vec3 nW = tpN * faceDirection;
  vec3 tnX = texture2D( tpNormalMap, tpP.zy ).xyz * 2.0 - 1.0;
  vec3 tnY = texture2D( tpNormalMap, tpP.xz ).xyz * 2.0 - 1.0;
  vec3 tnZ = texture2D( tpNormalMap, tpP.xy ).xyz * 2.0 - 1.0;
  tnX.xy *= tpNormalScale;
  tnY.xy *= tpNormalScale;
  tnZ.xy *= tpNormalScale;
  tnX = vec3( tnX.xy + nW.zy, abs( tnX.z ) * nW.x );
  tnY = vec3( tnY.xy + nW.xz, abs( tnY.z ) * nW.y );
  tnZ = vec3( tnZ.xy + nW.xy, abs( tnZ.z ) * nW.z );
  vec3 tpWorldNormal = normalize( tnX.zyx * tpW.x + tnY.xzy * tpW.y + tnZ.xyz * tpW.z );
  normal = normalize( ( viewMatrix * vec4( tpWorldNormal, 0.0 ) ).xyz );
}
`;

const cache = new Map<string, THREE.MeshStandardMaterial>();

export function makeWhiteConcreteMaterial({ vertexColors = false, side = THREE.FrontSide }: WhiteConcreteOptions = {}): THREE.MeshStandardMaterial {
  const key = `${vertexColors}-${side}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const textures = makeWhiteConcrete();
  const material = new THREE.MeshStandardMaterial({
    color: COLOR,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.6,
    vertexColors,
    side,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tpMap = { value: textures.map };
    shader.uniforms.tpNormalMap = { value: textures.normalMap };
    shader.uniforms.tpRoughnessMap = { value: textures.roughnessMap };
    shader.uniforms.tpScale = { value: 1 / TILE_METRES };
    shader.uniforms.tpNormalScale = { value: NORMAL_STRENGTH };
    shader.vertexShader = VERTEX_DECLARATIONS + shader.vertexShader.replace('#include <project_vertex>', VERTEX_BODY);
    shader.fragmentShader =
      FRAGMENT_DECLARATIONS +
      shader.fragmentShader
        .replace('#include <map_fragment>', FRAGMENT_MAP)
        .replace('#include <roughnessmap_fragment>', FRAGMENT_ROUGHNESS)
        .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL);
  };
  material.customProgramCacheKey = () => 'white-concrete';
  cache.set(key, material);
  return material;
}
