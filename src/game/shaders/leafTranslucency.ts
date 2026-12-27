import * as THREE from 'three';

export interface LeafShaderUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uBacklitColor: { value: THREE.Color };
  uTranslucencyEnabled: { value: number };
  uWindStrength: { value: number };
}

/**
 * Leaf Translucency & Wind Sway Shader
 * Extends MeshStandardMaterial for instanced foliage canopies with backlit
 * subsurface light transmission, wrap diffuse shading, and gentle vertex wind sway.
 */
export function createLeafTranslucencyMaterial(options: {
  baseColor: string;
  backlitColor: string;
  sunDir: THREE.Vector3;
  enabled: boolean;
  leafMap?: THREE.Texture;
}): { material: THREE.MeshStandardMaterial; uniforms: LeafShaderUniforms } {
  const uniforms: LeafShaderUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: options.sunDir.clone().normalize() },
    uBacklitColor: { value: new THREE.Color(options.backlitColor) },
    uTranslucencyEnabled: { value: options.enabled ? 1.0 : 0.0 },
    uWindStrength: { value: 0.22 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: options.leafMap ?? null,
    roughness: 0.72,
    metalness: 0.02,
    alphaTest: options.leafMap ? 0.38 : 0.0,
    side: THREE.DoubleSide,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uBacklitColor = uniforms.uBacklitColor;
    shader.uniforms.uTranslucencyEnabled = uniforms.uTranslucencyEnabled;
    shader.uniforms.uWindStrength = uniforms.uWindStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float heightMask = clamp((transformed.y + 0.5) * 0.45, 0.0, 1.0);
        float phase = uTime * 1.6 + position.x * 1.3 + position.z * 0.9;
        #ifdef USE_INSTANCING
          phase += instanceMatrix[3].x * 0.14 + instanceMatrix[3].z * 0.11;
        #endif
        transformed.x += sin(phase) * uWindStrength * heightMask;
        transformed.z += cos(phase * 0.85) * uWindStrength * 0.7 * heightMask;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 lwPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          lwPos = instanceMatrix * lwPos;
        #endif
        vLeafWorldPos = (modelMatrix * lwPos).xyz;
        vec3 lwNorm = objectNormal;
        #ifdef USE_INSTANCING
          lwNorm = mat3(instanceMatrix) * lwNorm;
        #endif
        vLeafWorldNormal = normalize(mat3(modelMatrix) * lwNorm);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uBacklitColor;
        uniform float uTranslucencyEnabled;
        varying vec3 vLeafWorldPos;
        varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uTranslucencyEnabled > 0.5) {
          vec3 Vw = normalize(cameraPosition - vLeafWorldPos);
          vec3 Nw = normalize(vLeafWorldNormal);
          // Dual-lobe backlit subsurface scattering when looking toward sun through foliage
          vec3 backLightDir = normalize(uSunDir + Nw * 0.35);
          float sssCore = pow(clamp(dot(Vw, -backLightDir), 0.0, 1.0), 2.4);
          float sssEdge = pow(1.0 - max(0.0, dot(Nw, Vw)), 2.8) * max(0.0, dot(Vw, -uSunDir));
          float wrap = clamp((dot(Nw, uSunDir) + 0.52) / 1.52, 0.0, 1.0);
          float thickness = smoothstep(-0.35, 0.85, Nw.y);
          vec3 chlorophyll = mix(uBacklitColor, vec3(1.0, 0.95, 0.55), 0.25);
          vec3 transmitted = chlorophyll * diffuseColor.rgb * (sssCore * 1.55 + sssEdge * 0.95 + wrap * 0.34 * thickness);
          outgoingLight += transmitted * 0.92;
        }
        #include <opaque_fragment>`
      );
  };

  material.customProgramCacheKey = () => 'apex-leaf-translucency-v2';
  return { material, uniforms };
}
