import * as THREE from 'three';

export interface VolumetricShaftUniforms {
  uColor: { value: THREE.Color };
  uOpacity: { value: number };
  uTime: { value: number };
  uEnabled: { value: number };
  uFalloff: { value: number };
}

/**
 * Soft Volumetric Light-Shaft ShaderMaterial for open-ended cones (floodlights,
 * lighthouse beacons, and headlight dust beams). Fades smoothly at grazing angles
 * (Fresnel edge feathering) and down the beam axis with gentle atmospheric haze drift.
 */
export function createVolumetricShaftMaterial(options: {
  color: string;
  opacity?: number;
  falloff?: number;
  enabled?: boolean;
}): { material: THREE.ShaderMaterial; uniforms: VolumetricShaftUniforms } {
  const uniforms: VolumetricShaftUniforms = {
    uColor: { value: new THREE.Color(options.color) },
    uOpacity: { value: options.opacity ?? 0.22 },
    uTime: { value: 0 },
    uEnabled: { value: options.enabled === false ? 0.0 : 1.0 },
    uFalloff: { value: options.falloff ?? 2.2 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: uniforms.uColor,
      uOpacity: uniforms.uOpacity,
      uTime: uniforms.uTime,
      uEnabled: uniforms.uEnabled,
      uFalloff: uniforms.uFalloff,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 localPos = vec4(position, 1.0);
        vec3 localNormal = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNormal = mat3(instanceMatrix) * localNormal;
        #endif
        vec4 worldPos = modelMatrix * localPos;
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * localNormal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      uniform float uEnabled;
      uniform float uFalloff;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vWorldPos;

      void main() {
        if (uEnabled < 0.01) discard;
        // Cone UV.y = 1 at apex, 0 at wide open base
        float axial = pow(clamp(vUv.y, 0.0, 1.0), uFalloff);
        float tipSoft = smoothstep(1.0, 0.88, vUv.y);
        float baseFade = smoothstep(0.0, 0.35, vUv.y);

        // Fresnel edge feathering eliminates hard polygon silhouettes
        vec3 V = normalize(vViewPos);
        vec3 N = normalize(vNormalView);
        float edge = pow(abs(dot(N, V)), 1.65);

        // Subtle drifting mist/dust density modulation
        float dust = 0.84 + 0.16 * sin(vWorldPos.y * 0.45 - uTime * 0.65 + vWorldPos.x * 0.25)
          * cos(vWorldPos.z * 0.28 + uTime * 0.42);

        float alpha = (axial * 0.85 + 0.15) * baseFade * tipSoft * edge * dust * uOpacity * uEnabled;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(uColor * (1.0 + axial * 0.45), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  return { material, uniforms };
}
