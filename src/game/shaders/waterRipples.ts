import * as THREE from 'three';

export const MAX_RIPPLES = 10;

export interface WaterRippleUniforms {
  uTime: { value: number };
  uRippleEnabled: { value: number };
  uRipples: { value: THREE.Vector4[] }; // (worldX, worldZ, startTime, intensity)
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uWaterColor: { value: THREE.Color };
  uSkyColor: { value: THREE.Color };
}

/**
 * Interactive Water & Puddle Ripple Simulation Shader
 * Evaluates concentric damped tire-wake waves, dual scrolling FBM ocean wave normals,
 * Fresnel sky reflection, golden sun glitter path, and shoreline foam crests.
 */
export function createWaterRippleSystem(options: {
  sunDir: THREE.Vector3;
  sunColor: string;
  waterColor: string;
  skyColor: string;
  enabled: boolean;
}): {
  puddleMaterial: THREE.MeshPhysicalMaterial;
  oceanMaterial: THREE.ShaderMaterial;
  uniforms: WaterRippleUniforms;
  pushRipple: (x: number, z: number, time: number, intensity: number) => void;
} {
  const ripples: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_RIPPLES; i++) {
    ripples.push(new THREE.Vector4(0, 0, -999, 0));
  }

  let writeIdx = 0;
  let lastEmit = -10;

  const uniforms: WaterRippleUniforms = {
    uTime: { value: 0 },
    uRippleEnabled: { value: options.enabled ? 1.0 : 0.0 },
    uRipples: { value: ripples },
    uSunDir: { value: options.sunDir.clone().normalize() },
    uSunColor: { value: new THREE.Color(options.sunColor) },
    uWaterColor: { value: new THREE.Color(options.waterColor) },
    uSkyColor: { value: new THREE.Color(options.skyColor) },
  };

  function pushRipple(x: number, z: number, time: number, intensity: number): void {
    if (time - lastEmit < 0.065) return;
    lastEmit = time;
    ripples[writeIdx].set(x, z, time, Math.min(1.0, Math.max(0.15, intensity)));
    writeIdx = (writeIdx + 1) % MAX_RIPPLES;
  }

  const puddleMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(options.waterColor).lerp(new THREE.Color('#0f172a'), 0.62),
    metalness: 0.32,
    roughness: 0.025,
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    envMapIntensity: 3.1,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  puddleMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uRippleEnabled = uniforms.uRippleEnabled;
    shader.uniforms.uRipples = uniforms.uRipples;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSunColor = uniforms.uSunColor;
    shader.uniforms.uSkyColor = uniforms.uSkyColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPuddleWorldPos;
        varying vec2 vPuddleUv;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vPuddleUv = uv;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vPuddleWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uRippleEnabled;
        uniform vec4 uRipples[${MAX_RIPPLES}];
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        varying vec3 vPuddleWorldPos;
        varying vec2 vPuddleUv;`
      )
      .replace(
        '#include <opaque_fragment>',
        `vec2 localP = vPuddleUv * 2.0 - 1.0;
        // Organic irregular puddle shoreline shape
        float wobble = sin(atan(localP.y, localP.x) * 5.0 + 1.2) * 0.08 + cos(atan(localP.y, localP.x) * 3.0 - 0.7) * 0.09;
        float radial = length(localP) + wobble;
        float edgeMask = 1.0 - smoothstep(0.42, 0.94, radial);
        if (edgeMask < 0.01) discard;

        vec2 rippleSlope = vec2(0.0);
        float foam = 0.0;
        if (uRippleEnabled > 0.5) {
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rp = uRipples[i];
            float age = uTime - rp.z;
            if (age > 0.0 && age < 3.0 && rp.w > 0.01) {
              vec2 d = vPuddleWorldPos.xz - rp.xy;
              float dist = length(d) + 0.001;
              float front = age * 7.4;
              float ring = exp(-pow(dist - front, 2.0) * 1.4);
              float fade = (1.0 - age / 3.0) * rp.w * exp(-dist * 0.13);
              float wave = sin((dist - front) * 10.0) * ring * fade;
              rippleSlope += (d / dist) * wave * 0.48;
              foam += ring * fade * 0.42;
            }
          }
          rippleSlope.x += sin(vPuddleWorldPos.x * 3.4 + uTime * 2.4) * 0.022 + cos(vPuddleWorldPos.z * 5.2 - uTime * 1.7) * 0.012;
          rippleSlope.y += cos(vPuddleWorldPos.z * 2.9 - uTime * 2.0) * 0.022 + sin(vPuddleWorldPos.x * 4.7 + uTime * 1.4) * 0.012;
        }

        vec3 Nw = normalize(vec3(-rippleSlope.x, 1.0, -rippleSlope.y));
        vec3 Vw = normalize(cameraPosition - vPuddleWorldPos);
        vec3 Rw = reflect(-Vw, Nw);
        float fresnel = 0.08 + 0.92 * pow(1.0 - max(0.0, dot(Nw, Vw)), 3.2);
        vec3 H = normalize(uSunDir + Vw);
        float specSharp = pow(max(0.0, dot(Nw, H)), 320.0) * 4.2;
        float specBroad = pow(max(0.0, dot(Nw, H)), 28.0) * 0.55;
        float skyReflMix = clamp(smoothstep(0.0, 0.35, Rw.y), 0.0, 1.0);
        vec3 reflTint = mix(uSunColor * 0.85, uSkyColor * 1.25, skyReflMix);
        outgoingLight = mix(outgoingLight * 0.52, reflTint, fresnel * 0.65)
          + uSunColor * (specSharp + specBroad)
          + vec3(0.92, 0.97, 1.0) * foam * 0.55;
        float finalAlpha = clamp((0.46 + fresnel * 0.48 + foam * 0.28) * edgeMask, 0.0, 0.96);
        gl_FragColor = vec4(outgoingLight, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>`
      );
  };
  puddleMaterial.customProgramCacheKey = () => 'apex-puddle-ripple-v3';

  const oceanMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: uniforms.uTime,
      uSunDir: uniforms.uSunDir,
      uSunColor: uniforms.uSunColor,
      uWaterColor: uniforms.uWaterColor,
      uSkyColor: uniforms.uSkyColor,
      uRippleEnabled: uniforms.uRippleEnabled,
    },
    vertexShader: `
      uniform float uTime;
      uniform float uRippleEnabled;
      varying vec3 vWorldPos;
      varying float vCrest;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float wave = 0.0;
        if (uRippleEnabled > 0.5) {
          float wA = sin(wp.x * 0.045 + uTime * 1.35 + wp.z * 0.018);
          float wB = cos(wp.z * 0.052 - uTime * 1.05 + wp.x * 0.025);
          float wC = sin((wp.x - wp.z) * 0.095 + uTime * 2.0) * 0.35;
          wave = (wA * 0.42 + wB * 0.36 + wC * 0.25);
          wp.y += wave;
        }
        vCrest = wave;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uWaterColor;
      uniform vec3 uSkyColor;
      varying vec3 vWorldPos;
      varying float vCrest;

      float waveHeight(vec2 p, float t) {
        float a = sin(p.x * 0.14 + t * 1.65) * 0.5;
        float b = cos(p.y * 0.17 - t * 1.32) * 0.45;
        float c = sin((p.x + p.y) * 0.32 + t * 2.2) * 0.28;
        float d = cos((p.x * 0.65 - p.y * 0.45) + t * 2.8) * 0.18;
        return a + b + c + d;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float e = 0.45;
        float hC = waveHeight(p, uTime);
        float hX = waveHeight(p + vec2(e, 0.0), uTime);
        float hZ = waveHeight(p + vec2(0.0, e), uTime);
        vec3 N = normalize(vec3((hC - hX) * 0.55, 1.0, (hC - hZ) * 0.55));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotv = max(0.0, dot(N, V));
        float fresnel = pow(1.0 - ndotv, 3.8);

        // Deep-to-shallow sapphire/turquoise shift on wave crests
        vec3 deepCol = uWaterColor * 0.62;
        vec3 shallowCol = mix(uWaterColor, vec3(0.14, 0.80, 0.88), 0.55);
        vec3 baseWater = mix(deepCol, shallowCol, clamp(vCrest * 0.72 + 0.42, 0.0, 1.0));
        vec3 col = mix(baseWater, uSkyColor * 1.12, clamp(fresnel * 0.92, 0.14, 0.92));

        // Dual sun specular glitter path (broad sheen + razor glint)
        vec3 H = normalize(uSunDir + V);
        float sheen = pow(max(0.0, dot(N, H)), 24.0) * 0.48;
        float glint = pow(max(0.0, dot(N, H)), 220.0) * 4.4;
        col += uSunColor * (sheen + glint);

        // Rolling white foam crests & cellular sea froth along wave peaks
        float froth = sin(p.x * 0.55 + uTime * 1.9) * cos(p.y * 0.62 - uTime * 1.6);
        float foam = smoothstep(0.45, 0.92, vCrest + hC * 0.34 + froth * 0.22);
        col = mix(col, vec3(0.95, 0.98, 1.0), foam * 0.38);

        float distFade = exp(-length(cameraPosition - vWorldPos) * 0.00145);
        col = mix(uSkyColor * 0.92, col, distFade);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { puddleMaterial, oceanMaterial, uniforms, pushRipple };
}
