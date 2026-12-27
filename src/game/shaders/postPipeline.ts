import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export interface PostPipelineHandle {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  resize: (width: number, height: number) => void;
  updateUniforms: (params: {
    time: number;
    sunScreen: THREE.Vector2;
    sunVisible: number;
    sunColor: string;
    fogColor: string;
    fogDensity: number;
    godRayStrength: number;
    heatHazeStrength: number;
    exhaustScreen: THREE.Vector2;
    exhaustActive: number;
    motionBlurStrength: number;
    velocityDir: THREE.Vector2;
    carScreenPos: THREE.Vector2;
    carSpeedNorm: number;
    ssrStrength: number;
    aoStrength: number;
    cameraNear: number;
    cameraFar: number;
    projectionMatrix: THREE.Matrix4;
    inverseProjectionMatrix: THREE.Matrix4;
    sunViewDir: THREE.Vector3;
    gradeShadows: string;
    gradeHighlights: string;
    gradeContrast: number;
    gradeSaturation: number;
    highlightRolloff?: number;
    atmosphereEnabled?: boolean;
    rayleighColor?: string;
    mieG?: number;
    aerialStrength?: number;
  }) => void;
  dispose: () => void;
}

/**
 * Single-pass linear HDR scene capture with attached hardware DepthTexture.
 * Feeds both color and real depth into the unified SSR / SSAO / Volumetric Fog /
 * God Rays / Heat Haze / Motion Blur shader without read-write target hazards.
 */
class PhotorealScenePass extends Pass {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  rt: THREE.WebGLRenderTarget;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    targetType: THREE.TextureDataType
  ) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
    this.clear = true;

    const depthTexture = new THREE.DepthTexture(Math.max(1, width), Math.max(1, height));
    depthTexture.type = THREE.UnsignedIntType;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;

    this.rt = new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
      type: targetType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      depthTexture,
    });
  }

  override setSize(width: number, height: number): void {
    this.rt.setSize(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
  }

  override render(renderer: THREE.WebGLRenderer): void {
    const oldTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(oldTarget);
  }

  override dispose(): void {
    this.rt.depthTexture?.dispose();
    this.rt.dispose();
  }
}

const ApexPhotorealShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uCameraNear: { value: 0.3 },
    uCameraFar: { value: 1400.0 },
    uProjMatrix: { value: new THREE.Matrix4() },
    uInvProjMatrix: { value: new THREE.Matrix4() },
    uTime: { value: 0 },
    uSunScreen: { value: new THREE.Vector2(0.7, 0.78) },
    uSunViewDir: { value: new THREE.Vector3(0.5, 0.3, -0.8) },
    uSunVisible: { value: 1.0 },
    uSunColor: { value: new THREE.Color('#ffc882') },
    uFogColor: { value: new THREE.Color('#e5b98e') },
    uFogDensity: { value: 0.00175 },
    uGodRayStrength: { value: 0.85 },
    uHeatHazeStrength: { value: 0.3 },
    uExhaustScreen: { value: new THREE.Vector2(0.5, 0.32) },
    uExhaustActive: { value: 0.4 },
    uMotionBlurStrength: { value: 0.5 },
    uVelocityDir: { value: new THREE.Vector2(0.0, 0.08) },
    uCarScreenPos: { value: new THREE.Vector2(0.5, 0.36) },
    uCarSpeedNorm: { value: 0.0 },
    uSsrStrength: { value: 0.55 },
    uAoStrength: { value: 0.55 },
    uGradeShadows: { value: new THREE.Color('#0c1428') },
    uGradeHighlights: { value: new THREE.Color('#ffd8a8') },
    uGradeContrast: { value: 1.08 },
    uGradeSaturation: { value: 1.18 },
    uHighlightRolloff: { value: 0.22 },
    uMobileQuality: { value: 0.0 },
    uAtmosphereEnabled: { value: 1.0 },
    uRayleighColor: { value: new THREE.Color('#4c94f5') },
    uMieG: { value: 0.78 },
    uAerialStrength: { value: 0.42 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    #include <packing>
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform mat4 uProjMatrix;
    uniform mat4 uInvProjMatrix;
    uniform float uTime;
    uniform vec2 uSunScreen;
    uniform vec3 uSunViewDir;
    uniform float uSunVisible;
    uniform vec3 uSunColor;
    uniform vec3 uFogColor;
    uniform float uFogDensity;
    uniform float uGodRayStrength;
    uniform float uHeatHazeStrength;
    uniform vec2 uExhaustScreen;
    uniform float uExhaustActive;
    uniform float uMotionBlurStrength;
    uniform vec2 uVelocityDir;
    uniform vec2 uCarScreenPos;
    uniform float uCarSpeedNorm;
    uniform float uSsrStrength;
    uniform float uAoStrength;
    uniform vec3 uGradeShadows;
    uniform vec3 uGradeHighlights;
    uniform float uGradeContrast;
    uniform float uGradeSaturation;
    uniform float uHighlightRolloff;
    uniform float uMobileQuality;
    uniform float uAtmosphereEnabled;
    uniform vec3 uRayleighColor;
    uniform float uMieG;
    uniform float uAerialStrength;
    varying vec2 vUv;

    float getViewZ(vec2 uv) {
      float fragCoordZ = texture2D(tDepth, clamp(uv, 0.001, 0.999)).x;
      return perspectiveDepthToViewZ(fragCoordZ, uCameraNear, uCameraFar);
    }

    vec3 getViewPos(vec2 uv, float rawDepth) {
      vec4 clip = vec4(uv * 2.0 - 1.0, rawDepth * 2.0 - 1.0, 1.0);
      vec4 vp = uInvProjMatrix * clip;
      return vp.xyz / max(vp.w, 0.0001);
    }

    vec3 reconstructViewNormal(vec2 uv, vec3 viewPos) {
      vec2 texel = 1.0 / uResolution;
      float dR = texture2D(tDepth, clamp(uv + vec2(texel.x, 0.0), 0.001, 0.999)).x;
      float dL = texture2D(tDepth, clamp(uv - vec2(texel.x, 0.0), 0.001, 0.999)).x;
      float dU = texture2D(tDepth, clamp(uv + vec2(0.0, texel.y), 0.001, 0.999)).x;
      float dD = texture2D(tDepth, clamp(uv - vec2(0.0, texel.y), 0.001, 0.999)).x;

      vec3 pR = getViewPos(uv + vec2(texel.x, 0.0), dR);
      vec3 pL = getViewPos(uv - vec2(texel.x, 0.0), dL);
      vec3 pU = getViewPos(uv + vec2(0.0, texel.y), dU);
      vec3 pD = getViewPos(uv - vec2(0.0, texel.y), dD);

      vec3 dx = (abs(pR.z - viewPos.z) < abs(pL.z - viewPos.z)) ? (pR - viewPos) : (viewPos - pL);
      vec3 dy = (abs(pU.z - viewPos.z) < abs(pD.z - viewPos.z)) ? (pU - viewPos) : (viewPos - pD);
      return normalize(cross(dx, dy));
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 uv = vUv;

      // 1. Heat Haze Distortion (strictly localized to exhaust plume so the world stays razor-sharp)
      if (uHeatHazeStrength > 0.01) {
        vec2 dEx = (uv - uExhaustScreen) * vec2(1.0, 1.35);
        float plume = exp(-dot(dEx, dEx) * 42.0) * uExhaustActive;
        float waveX = sin(uv.y * 85.0 - uTime * 11.0 + uv.x * 24.0);
        float waveY = cos(uv.x * 64.0 + uTime * 8.5 - uv.y * 18.0);
        vec2 distort = vec2(waveX, waveY * 0.5) * (plume * 0.0045) * uHeatHazeStrength;
        uv = clamp(uv + distort, 0.001, 0.999);
      }

      float rawDepth = texture2D(tDepth, uv).x;
      float viewDist = -perspectiveDepthToViewZ(rawDepth, uCameraNear, uCameraFar);
      bool isSky = rawDepth >= 0.9994 || viewDist > uCameraFar * 0.92;

      vec4 baseCol = texture2D(tDiffuse, uv);
      vec3 color = baseCol.rgb;

      if (!isSky) {
        vec3 viewPos = getViewPos(uv, rawDepth);
        vec3 viewN = reconstructViewNormal(uv, viewPos);
        vec3 viewDir = normalize(-viewPos);

        // 2. Dual-Ring Screen-Space Ambient Occlusion (SSAO) — crisp contact seams, wheel wells & crevice bounce
        if (uAoStrength > 0.01 && viewDist < 135.0) {
          float ao = 0.0;
          float noise = hash12(gl_FragCoord.xy) * 6.28318;
          float aspect = uResolution.x / uResolution.y;
          float baseR = clamp(0.56 / max(viewDist * 0.06, 0.55), 0.006, 0.032);
          float distFade = 1.0 - smoothstep(48.0, 132.0, viewDist);
          int aoSteps = uMobileQuality > 0.5 ? 4 : 10;
          for (int i = 0; i < 10; i++) {
            if (i >= aoSteps) break;
            float ring = (uMobileQuality > 0.5) ? (0.45 + float(i) * 0.25) : ((i < 5) ? 0.36 : 1.0);
            float ang = noise + float(i) * (6.28318 / float(aoSteps)) + ((i >= 5) ? 0.48 : 0.0);
            float r = baseR * ring * (0.78 + 0.36 * fract(float(i) * 0.618));
            vec2 sUv = clamp(uv + vec2(cos(ang), sin(ang) * aspect) * r, 0.001, 0.999);
            float sRaw = texture2D(tDepth, sUv).x;
            vec3 sPos = getViewPos(sUv, sRaw);
            vec3 diff = sPos - viewPos;
            float dLen = length(diff);
            float rangeCheck = smoothstep(0.0, 1.0, 1.35 / max(dLen, 0.05));
            float hemi = max(0.0, dot(viewN, diff / max(dLen, 0.001)) - 0.04);
            ao += smoothstep(0.02, 0.38, hemi) * smoothstep(2.4, 0.08, dLen) * rangeCheck;
          }
          float aoFactor = 1.0 - clamp((ao / float(aoSteps)) * uAoStrength * distFade * 1.15, 0.0, 0.56);
          color *= aoFactor;
        }

        // 3. Depth-Aware Screen-Space Reflections (SSR) for wet road, puddles & glossy paintwork
        if (uSsrStrength > 0.01 && viewDist < 185.0) {
          float upMask = smoothstep(0.28, 0.85, abs(viewN.y));
          float fresnel = pow(1.0 - max(0.0, dot(viewN, viewDir)), 3.0);
          float ssrMask = upMask * fresnel * (1.0 - smoothstep(95.0, 185.0, viewDist));
          if (ssrMask > 0.025) {
            vec3 reflDir = normalize(reflect(-viewDir, viewN));
            vec3 marchPos = viewPos + viewN * 0.08;
            vec3 hitCol = vec3(0.0);
            float hitWeight = 0.0;
            int ssrSteps = uMobileQuality > 0.5 ? 6 : 12;
            float stepSize = uMobileQuality > 0.5 ? 1.8 : 1.1;
            for (int i = 0; i < 12; i++) {
              if (i >= ssrSteps) break;
              marchPos += reflDir * stepSize;
              stepSize *= uMobileQuality > 0.5 ? 1.48 : 1.32;
              vec4 clip = uProjMatrix * vec4(marchPos, 1.0);
              if (clip.w <= 0.01) break;
              vec2 rUv = (clip.xy / clip.w) * 0.5 + 0.5;
              if (rUv.x < 0.01 || rUv.x > 0.99 || rUv.y < 0.01 || rUv.y > 0.99) break;
              float sampleZ = -getViewZ(rUv);
              float rayZ = -marchPos.z;
              float thickness = max(0.65, stepSize * 0.72);
              if (rayZ > sampleZ + 0.05 && rayZ < sampleZ + thickness) {
                float edgeFade = smoothstep(0.0, 0.14, min(min(rUv.x, 1.0 - rUv.x), min(rUv.y, 1.0 - rUv.y)));
                hitCol = texture2D(tDiffuse, rUv).rgb;
                hitWeight = edgeFade * (1.0 - float(i) / (float(ssrSteps) + 2.0));
                break;
              }
            }
            if (hitWeight > 0.01) {
              vec3 reflCapped = min(hitCol, vec3(1.95));
              float roadLuma = dot(color, vec3(0.299, 0.587, 0.114));
              float wetBoost = mix(1.18, 0.45, smoothstep(0.08, 0.62, roadLuma));
              color = mix(color, reflCapped, clamp(hitWeight * ssrMask * wetBoost * uSsrStrength, 0.0, 0.48));
            }
          }
        }

        // 4. Physically-Based Rayleigh Extinction & Henyey-Greenstein Mie Aerial Perspective
        if (uAtmosphereEnabled > 0.5) {
          float valleyMist = clamp(1.0 - smoothstep(-8.0, 36.0, viewPos.y), 0.2, 1.0);
          float optDepth = viewDist * uFogDensity * mix(0.62, 1.24, valleyMist);
          // Wavelength-dependent Rayleigh extinction: warm reds survive farther than short blues
          vec3 betaExt = mix(vec3(0.55, 0.92, 1.52), vec3(1.0), 0.35);
          vec3 transmittance = exp(-optDepth * betaExt * 0.72);
          float cosTheta = dot(normalize(viewPos), normalize(uSunViewDir));
          // Rayleigh phase (broad sky-blue ambient scatter)
          float rPhase = 0.05968 * (1.0 + cosTheta * cosTheta);
          // Henyey-Greenstein Mie forward phase (tight golden solar scatter through haze)
          float g = clamp(uMieG, 0.0, 0.92);
          float g2 = g * g;
          float mPhase = (1.0 - g2) / (12.56637 * pow(max(0.001, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
          vec3 rayleighIn = mix(uFogColor, uRayleighColor * 1.15, 0.38) * (0.72 + rPhase * 2.1);
          vec3 mieIn = uSunColor * clamp(mPhase * 0.78, 0.0, 1.65) * (0.28 + 0.72 * uSunVisible);
          vec3 inScatter = rayleighIn + mieIn;
          vec3 aerialAmt = clamp((1.0 - transmittance) * uAerialStrength, 0.0, 0.62);
          color = mix(color, inScatter, aerialAmt);
        } else {
          float fogAmt = 1.0 - exp(-viewDist * uFogDensity);
          color = mix(color, uFogColor, clamp(fogAmt * 0.26, 0.0, 0.36));
        }
      }

      // 5. Radial Speed Motion Blur (keeps hero car crisp while streaking track edges)
      if (uMotionBlurStrength > 0.01 && uCarSpeedNorm > 0.14) {
        vec2 fromCar = uv - uCarScreenPos;
        float distFromCar = length(fromCar);
        float radialMask = smoothstep(0.11, 0.52, distFromCar);
        float blurAmt = radialMask * uCarSpeedNorm * uMotionBlurStrength * 0.016;
        vec2 blurDir = normalize(fromCar + uVelocityDir * 0.6 + vec2(0.0001));
        vec3 acc = color;
        float totalW = 1.0;
        for (int i = 1; i <= 5; i++) {
          float f = float(i) / 5.0;
          float w = 1.0 - f * 0.62;
          vec2 sampleUv = clamp(uv - blurDir * blurAmt * f, 0.001, 0.999);
          acc += texture2D(tDiffuse, sampleUv).rgb * w;
          totalW += w;
        }
        color = acc / totalW;
      }

      // 6. Volumetric God Rays (depth-aware crepuscular sun shafts + gentle horizon Mie glow)
      if (uGodRayStrength > 0.01) {
        if (uSunVisible > 0.01) {
          int raySteps = uMobileQuality > 0.5 ? 6 : 12;
          vec2 clampedSun = clamp(uSunScreen, vec2(-0.35), vec2(1.35));
          vec2 deltaUv = (uv - clampedSun) * (1.0 / float(raySteps)) * 0.82;
          vec2 rayUv = uv;
          float decay = 1.0;
          float illum = 0.0;
          for (int i = 0; i < 12; i++) {
            if (i >= raySteps) break;
            rayUv -= deltaUv;
            vec2 cUv = clamp(rayUv, 0.001, 0.999);
            float dSample = texture2D(tDepth, cUv).x;
            vec3 s = texture2D(tDiffuse, cUv).rgb;
            float lum = dot(s, vec3(0.299, 0.587, 0.114));
            // Sky & sunlit horizon shine brightly; mountains/trees cast true volumetric ray shadows
            float skyOpen = smoothstep(0.955, 0.9992, dSample) * 0.72 + smoothstep(0.68, 1.5, lum) * 0.62;
            illum += skyOpen * decay;
            decay *= uMobileQuality > 0.5 ? 0.79 : 0.885;
          }
          float sunDistFade = smoothstep(1.48, 0.05, length(uv - clampedSun));
          color += uSunColor * (illum / float(raySteps)) * uGodRayStrength * uSunVisible * sunDistFade * 0.36;
        }
        // Subtle directional atmospheric veil when grazing near the sun hemisphere
        float horizonGlow = smoothstep(0.25, 0.78, uv.y) * smoothstep(1.0, 0.42, uv.y);
        float sideBias = clamp(dot(normalize(vec2(uv.x - 0.5, 0.3)), normalize(vec2(uSunViewDir.x, 0.45))) * 0.5 + 0.5, 0.0, 1.0);
        color += uSunColor * horizonGlow * sideBias * uGodRayStrength * 0.045;
      }

      // 7. Cinematic soft split-tone color grading + highlight roll-off + gentle vignette
      color = max(color, vec3(0.0));
      // Gentle filmic shoulder prevents harsh white blowout on Soft mode, preserves sparkle on Hard mode
      color = color / (1.0 + max(vec3(0.0), color - 0.85) * uHighlightRolloff);
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      float shadowW = 1.0 - smoothstep(0.0, 0.48, luma);
      float highW = smoothstep(0.45, 1.35, luma);
      color *= mix(vec3(1.0), uGradeShadows * 1.65, shadowW * 0.2);
      color = mix(color, color * (uGradeHighlights * 1.06), highW * 0.26);
      color = pow(max(color, vec3(0.0)), vec3(uGradeContrast));
      float gradedLuma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(gradedLuma), color, uGradeSaturation);
      float vig = 1.0 - smoothstep(0.68, 1.24, length(vUv - 0.5) * 1.28) * 0.16;
      gl_FragColor = vec4(color * vig, baseCol.a);
    }
  `,
};

class ApexPhotorealPass extends Pass {
  material: THREE.ShaderMaterial;
  fsQuad: FullScreenQuad;
  scenePass: PhotorealScenePass;

  constructor(scenePass: PhotorealScenePass) {
    super();
    this.scenePass = scenePass;
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(ApexPhotorealShader.uniforms),
      vertexShader: ApexPhotorealShader.vertexShader,
      fragmentShader: ApexPhotorealShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget): void {
    this.material.uniforms.tDiffuse.value = this.scenePass.rt.texture;
    this.material.uniforms.tDepth.value = this.scenePass.rt.depthTexture;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
    }
    this.fsQuad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  options?: { isMobile?: boolean }
): PostPipelineHandle {
  const isMobile = Boolean(options?.isMobile);
  const gl = renderer.getContext();
  const canHalfFloat =
    renderer.capabilities.isWebGL2
      ? Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
      : Boolean(gl.getExtension('EXT_color_buffer_half_float'));
  const targetType: THREE.TextureDataType = canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

  const size = renderer.getSize(new THREE.Vector2());
  const dpr = renderer.getPixelRatio();
  const rw = Math.max(1, Math.floor(size.x * dpr));
  const rh = Math.max(1, Math.floor(size.y * dpr));

  const composerTarget = new THREE.WebGLRenderTarget(rw, rh, {
    type: targetType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const composer = new EffectComposer(renderer, composerTarget);
  composer.setPixelRatio(dpr);
  composer.setSize(size.x, size.y);

  const scenePass = new PhotorealScenePass(scene, camera, rw, rh, targetType);
  composer.addPass(scenePass);

  const photorealPass = new ApexPhotorealPass(scenePass);
  photorealPass.material.uniforms.uResolution.value.set(rw, rh);
  photorealPass.material.uniforms.uMobileQuality.value = isMobile ? 1.0 : 0.0;
  composer.addPass(photorealPass);

  // Run bloom at half-resolution on mobile for 4x lower fillrate with identical smooth glow
  const bloomScale = isMobile ? 0.5 : 1.0;
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(rw * bloomScale)), Math.max(1, Math.floor(rh * bloomScale))),
    0.28,
    0.42,
    0.96
  );
  composer.addPass(bloomPass);

  // ACES Filmic tone mapping + linear-to-sRGB conversion
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  return {
    composer,
    bloomPass,
    resize: (width, height) => {
      const pr = renderer.getPixelRatio();
      const pw = Math.max(1, Math.floor(width * pr));
      const ph = Math.max(1, Math.floor(height * pr));
      composer.setPixelRatio(pr);
      composer.setSize(width, height);
      scenePass.setSize(pw, ph);
      photorealPass.material.uniforms.uResolution.value.set(pw, ph);
      bloomPass.resolution.set(
        Math.max(1, Math.floor(pw * bloomScale)),
        Math.max(1, Math.floor(ph * bloomScale))
      );
    },
    updateUniforms: (params) => {
      const u = photorealPass.material.uniforms;
      u.uTime.value = params.time;
      u.uSunScreen.value.copy(params.sunScreen);
      u.uSunViewDir.value.copy(params.sunViewDir);
      u.uSunVisible.value = params.sunVisible;
      u.uSunColor.value.set(params.sunColor);
      u.uFogColor.value.set(params.fogColor);
      u.uFogDensity.value = params.fogDensity;
      u.uGodRayStrength.value = params.godRayStrength;
      u.uHeatHazeStrength.value = params.heatHazeStrength;
      u.uExhaustScreen.value.copy(params.exhaustScreen);
      u.uExhaustActive.value = params.exhaustActive;
      u.uMotionBlurStrength.value = params.motionBlurStrength;
      u.uVelocityDir.value.copy(params.velocityDir);
      u.uCarScreenPos.value.copy(params.carScreenPos);
      u.uCarSpeedNorm.value = params.carSpeedNorm;
      u.uSsrStrength.value = params.ssrStrength;
      u.uAoStrength.value = params.aoStrength;
      u.uCameraNear.value = params.cameraNear;
      u.uCameraFar.value = params.cameraFar;
      u.uProjMatrix.value.copy(params.projectionMatrix);
      u.uInvProjMatrix.value.copy(params.inverseProjectionMatrix);
      u.uGradeShadows.value.set(params.gradeShadows);
      u.uGradeHighlights.value.set(params.gradeHighlights);
      u.uGradeContrast.value = params.gradeContrast;
      u.uGradeSaturation.value = params.gradeSaturation;
      u.uHighlightRolloff.value = params.highlightRolloff ?? 0.22;
      u.uAtmosphereEnabled.value = params.atmosphereEnabled === false ? 0.0 : 1.0;
      if (params.rayleighColor) u.uRayleighColor.value.set(params.rayleighColor);
      if (params.mieG !== undefined) u.uMieG.value = params.mieG;
      if (params.aerialStrength !== undefined) u.uAerialStrength.value = params.aerialStrength;
    },
    dispose: () => {
      scenePass.dispose();
      photorealPass.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      composerTarget.dispose();
      composer.dispose();
    },
  };
}
