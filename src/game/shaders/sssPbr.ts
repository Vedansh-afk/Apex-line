import * as THREE from 'three';

export interface SssPbrUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSssColor: { value: THREE.Color };
  uSssStrength: { value: number };
  uWrap: { value: number };
  uFresnelStrength: { value: number };
  uSssEnabled: { value: number };
}

/**
 * Physically-Inspired Subsurface Scattering (SSS) & PBR Micro-Sheen Enhancer
 * Injects wrap diffuse lighting, backlit subsurface light transmission, Schlick Fresnel
 * grazing sheen, and subtle procedural micro-surface variation into MeshStandardMaterial
 * (or MeshPhysicalMaterial) without replacing Three.js PBR shadow/IBL/normal maps.
 */
export function applySubsurfacePbr(
  material: THREE.MeshStandardMaterial,
  options: {
    sunDir: THREE.Vector3;
    sssColor: string;
    sssStrength: number;
    wrap?: number;
    fresnelStrength?: number;
    cacheKey: string;
    enabled?: boolean;
  }
): SssPbrUniforms {
  const uniforms: SssPbrUniforms = {
    uSunDir: { value: options.sunDir.clone().normalize() },
    uSssColor: { value: new THREE.Color(options.sssColor) },
    uSssStrength: { value: options.sssStrength },
    uWrap: { value: options.wrap ?? 0.42 },
    uFresnelStrength: { value: options.fresnelStrength ?? 0.22 },
    uSssEnabled: { value: options.enabled === false ? 0.0 : 1.0 },
  };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSssColor = uniforms.uSssColor;
    shader.uniforms.uSssStrength = uniforms.uSssStrength;
    shader.uniforms.uWrap = uniforms.uWrap;
    shader.uniforms.uFresnelStrength = uniforms.uFresnelStrength;
    shader.uniforms.uSssEnabled = uniforms.uSssEnabled;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSssWorldPos;
        varying vec3 vSssWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 sssWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          sssWp = instanceMatrix * sssWp;
        #endif
        vSssWorldPos = (modelMatrix * sssWp).xyz;
        vec3 sssWn = objectNormal;
        #ifdef USE_INSTANCING
          sssWn = mat3(instanceMatrix) * sssWn;
        #endif
        vSssWorldNormal = normalize(mat3(modelMatrix) * sssWn);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSssColor;
        uniform float uSssStrength;
        uniform float uWrap;
        uniform float uFresnelStrength;
        uniform float uSssEnabled;
        varying vec3 vSssWorldPos;
        varying vec3 vSssWorldNormal;`
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uSssEnabled > 0.5) {
          vec3 Nsss = normalize(vSssWorldNormal);
          vec3 Vsss = normalize(cameraPosition - vSssWorldPos);
          vec3 Lsss = normalize(uSunDir);

          // Wrap diffuse terminator softening (gives wax/snow/stucco/sandstone depth)
          float ndl = dot(Nsss, Lsss);
          float wrapDiff = clamp((ndl + uWrap) / (1.0 + uWrap), 0.0, 1.0);
          float rawDiff = max(0.0, ndl);
          float wrapFill = max(0.0, wrapDiff - rawDiff);

          // Dual-lobe backlit subsurface scatter (light penetrating ridges & thin edges)
          vec3 scatterDir = normalize(Lsss + Nsss * 0.45);
          float backScatter = pow(clamp(dot(Vsss, -scatterDir), 0.0, 1.0), 2.6);

          // Grazing Schlick Fresnel rim catch (captures sky & horizon light bounce)
          float fresnel = pow(1.0 - max(0.0, dot(Nsss, Vsss)), 3.2);

          // High-frequency spatial micro-roughness breakup so broad surfaces feel organic
          float micro = 0.86 + 0.28 * sin(vSssWorldPos.x * 1.37 + vSssWorldPos.z * 1.91) * cos(vSssWorldPos.y * 2.13);

          vec3 sssLight = uSssColor * diffuseColor.rgb * (wrapFill * 0.82 + backScatter * 1.48) * uSssStrength * micro;
          vec3 rimGlow = mix(uSssColor, vec3(1.0, 0.96, 0.90), 0.35) * fresnel * uFresnelStrength * (0.4 + 0.6 * wrapDiff);
          outgoingLight += sssLight + rimGlow;
        }
        #include <opaque_fragment>`
      );
  };

  material.customProgramCacheKey = () => `apex-sss-pbr-${options.cacheKey}`;
  return uniforms;
}
