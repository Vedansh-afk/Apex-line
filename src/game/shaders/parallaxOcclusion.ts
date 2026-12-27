import * as THREE from 'three';

export interface PomUniforms {
  uHeightMap: { value: THREE.Texture };
  uPomScale: { value: number };
  uPomEnabled: { value: number };
  uWetness: { value: number };
}

/**
 * Parallax Occlusion Mapping (POM) Asphalt Shader
 * Ray-marches a procedural heightfield along view vector in tangent/world XZ space
 * so road aggregate, micro-cracks, and wet surface reflections exhibit real depth.
 */
export function createPomAsphaltMaterial(options: {
  albedoMap: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  heightMap: THREE.Texture;
  wetness: number;
  enabled: boolean;
  isSoftwareGl: boolean;
}): { material: THREE.MeshStandardMaterial; uniforms: PomUniforms } {
  const uniforms: PomUniforms = {
    uHeightMap: { value: options.heightMap },
    uPomScale: { value: 0.032 },
    uPomEnabled: { value: options.enabled ? 1.0 : 0.0 },
    uWetness: { value: options.wetness },
  };

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#686d76'),
    map: options.albedoMap,
    normalMap: options.normalMap,
    normalScale: new THREE.Vector2(0.58, 0.58),
    roughnessMap: options.roughnessMap,
    roughness: Math.max(0.28, 0.92 - options.wetness * 0.42),
    metalness: 0.03 + options.wetness * 0.14,
    envMapIntensity: 0.24 + options.wetness * 0.52,
  });

  const steps = options.isSoftwareGl ? 3 : 8;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHeightMap = uniforms.uHeightMap;
    shader.uniforms.uPomScale = uniforms.uPomScale;
    shader.uniforms.uPomEnabled = uniforms.uPomEnabled;
    shader.uniforms.uWetness = uniforms.uWetness;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vPomUv;
        varying vec3 vPomWorldPos;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vPomUv = uv;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vPomWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uHeightMap;
        uniform float uPomScale;
        uniform float uPomEnabled;
        uniform float uWetness;
        varying vec2 vPomUv;
        varying vec3 vPomWorldPos;

        float roadHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 41.2);
          return fract(p.x * p.y);
        }

        float roadNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(roadHash(i), roadHash(i + vec2(1.0, 0.0)), f.x),
            mix(roadHash(i + vec2(0.0, 1.0)), roadHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        vec2 parallaxOcclude(vec2 uv, vec3 viewDir) {
          const float numLayers = ${steps}.0;
          float layerDepth = 1.0 / numLayers;
          float currentLayerDepth = 0.0;
          vec2 P = viewDir.xz * uPomScale / max(abs(viewDir.y), 0.25);
          vec2 deltaUv = P / numLayers;
          vec2 currentUv = uv;
          float currentDepth = 1.0 - texture2D(uHeightMap, currentUv).r;
          for (int i = 0; i < ${steps}; i++) {
            if (currentLayerDepth >= currentDepth) break;
            currentUv -= deltaUv;
            currentDepth = 1.0 - texture2D(uHeightMap, currentUv).r;
            currentLayerDepth += layerDepth;
          }
          // Linear interpolation refinement
          vec2 prevUv = currentUv + deltaUv;
          float afterDepth = currentDepth - currentLayerDepth;
          float beforeDepth = (1.0 - texture2D(uHeightMap, prevUv).r) - currentLayerDepth + layerDepth;
          float weight = clamp(afterDepth / max(afterDepth - beforeDepth, 0.0001), 0.0, 1.0);
          return mix(currentUv, prevUv, weight);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 pomCoord = vMapUv;
          if (uPomEnabled > 0.5) {
            vec3 worldV = normalize(cameraPosition - vPomWorldPos);
            float distFade = clamp(1.0 - length(cameraPosition - vPomWorldPos) / 85.0, 0.0, 1.0);
            if (distFade > 0.02) {
              vec2 shifted = parallaxOcclude(vMapUv, worldV);
              pomCoord = mix(vMapUv, shifted, distFade);
            }
          }
          vec4 sampledDiffuseColor = texture2D(map, pomCoord);
          float cavity = texture2D(uHeightMap, pomCoord).r;

          // Macro weathered tar & organic wet sheen puddles across world XZ
          float wNoise1 = roadNoise(vPomWorldPos.xz * 0.065);
          float wNoise2 = roadNoise(vPomWorldPos.xz * 0.16 + 7.3);
          float dampStrength = smoothstep(0.18, 0.82, uWetness);
          float patchWet = smoothstep(0.76 - uWetness * 0.42, 0.94 - uWetness * 0.34, wNoise1 * 0.7 + wNoise2 * 0.3) * dampStrength;

          // Rubberized racing groove wear bands + fine aggregate speckle
          float groove = smoothstep(0.18, 0.36, vPomUv.x) * (1.0 - smoothstep(0.36, 0.44, vPomUv.x))
                       + smoothstep(0.56, 0.64, vPomUv.x) * (1.0 - smoothstep(0.64, 0.82, vPomUv.x));
          float speckle = (roadHash(floor(vPomWorldPos.xz * 14.0)) - 0.5) * 0.07;
          sampledDiffuseColor.rgb *= mix(1.0 + speckle, 0.64 + speckle * 0.5, groove * 0.58);

          // Subtle roadside dust & grime along track edges
          float edgeWear = smoothstep(0.08, 0.0, min(vPomUv.x, 1.0 - vPomUv.x));
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, sampledDiffuseColor.rgb * vec3(1.10, 1.04, 0.92), edgeWear * 0.38);

          // Wet asphalt pools visibly darker in low micro-cavities and damp patches
          float wetPool = clamp(smoothstep(0.48, 0.14, cavity) * uWetness * 0.72 + patchWet * 0.62, 0.0, 1.0);
          sampledDiffuseColor.rgb *= (1.0 - wetPool * 0.44);
          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float hRough = texture2D(uHeightMap, vMapUv).r;
        float rp1 = roadNoise(vPomWorldPos.xz * 0.065);
        float rp2 = roadNoise(vPomWorldPos.xz * 0.16 + 7.3);
        float dampR = smoothstep(0.18, 0.82, uWetness);
        float macroPuddle = smoothstep(0.76 - uWetness * 0.42, 0.94 - uWetness * 0.34, rp1 * 0.7 + rp2 * 0.3) * dampR;
        float wetSmooth = clamp(smoothstep(0.44, 0.14, hRough) * uWetness * 0.55 + macroPuddle * 0.92, 0.0, 1.0);
        // Glossy mirror-like specular sheen strictly on wet puddle ribbons, coarse dark mineral elsewhere
        roughnessFactor = clamp(mix(0.88, 0.11, wetSmooth * 0.86), 0.10, 0.96);`
      )
      .replace(
        '#include <opaque_fragment>',
        `// Grazing Fresnel sky reflection sheen over damp weathered asphalt & wet ribbons
        {
          vec3 Nroad = normalize(vec3(0.0, 1.0, 0.0));
          vec3 Vroad = normalize(cameraPosition - vPomWorldPos);
          float rpA = roadNoise(vPomWorldPos.xz * 0.065);
          float rpB = roadNoise(vPomWorldPos.xz * 0.16 + 7.3);
          float dampF = smoothstep(0.18, 0.82, uWetness);
          float puddleFilm = smoothstep(0.76 - uWetness * 0.42, 0.94 - uWetness * 0.34, rpA * 0.7 + rpB * 0.3) * dampF;
          float fRoad = pow(1.0 - max(0.0, dot(Nroad, Vroad)), 5.0);
          outgoingLight += vec3(0.95, 0.84, 0.72) * fRoad * (puddleFilm * 0.16 + dampF * 0.032 + 0.004);
        }
        #include <opaque_fragment>`
      );
  };

  material.customProgramCacheKey = () => `apex-pom-asphalt-v4-${steps}`;
  return { material, uniforms };
}
