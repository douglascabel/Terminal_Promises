import * as THREE from 'three';

/*
 * Architectural glazing, as it looks from inside a hall in daylight.
 *
 * - Clear head-on, reflective at grazing angles: the glass's opacity follows the Fresnel term, so
 *   the apron reads crisply straight ahead and the panes turn into soft mirrors toward the edges.
 * - Reflections are of the surroundings only. Lamps in the hall add no hot spots: real lamps would
 *   show as small, dim images in the glass, but rendered as point lights they bloom into blobs.
 * - No milky film: the glass itself scatters no light, it only tints what passes through slightly
 *   green, as low-iron float glass does, and more so at an angle.
 * - Every pane is a separate sheet: each sits a fraction of a degree off true and reflects a
 *   little more or less, so the reflections break at the mullions as they do in a real curtain wall.
 * - Float glass is never perfectly flat: a faint long-wave roll distorts the reflections, and a
 *   light film of dust catches the light, more of it near the foot of the lower panes.
 */

export interface GlassGrid {
  /** Left edge and width of each bay (between vertical mullions). */
  x0: number;
  bayWidth: number;
  /** Heights of the horizontal transoms, bottom to top. */
  transoms: readonly number[];
}

const FACING_OPACITY = 0.05;
const GRAZING_OPACITY = 0.55;
/** What the glass adds to the view through it (a very dark green, weighted by opacity). */
const BODY_COLOR = new THREE.Color('#0F1A16');

export function makeGlassMaterial(grid: GlassGrid): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: '#000000',
    metalness: 0,
    roughness: 0.02,
    ior: 1.52,
    envMapIntensity: 1.15,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const transomSteps = grid.transoms.map((y) => `step( ${y.toFixed(3)}, vGlassWorld.y )`).join(' + ');
  // Height of the transom below this fragment: the foot of its pane.
  const paneFoot = grid.transoms
    .map((y) => `paneBottom = vGlassWorld.y >= ${y.toFixed(3)} ? ${y.toFixed(3)} : paneBottom;`)
    .join('\n');

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFacingOpacity = { value: FACING_OPACITY };
    shader.uniforms.uGrazingOpacity = { value: GRAZING_OPACITY };
    shader.uniforms.uBody = { value: BODY_COLOR };

    shader.vertexShader =
      'varying vec3 vGlassWorld;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvGlassWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
      );

    shader.fragmentShader =
      /* glsl */ `
varying vec3 vGlassWorld;
uniform float uFacingOpacity;
uniform float uGrazingOpacity;
uniform vec3 uBody;
float glassHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float glassNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( glassHash( i ), glassHash( i + vec2( 1.0, 0.0 ) ), u.x ),
              mix( glassHash( i + vec2( 0.0, 1.0 ) ), glassHash( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
}
` +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `#include <normal_fragment_maps>
vec2 glassPane = vec2( floor( ( vGlassWorld.x - ${grid.x0.toFixed(3)} ) / ${grid.bayWidth.toFixed(3)} ), ${transomSteps} );
float glassH1 = glassHash( glassPane );
float glassH2 = glassHash( glassPane + 17.31 );
float glassH3 = glassHash( glassPane + 41.73 );
{
  // Each pane a fraction of a degree off true, plus the slow roll of float glass.
  vec3 tilt = vec3( glassH1 - 0.5, glassH2 - 0.5, 0.0 ) * 0.045;
  float roll = glassNoise( vec2( vGlassWorld.x * 0.7, vGlassWorld.y * 2.2 ) ) - 0.5;
  tilt.y += roll * 0.018;
  normal = normalize( normal + ( viewMatrix * vec4( tilt, 0.0 ) ).xyz );
}`,
        )
        .replace(
          '#include <lights_fragment_end>',
          /* glsl */ `#include <lights_fragment_end>
// Glass scatters no light of its own, and lamps leave no hot spots: only reflections of the surroundings.
reflectedLight.directDiffuse = vec3( 0.0 );
reflectedLight.indirectDiffuse = vec3( 0.0 );
reflectedLight.directSpecular = vec3( 0.0 );`,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
float glassCos = clamp( abs( dot( normal, normalize( vViewPosition ) ) ), 0.0, 1.0 );
float glassFresnel = pow( 1.0 - glassCos, 5.0 );
// Dust: soft drifts, denser toward the foot of each pane.
float paneBottom = -1000.0;
${paneFoot}
float paneFoot = 1.0 - smoothstep( 0.0, 1.4, vGlassWorld.y - paneBottom );
float dust = smoothstep( 0.5, 0.95, glassNoise( vGlassWorld.xy * 1.1 + 3.7 ) * 0.6 + glassNoise( vGlassWorld.xy * 4.3 ) * 0.4 );
dust = clamp( dust * 0.7 + paneFoot * 0.25, 0.0, 1.0 );
float glassAlpha = mix( uFacingOpacity, uGrazingOpacity, glassFresnel ) + dust * 0.03;
vec3 glassReflection = totalSpecular * ( 0.82 + 0.36 * glassH3 );
// Blending gives colour * alpha + background * (1 - alpha), so divide the reflection by alpha.
gl_FragColor = vec4( glassReflection / glassAlpha + uBody + vec3( 0.55, 0.56, 0.54 ) * dust, glassAlpha );
`,
        );
  };
  material.customProgramCacheKey = () => 'glazing';
  return material;
}
