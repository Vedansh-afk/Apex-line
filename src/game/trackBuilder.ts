import * as THREE from 'three';
import type { TrackConfig } from './tracks';
import { getTerrainHeightAroundTrack, type TrackSpline } from './trackMath';
import type { ProceduralTexturePack } from './textures';
import { createPomAsphaltMaterial, type PomUniforms } from './shaders/parallaxOcclusion';
import { createLeafTranslucencyMaterial, type LeafShaderUniforms } from './shaders/leafTranslucency';
import { createWaterRippleSystem, type WaterRippleUniforms } from './shaders/waterRipples';
import { applySubsurfacePbr, type SssPbrUniforms } from './shaders/sssPbr';
import { createVolumetricShaftMaterial, type VolumetricShaftUniforms } from './shaders/volumetricLight';
import { getAtmosphereProfile } from './shaders/atmosphere';

export interface BuiltTrackWorld {
  group: THREE.Group;
  pomUniforms: PomUniforms;
  leafUniforms: LeafShaderUniforms;
  waterUniforms: WaterRippleUniforms;
  skyUniforms: { uTime: { value: number }; uAtmosEnabled: { value: number } };
  pushRipple: (x: number, z: number, time: number, intensity: number) => void;
  sunDir: THREE.Vector3;
  sunMesh: THREE.Mesh;
  startLights: THREE.MeshStandardMaterial[];
  skyDome: THREE.Mesh;
  emissiveMaterials: Array<{ mat: THREE.MeshStandardMaterial; baseIntensity: number }>;
  glowObjects: THREE.Object3D[];
  fastHideObjects: THREE.Object3D[];
  sssUniformsList: SssPbrUniforms[];
  volumetricUniformsList: VolumetricShaftUniforms[];
  animatedRotors: Array<{ obj: THREE.Object3D; axis: 'x' | 'y' | 'z'; speed: number }>;
  updateAnimations: (elapsedTime: number) => void;
  motesMesh: THREE.Points;
  dispose: () => void;
}

function createSkyDome(
  config: TrackConfig,
  sunDir: THREE.Vector3
): { mesh: THREE.Mesh; uniforms: { uTime: { value: number }; uAtmosEnabled: { value: number } } } {
  const atmos = getAtmosphereProfile(config.id);
  const uniforms = {
    uTopColor: { value: new THREE.Color(config.skyTopColor) },
    uHorizonColor: { value: new THREE.Color(config.skyHorizonColor) },
    uBottomColor: { value: new THREE.Color(config.skyBottomColor) },
    uSunDir: { value: sunDir.clone().normalize() },
    uSunColor: { value: new THREE.Color(config.sunColor) },
    uRayleighColor: { value: new THREE.Color(atmos.rayleighColor) },
    uOzoneColor: { value: new THREE.Color(atmos.ozoneColor) },
    uRayleighStrength: { value: atmos.rayleighStrength },
    uMieG: { value: atmos.mieG },
    uMieStrength: { value: atmos.mieStrength },
    uOzoneStrength: { value: atmos.ozoneStrength },
    uTurbidity: { value: atmos.turbidity },
    uAtmosEnabled: { value: 1.0 },
    uTime: { value: 0 },
  };
  const geo = new THREE.SphereGeometry(860, 48, 28);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uBottomColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uRayleighColor;
      uniform vec3 uOzoneColor;
      uniform float uRayleighStrength;
      uniform float uMieG;
      uniform float uMieStrength;
      uniform float uOzoneStrength;
      uniform float uTurbidity;
      uniform float uAtmosEnabled;
      uniform float uTime;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 41.2);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = p * 2.04 + vec2(13.7, 7.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = d.y;
        float mu = dot(d, uSunDir);
        float sunDot = max(0.0, mu);

        // Base artistic sky gradient (used directly when atmospheric scattering is toggled off)
        vec3 baseCol = h >= 0.0
          ? mix(uHorizonColor, uTopColor, pow(clamp(h, 0.0, 1.0), 0.52))
          : mix(uHorizonColor, uBottomColor, clamp(-h * 3.0, 0.0, 1.0));
        vec3 col = baseCol;

        if (uAtmosEnabled > 0.5) {
          // Chapman-style relative air mass optical depth (zenith = 1, horizon ~ 14)
          float viewH = max(0.02, h);
          float airMass = 1.0 / (viewH + 0.145 * pow(max(0.0, 93.885 - acos(clamp(viewH, -1.0, 1.0)) * 57.2958), -1.253) + 0.068);
          float sunMass = clamp(1.0 / (max(0.05, uSunDir.y) + 0.15), 0.9, 6.2);

          // Wavelength-dependent Rayleigh extinction coefficients (RGB ~ 680nm, 550nm, 440nm)
          vec3 betaR = vec3(0.062, 0.142, 0.348) * uRayleighStrength;
          vec3 sunTransmittance = exp(-betaR * sunMass * 0.52);
          vec3 viewTransmittance = exp(-betaR * airMass * 0.18);

          // Rayleigh phase function (broad cerulean zenith, warm sunlit anti-solar horizon)
          float phaseR = 0.059683 * (1.0 + mu * mu);
          vec3 rayleighScatter = uRayleighColor * (1.0 - viewTransmittance) * (0.45 + phaseR * 3.1) * uRayleighStrength;

          // Henyey-Greenstein Mie aerosol scattering (luminous solar aureole & desert/coastal haze)
          float g = clamp(uMieG, 0.0, 0.92);
          float g2 = g * g;
          float phaseM = (1.0 - g2) / (12.56637 * pow(max(0.0005, 1.0 + g2 - 2.0 * g * mu), 1.5));
          float horizonBand = exp(-max(0.0, h) * 5.2);
          vec3 mieTint = mix(uHorizonColor, uSunColor * sunTransmittance * 1.4, 0.62);
          vec3 mieScatter = mieTint * clamp(phaseM * 0.62, 0.0, 2.2) * uMieStrength * (0.35 + 0.65 * horizonBand) * (0.55 + 0.25 * uTurbidity);

          // Ozone Chappuis band absorption (crisp twilight indigo/violet belt opposite the sun)
          float twilightFactor = smoothstep(0.45, 0.05, uSunDir.y);
          float ozoneBand = exp(-abs(h - 0.18) * 6.2) * (0.55 + 0.45 * (1.0 - sunDot));
          vec3 ozoneTint = mix(vec3(1.0), uOzoneColor * 1.45, ozoneBand * uOzoneStrength * (0.45 + 0.55 * twilightFactor));

          // Blend physical scattering cleanly over the circuit's art-directed palette
          vec3 scattered = baseCol * ozoneTint + rayleighScatter * 0.52 + mieScatter * 0.75;
          // Warm sunset/sunrise scattering belt directly along the horizon limb
          float lowLimb = exp(-abs(h) * 10.5);
          scattered = mix(scattered, mix(uHorizonColor, uSunColor * 1.15, pow(sunDot, 1.6) * 0.65), lowLimb * 0.42);
          col = h >= -0.02
            ? mix(baseCol, scattered, smoothstep(-0.02, 0.06, h))
            : mix(scattered, uBottomColor, clamp(-h * 3.2, 0.0, 1.0));
        } else {
          col += uSunColor * pow(sunDot, 5.0) * 0.24;
        }

        // Sharp solar corona & limb disk
        col += uSunColor * pow(sunDot, 38.0) * (uAtmosEnabled > 0.5 ? 0.68 : 0.45);
        col += uSunColor * smoothstep(0.996, 0.9992, sunDot) * 3.6;

        // Animated multi-octave volumetric FBM cumulus + high cirrus wisps tinted by atmospheric transmittance
        if (h > 0.015) {
          vec2 cloudUv = d.xz / (h + 0.16) * 1.45 + vec2(uTime * 0.006, -uTime * 0.003);
          float c1 = fbm(cloudUv * 1.12);
          float c2 = fbm(cloudUv * 2.35 + vec2(3.1, -1.7));
          float density = smoothstep(0.45, 0.78, c1 * 0.70 + c2 * 0.30);
          float cirrus = smoothstep(0.58, 0.88, fbm(cloudUv * vec2(0.85, 2.9) + vec2(-2.2, 4.1)));
          float horizonFade = smoothstep(0.015, 0.14, h) * (1.0 - smoothstep(0.68, 0.96, h));
          // Clouds forward-scatter sunlight (silver-lining Mie glow)
          float forwardLit = pow(sunDot, 3.2) * 0.85 + 0.22;
          vec3 cloudShadow = mix(uTopColor, uHorizonColor, 0.38) * 0.76;
          vec3 cloudLit = mix(vec3(1.0, 0.97, 0.93), uSunColor * 1.38, 0.38 + forwardLit * 0.34);
          vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(c2 * 0.85 + forwardLit * 0.34, 0.0, 1.0));
          // Fade distant clouds naturally into horizon haze (aerial perspective)
          float cloudAtmos = uAtmosEnabled > 0.5 ? smoothstep(0.01, 0.22, h) : 1.0;
          col = mix(col, cloudCol, density * horizonFade * 0.56 * mix(0.65, 1.0, cloudAtmos));
          col = mix(col, mix(uHorizonColor, uSunColor * 1.25, forwardLit * 0.55), cirrus * horizonFade * 0.26);
        }

        // Horizon atmospheric haze seam
        col = mix(col, mix(uHorizonColor, uSunColor, pow(sunDot, 2.0) * 0.45) * 1.04, exp(-abs(h) * 13.0) * 0.34);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  return { mesh: new THREE.Mesh(geo, mat), uniforms };
}

/**
 * Lightweight HDR Sky Dome scene baked via PMREMGenerator so every PBR surface
 * (car clearcoat, wheels, glass, puddles, ocean, guardrails) reflects the real
 * golden-hour sky, sun corona, clouds, and warm ground bounce.
 */
export function createHdrSkyScene(config: TrackConfig, sunDir: THREE.Vector3): THREE.Scene {
  const skyScene = new THREE.Scene();
  const { mesh } = createSkyDome(config, sunDir);
  mesh.scale.setScalar(0.05);
  skyScene.add(mesh);
  const sunGeo = new THREE.SphereGeometry(2.8, 12, 8);
  const sunMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(config.sunColor).multiplyScalar(4.2) });
  const sun = new THREE.Mesh(sunGeo, sunMat);
  sun.position.copy(sunDir).normalize().multiplyScalar(32);
  skyScene.add(sun);
  // Subtle warm ground bounce disc so lower-facing car skirts & wheel arches catch natural road light
  const groundGeo = new THREE.CircleGeometry(40, 24);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(config.hemiGroundColor).multiplyScalar(0.9),
    side: THREE.DoubleSide,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.y = -4;
  skyScene.add(ground);
  return skyScene;
}

function buildRibbonGeometry(
  spline: TrackSpline,
  offsetLeft: number,
  offsetRight: number,
  yOffset: number,
  uvRepeatLen: number
): THREE.BufferGeometry {
  const samples = spline.samples;
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const sp = samples[i % n];
    const sDist = i === n ? spline.totalLength : sp.s;
    const v = sDist / uvRepeatLen;
    const sinBank = Math.sin(sp.bankAngle);

    positions.push(
      sp.x + sp.nx * offsetLeft,
      sp.y + offsetLeft * sinBank + yOffset,
      sp.z + sp.nz * offsetLeft
    );
    uvs.push(0, v);

    positions.push(
      sp.x + sp.nx * offsetRight,
      sp.y + offsetRight * sinBank + yOffset,
      sp.z + sp.nz * offsetRight
    );
    uvs.push(1, v);

    if (i < n) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 3D beveled raised FIA rumble curb profile (4-point cross-section: flush apron -> sloped ramp -> crest -> flush lip)
 */
function build3DCurbRibbon(
  spline: TrackSpline,
  offsetLeft: number,
  offsetRight: number,
  liftHeight: number,
  repeatMeters: number
): THREE.BufferGeometry {
  const samples = spline.samples;
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const span = offsetRight - offsetLeft;
  const pOffsets = [
    offsetLeft,
    offsetLeft + span * 0.22,
    offsetLeft + span * 0.78,
    offsetRight,
  ];
  const pHeights = [0.008, liftHeight, liftHeight, 0.008];
  const pUs = [0, 0.24, 0.76, 1];

  for (let i = 0; i <= n; i++) {
    const sp = samples[i % n];
    const sDist = i === n ? spline.totalLength : sp.s;
    const v = sDist / repeatMeters;
    const sinBank = Math.sin(sp.bankAngle);

    for (let k = 0; k < 4; k++) {
      const off = pOffsets[k];
      positions.push(
        sp.x + sp.nx * off,
        sp.y + off * sinBank + pHeights[k],
        sp.z + sp.nz * off
      );
      uvs.push(pUs[k], v);
    }

    if (i < n) {
      for (let k = 0; k < 3; k++) {
        const a = i * 4 + k;
        const b = a + 1;
        const c = (i + 1) * 4 + k;
        const d = c + 1;
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * True 3D extruded W-beam / Jersey crash barrier ribbon with inner wall, beveled top coping rail, and outer wall
 */
function buildWallRibbon(spline: TrackSpline, sideOffset: number, height: number): THREE.BufferGeometry {
  const samples = spline.samples;
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const halfThick = 0.2;
  const sign = sideOffset < 0 ? -1 : 1;
  // Cross-section from inner lower edge -> inner upper chamfer -> outer upper chamfer -> outer lower edge
  const crossOffsets = [
    sideOffset - sign * halfThick,
    sideOffset - sign * (halfThick * 0.72),
    sideOffset + sign * (halfThick * 0.72),
    sideOffset + sign * halfThick,
  ];
  const crossHeights = [-0.22, height, height, -0.22];
  const crossVs = [0, 0.45, 0.55, 1];

  for (let i = 0; i <= n; i++) {
    const sp = samples[i % n];
    const sDist = i === n ? spline.totalLength : sp.s;
    const u = sDist / 10;
    const baseY = sp.y + sideOffset * Math.sin(sp.bankAngle);

    for (let k = 0; k < 4; k++) {
      const off = crossOffsets[k];
      positions.push(sp.x + sp.nx * off, baseY + crossHeights[k], sp.z + sp.nz * off);
      uvs.push(u, crossVs[k]);
    }

    if (i < n) {
      for (let k = 0; k < 3; k++) {
        const a = i * 4 + k;
        const b = a + 1;
        const c = (i + 1) * 4 + k;
        const d = c + 1;
        if (sign < 0) {
          indices.push(a, c, b);
          indices.push(b, c, d);
        } else {
          indices.push(a, b, c);
          indices.push(b, d, c);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildTrackWorld(
  config: TrackConfig,
  spline: TrackSpline,
  tex: ProceduralTexturePack,
  options: {
    pomEnabled: boolean;
    leafTranslucencyEnabled: boolean;
    rippleEnabled: boolean;
    isSoftwareGl: boolean;
  }
): BuiltTrackWorld {
  const group = new THREE.Group();
  const sunDir = new THREE.Vector3(...config.sunDirection).normalize();
  const disposables: Array<{ dispose: () => void }> = [];
  const emissiveMaterials: Array<{ mat: THREE.MeshStandardMaterial; baseIntensity: number }> = [];
  const glowObjects: THREE.Object3D[] = [];
  const fastHideObjects: THREE.Object3D[] = [];
  const sssUniformsList: SssPbrUniforms[] = [];
  const volumetricUniformsList: VolumetricShaftUniforms[] = [];
  const animatedRotors: Array<{ obj: THREE.Object3D; axis: 'x' | 'y' | 'z'; speed: number }> = [];
  const frameUpdaters: Array<(elapsedTime: number) => void> = [];
  const registerEmissive = (mat: THREE.MeshStandardMaterial) => {
    emissiveMaterials.push({ mat, baseIntensity: mat.emissiveIntensity });
    return mat;
  };

  // 1. Multi-layer Atmospheric Sky Dome with animated FBM volumetric clouds & glowing Sun Disk
  const skyObj = createSkyDome(config, sunDir);
  const skyDome = skyObj.mesh;
  group.add(skyDome);
  disposables.push(skyDome.geometry, skyDome.material as THREE.Material);

  const sunGeo = new THREE.SphereGeometry(28, 16, 12);
  const sunMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(config.sunColor).multiplyScalar(2.6), fog: false });
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.position.copy(sunDir).multiplyScalar(700);
  group.add(sunMesh);
  disposables.push(sunGeo, sunMat);

  // Distant Lit 3D Sculpted Mountain Peaks & Stratified Horizon Ring (replaces flat silhouette)
  const ridgeSegs = 96;
  const ridgeRings = 6;
  const ridgeInnerR = 395;
  const ridgeOuterR = 595;
  const rPositions: number[] = [];
  const rColors: number[] = [];
  const rIndices: number[] = [];
  const mLowCol = new THREE.Color(config.groundColor).lerp(new THREE.Color(config.fogColor), 0.35);
  const mMidCol = new THREE.Color(
    config.id === 'canyon'
      ? '#b85d34'
      : config.id === 'alpine'
        ? '#5b6b7c'
        : config.id === 'twilight'
          ? '#1e293b'
          : '#5a6f52'
  );
  const mPeakCol = new THREE.Color(
    config.id === 'alpine'
      ? '#f1f5f9'
      : config.id === 'canyon'
        ? '#d98a5b'
        : config.id === 'twilight'
          ? '#334155'
          : '#9ca88f'
  );
  const tmpMCol = new THREE.Color();

  for (let r = 0; r <= ridgeRings; r++) {
    const rf = r / ridgeRings;
    const rad = ridgeInnerR + rf * (ridgeOuterR - ridgeInnerR);
    // Foothills rise smoothly to peak crest around rf = 0.62 then slope into distant haze
    const env = Math.sin(rf * Math.PI * 0.92);
    for (let s = 0; s <= ridgeSegs; s++) {
      const ang = (s / ridgeSegs) * Math.PI * 2;
      const ridgeWave =
        Math.sin(ang * 5.0 + 1.2) * 0.45 +
        Math.cos(ang * 9.0 - 0.5) * 0.32 +
        Math.sin(ang * 17.0 + 2.1) * 0.23;
      const rawPeak = 24 + Math.max(0, ridgeWave * 62) + Math.sin(ang * 23.0 + rf * 3.1) * 8;
      const peakScale = config.id === 'alpine' ? 1.38 : config.id === 'canyon' ? 1.15 : config.id === 'twilight' ? 0.85 : 0.95;
      const y = -18 + env * rawPeak * peakScale;
      rPositions.push(Math.cos(ang) * rad, y, Math.sin(ang) * rad);

      const hNorm = Math.max(0, Math.min(1, (y + 10) / (78 * peakScale)));
      if (hNorm < 0.52) {
        tmpMCol.copy(mLowCol).lerp(mMidCol, hNorm / 0.52);
      } else {
        tmpMCol.copy(mMidCol).lerp(mPeakCol, (hNorm - 0.52) / 0.48);
      }
      rColors.push(tmpMCol.r, tmpMCol.g, tmpMCol.b);
    }
  }
  for (let r = 0; r < ridgeRings; r++) {
    for (let s = 0; s < ridgeSegs; s++) {
      const a = r * (ridgeSegs + 1) + s;
      const b = a + 1;
      const c = (r + 1) * (ridgeSegs + 1) + s;
      const d = c + 1;
      rIndices.push(a, b, c);
      rIndices.push(b, d, c);
    }
  }
  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPositions, 3));
  ridgeGeo.setAttribute('color', new THREE.Float32BufferAttribute(rColors, 3));
  ridgeGeo.setIndex(rIndices);
  ridgeGeo.computeVertexNormals();
  const ridgeMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.03,
  });
  const ridgeMesh = new THREE.Mesh(ridgeGeo, ridgeMat);
  ridgeMesh.position.set(0, -10, -85);
  ridgeMesh.receiveShadow = true;
  ridgeMesh.matrixAutoUpdate = false;
  ridgeMesh.updateMatrix();
  group.add(ridgeMesh);
  disposables.push(ridgeGeo, ridgeMat);

  // 2. Road Surface with Parallax Occlusion Mapping (POM) Shader
  const hw = spline.halfWidth;
  const roadGeo = buildRibbonGeometry(spline, -hw, hw, 0, 12);
  const { material: roadMat, uniforms: pomUniforms } = createPomAsphaltMaterial({
    albedoMap: tex.asphaltAlbedo,
    normalMap: tex.asphaltNormal,
    roughnessMap: tex.asphaltRoughness,
    heightMap: tex.asphaltHeight,
    wetness: config.wetness,
    enabled: options.pomEnabled,
    isSoftwareGl: options.isSoftwareGl,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.matrixAutoUpdate = false;
  roadMesh.updateMatrix();
  group.add(roadMesh);
  disposables.push(roadGeo, roadMat);

  // Crisp painted white track edge lines (Grand Prix visual clarity)
  const lineMat = new THREE.MeshBasicMaterial({
    color: '#e2e8f0',
    transparent: true,
    opacity: 0.76,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const lineGeoL = buildRibbonGeometry(spline, -hw + 0.58, -hw + 0.84, 0.025, 10);
  const lineGeoR = buildRibbonGeometry(spline, hw - 0.84, hw - 0.58, 0.025, 10);
  const lineL = new THREE.Mesh(lineGeoL, lineMat);
  const lineR = new THREE.Mesh(lineGeoR, lineMat);
  lineL.matrixAutoUpdate = false;
  lineR.matrixAutoUpdate = false;
  lineL.updateMatrix();
  lineR.updateMatrix();
  group.add(lineL, lineR);
  disposables.push(lineGeoL, lineGeoR, lineMat);

  // 3. Raised Track Shoulders / Concrete Aprons
  const apronGeoL = buildRibbonGeometry(spline, -hw - 4.6, -hw, -0.04, 14);
  const apronGeoR = buildRibbonGeometry(spline, hw, hw + 4.6, -0.04, 14);
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.concreteAlbedo,
    roughness: 0.88,
    metalness: 0.05,
  });
  const apronL = new THREE.Mesh(apronGeoL, apronMat);
  const apronR = new THREE.Mesh(apronGeoR, apronMat);
  apronL.receiveShadow = true;
  apronR.receiveShadow = true;
  apronL.matrixAutoUpdate = false;
  apronR.matrixAutoUpdate = false;
  apronL.updateMatrix();
  apronR.updateMatrix();
  group.add(apronL, apronR);
  disposables.push(apronGeoL, apronGeoR, apronMat);

  // 4. Photoscanned Weathered FIA 3D Beveled Rumble Curbing
  const curbGeoL = build3DCurbRibbon(spline, -hw - 0.68, -hw + 0.64, 0.085, 5.5);
  const curbGeoR = build3DCurbRibbon(spline, hw - 0.64, hw + 0.68, 0.085, 5.5);
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.curbTexture,
    roughness: 0.62,
    metalness: 0.04,
  });
  sssUniformsList.push(applySubsurfacePbr(curbMat, {
    sunDir,
    sssColor: config.id === 'alpine' ? '#dceeff' : config.id === 'canyon' ? '#fbbf24' : '#f5ebd6',
    sssStrength: 0.34,
    fresnelStrength: 0.16,
    cacheKey: 'curb',
    enabled: options.leafTranslucencyEnabled,
  }));
  const curbL = new THREE.Mesh(curbGeoL, curbMat);
  const curbR = new THREE.Mesh(curbGeoR, curbMat);
  curbL.receiveShadow = true;
  curbR.receiveShadow = true;
  curbL.matrixAutoUpdate = false;
  curbR.matrixAutoUpdate = false;
  curbL.updateMatrix();
  curbR.updateMatrix();
  group.add(curbL, curbR);
  disposables.push(curbGeoL, curbGeoR, curbMat);

  // 5. Outer Steel Guardrails + Instanced H-Posts + Emissive Apex Bollards
  const wallGeoL = buildWallRibbon(spline, -hw - 4.85, 1.05);
  const wallGeoR = buildWallRibbon(spline, hw + 4.85, 1.05);
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.barrierAlbedo,
    roughness: 0.38,
    metalness: 0.68,
    side: THREE.DoubleSide,
  });
  sssUniformsList.push(applySubsurfacePbr(wallMat, {
    sunDir,
    sssColor: config.accentHex,
    sssStrength: 0.12,
    fresnelStrength: 0.34,
    cacheKey: 'barrier',
    enabled: options.leafTranslucencyEnabled,
  }));
  const wallL = new THREE.Mesh(wallGeoL, wallMat);
  const wallR = new THREE.Mesh(wallGeoR, wallMat);
  wallL.castShadow = true;
  wallR.castShadow = true;
  wallL.receiveShadow = true;
  wallR.receiveShadow = true;
  wallL.matrixAutoUpdate = false;
  wallR.matrixAutoUpdate = false;
  wallL.updateMatrix();
  wallR.updateMatrix();
  group.add(wallL, wallR);
  disposables.push(wallGeoL, wallGeoR, wallMat);

  const postGeo = new THREE.BoxGeometry(0.16, 1.04, 0.16);
  const postMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.72, roughness: 0.38 });
  const postCount = spline.samples.length;
  const posts = new THREE.InstancedMesh(postGeo, postMat, postCount);
  posts.castShadow = !options.isSoftwareGl;
  posts.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let pIdx = 0;
  for (let i = 0; i < spline.samples.length; i += 2) {
    const sp = spline.samples[i];
    const h = Math.atan2(sp.tx, sp.tz);
    const sinBank = Math.sin(sp.bankAngle);
    for (const side of [-1, 1]) {
      if (pIdx >= postCount) break;
      // Tuck H-posts cleanly behind outer guardrail wall and slightly below the 1.05m top coping cap
      const lat = side * (hw + 5.13);
      dummy.position.set(
        sp.x + sp.nx * lat,
        sp.y + lat * sinBank + 0.44,
        sp.z + sp.nz * lat
      );
      dummy.rotation.set(0, h, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      posts.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  posts.count = pIdx;
  posts.instanceMatrix.needsUpdate = true;
  posts.computeBoundingSphere();
  posts.matrixAutoUpdate = false;
  posts.updateMatrix();
  group.add(posts);
  disposables.push(postGeo, postMat);

  // Subtle glowing emissive reflector bollards along both track guardrails
  const refGeo = new THREE.BoxGeometry(0.08, 0.14, 0.34);
  const refMat = registerEmissive(new THREE.MeshStandardMaterial({
    color: config.accentHex,
    emissive: config.accentHex,
    emissiveIntensity: config.hasFloodlights ? 2.8 : 0.9,
    roughness: 0.25,
  }));
  const refCount = Math.floor(spline.samples.length / 4) * 2;
  const reflectors = new THREE.InstancedMesh(refGeo, refMat, refCount);
  let rfIdx = 0;
  for (let i = 0; i < spline.samples.length; i += 4) {
    const sp = spline.samples[i];
    const h = Math.atan2(sp.tx, sp.tz);
    const sinBank = Math.sin(sp.bankAngle);
    for (const side of [-1, 1]) {
      if (rfIdx >= refCount) break;
      const lat = side * (hw + 4.62);
      dummy.position.set(
        sp.x + sp.nx * lat,
        sp.y + lat * sinBank + 0.65,
        sp.z + sp.nz * lat
      );
      dummy.rotation.set(0, h, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      reflectors.setMatrixAt(rfIdx++, dummy.matrix);
    }
  }
  reflectors.count = rfIdx;
  reflectors.instanceMatrix.needsUpdate = true;
  reflectors.computeBoundingSphere();
  reflectors.matrixAutoUpdate = false;
  reflectors.updateMatrix();
  group.add(reflectors);
  disposables.push(refGeo, refMat);

  // Corner Distance Braking Marker Boards (3D Boxed Sign Housing + Twin Steel Posts) ahead of sharp corners
  const boardBoxGeo = new THREE.BoxGeometry(1.42, 1.15, 0.12);
  const boardFaceGeo = new THREE.PlaneGeometry(1.32, 1.05);
  const boardLegGeo = new THREE.CylinderGeometry(0.05, 0.055, 1.2, 6);
  const boardFrameMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.64 });
  const boardLabels = ['150', '100', '50'];
  const boardMats = boardLabels.map((lbl) => {
    const bm = new THREE.MeshStandardMaterial({
      map: tex.distanceBoardTextures[lbl],
      roughness: 0.44,
      metalness: 0.06,
    });
    disposables.push(bm);
    return bm;
  });
  let placedBoardSets = 0;
  for (let i = 26; i < spline.samples.length - 10 && placedBoardSets < 4; i += 32) {
    const cornerSp = spline.samples[i];
    if (Math.abs(cornerSp.curvature) < 0.0185) continue;
    const outSide = cornerSp.curvature > 0 ? -1 : 1;
    boardLabels.forEach((_, k) => {
      const sp = spline.samples[(i - 12 + k * 4 + spline.samples.length) % spline.samples.length];
      const bGrp = new THREE.Group();
      const lat = outSide * (hw + 5.75);
      bGrp.position.set(sp.x + sp.nx * lat, sp.y + lat * Math.sin(sp.bankAngle) - 0.08, sp.z + sp.nz * lat);
      bGrp.rotation.y = Math.atan2(-sp.tx, -sp.tz);
      const housing = new THREE.Mesh(boardBoxGeo, boardFrameMat);
      housing.position.y = 1.48;
      housing.castShadow = !options.isSoftwareGl;
      housing.receiveShadow = true;
      const frontFace = new THREE.Mesh(boardFaceGeo, boardMats[k]);
      frontFace.position.set(0, 1.48, 0.065);
      const legL = new THREE.Mesh(boardLegGeo, boardFrameMat);
      legL.position.set(-0.46, 0.56, 0);
      legL.castShadow = !options.isSoftwareGl;
      const legR = new THREE.Mesh(boardLegGeo, boardFrameMat);
      legR.position.set(0.46, 0.56, 0);
      legR.castShadow = !options.isSoftwareGl;
      bGrp.add(housing, frontFace, legL, legR);
      bGrp.matrixAutoUpdate = false;
      bGrp.updateMatrix();
      group.add(bGrp);
    });
    placedBoardSets++;
  }
  disposables.push(boardBoxGeo, boardFaceGeo, boardLegGeo, boardFrameMat);

  // 6. Start / Finish Line Checkered Strip + Painted Grid Boxes + Truss Overhead Gantry
  const startSp = spline.samples[0];
  const startHeading = Math.atan2(startSp.tx, startSp.tz);
  const sfGeo = new THREE.PlaneGeometry(spline.width - 0.6, 3.6);
  sfGeo.rotateX(-Math.PI / 2);
  const sfMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.startFinishTexture,
    roughness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const sfMesh = new THREE.Mesh(sfGeo, sfMat);
  sfMesh.position.set(startSp.x, startSp.y + 0.03, startSp.z);
  sfMesh.rotation.y = startHeading;
  sfMesh.receiveShadow = true;
  group.add(sfMesh);
  disposables.push(sfGeo, sfMat);

  // Painted starting grid U-boxes behind start/finish line
  const gridLineMat = new THREE.MeshBasicMaterial({
    color: '#f8fafc',
    transparent: true,
    opacity: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const gridBarGeo = new THREE.PlaneGeometry(2.8, 0.22);
  gridBarGeo.rotateX(-Math.PI / 2);
  for (let slot = 0; slot < 6; slot++) {
    const sBack = 7.0 + Math.floor(slot / 2) * 8.5 + (slot % 2) * 2.4;
    const lat = slot % 2 === 0 ? -3.0 : 3.0;
    const gMesh = new THREE.Mesh(gridBarGeo, gridLineMat);
    gMesh.position.set(
      startSp.x - startSp.tx * sBack + startSp.nx * lat,
      startSp.y + 0.035,
      startSp.z - startSp.tz * sBack + startSp.nz * lat
    );
    gMesh.rotation.y = startHeading;
    group.add(gMesh);
  }
  disposables.push(gridBarGeo, gridLineMat);

  // 6. Upgraded Start / Finish Gantry with grounded crash plinths, truss bridge, header sign & visor light pods
  const gantry = new THREE.Group();
  gantry.position.set(startSp.x, startSp.y, startSp.z);
  gantry.rotation.y = startHeading;
  const gantryMat = new THREE.MeshStandardMaterial({ color: '#1b2230', metalness: 0.72, roughness: 0.34 });
  const plinthMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.88, metalness: 0.08 });
  const accentBarMat = registerEmissive(new THREE.MeshStandardMaterial({
    color: config.accentHex,
    emissive: config.accentHex,
    emissiveIntensity: 1.55,
    roughness: 0.22,
  }));
  const gantryPlinthGeo = new THREE.BoxGeometry(1.75, 1.15, 2.2);
  const pillarGeo = new THREE.BoxGeometry(0.92, 9.2, 1.15);
  const pBaseL = new THREE.Mesh(gantryPlinthGeo, plinthMat);
  pBaseL.position.set(-hw - 1.8, 0.57, 0);
  const pBaseR = new THREE.Mesh(gantryPlinthGeo, plinthMat);
  pBaseR.position.set(hw + 1.8, 0.57, 0);
  const pL = new THREE.Mesh(pillarGeo, gantryMat);
  pL.position.set(-hw - 1.8, 4.8, 0);
  pL.castShadow = !options.isSoftwareGl;
  const pR = new THREE.Mesh(pillarGeo, gantryMat);
  pR.position.set(hw + 1.8, 4.8, 0);
  pR.castShadow = !options.isSoftwareGl;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(spline.width + 5.2, 1.85, 1.4), gantryMat);
  beam.position.set(0, 8.65, 0);
  beam.castShadow = !options.isSoftwareGl;
  const headerCanvas = document.createElement('canvas');
  headerCanvas.width = 512;
  headerCanvas.height = 96;
  const hCtx = headerCanvas.getContext('2d')!;
  hCtx.fillStyle = '#0b1120';
  hCtx.fillRect(0, 0, 512, 96);
  hCtx.fillStyle = config.accentHex;
  hCtx.fillRect(0, 0, 512, 8);
  hCtx.fillRect(0, 88, 512, 8);
  // Checkered racing motifs flanking text
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      hCtx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#1e293b';
      hCtx.fillRect(18 + c * 14, 20 + r * 14, 14, 14);
      hCtx.fillRect(438 + c * 14, 20 + r * 14, 14, 14);
    }
  }
  hCtx.fillStyle = '#f8fafc';
  hCtx.font = 'bold italic 34px sans-serif';
  hCtx.textAlign = 'center';
  hCtx.textBaseline = 'middle';
  hCtx.fillText(config.name.toUpperCase(), 256, 50);
  const headerTex = new THREE.CanvasTexture(headerCanvas);
  headerTex.colorSpace = THREE.SRGBColorSpace;
  const headerSignMat = registerEmissive(new THREE.MeshStandardMaterial({
    map: headerTex,
    emissive: '#ffffff',
    emissiveMap: headerTex,
    emissiveIntensity: config.hasFloodlights ? 0.85 : 0.25,
    roughness: 0.35,
  }));
  const headerPlateF = new THREE.Mesh(new THREE.PlaneGeometry(spline.width + 2.0, 1.35), headerSignMat);
  headerPlateF.position.set(0, 8.75, 0.80);
  const headerPlateB = headerPlateF.clone();
  headerPlateB.position.set(0, 8.75, -0.80);
  headerPlateB.rotation.y = Math.PI;
  const strip = new THREE.Mesh(new THREE.BoxGeometry(spline.width + 4.9, 0.2, 1.62), accentBarMat);
  strip.position.set(0, 7.68, 0);
  const upperStrip = new THREE.Mesh(new THREE.BoxGeometry(spline.width + 4.9, 0.16, 1.62), accentBarMat);
  upperStrip.position.set(0, 9.6, 0);
  glowObjects.push(strip, upperStrip);
  gantry.add(pBaseL, pBaseR, pL, pR, beam, headerPlateF, headerPlateB, strip, upperStrip);

  // Diagonal steel truss cross-bracing nested strictly inside gantry beam (never clips header sign!)
  const braceGeo = new THREE.BoxGeometry(0.14, 1.85, 1.30);
  for (let bx = -hw + 1; bx <= hw - 1; bx += 2.6) {
    const br = new THREE.Mesh(braceGeo, gantryMat);
    br.position.set(bx, 8.65, 0);
    br.rotation.z = (bx % 5.2 === 0 ? 1 : -1) * 0.55;
    gantry.add(br);
  }
  disposables.push(braceGeo, gantryPlinthGeo, plinthMat, headerTex, headerSignMat);

  // Recessed starting light pods with dark sun visors
  const visorGeo = new THREE.BoxGeometry(0.95, 1.05, 0.55);
  const startLights: THREE.MeshStandardMaterial[] = [];
  for (let i = 0; i < 4; i++) {
    const visor = new THREE.Mesh(visorGeo, gantryMat);
    visor.position.set(-2.55 + i * 1.7, 7.9, -0.92);
    const lMat = new THREE.MeshStandardMaterial({
      color: '#1e1e1e',
      emissive: '#ef4444',
      emissiveIntensity: 0.2,
      roughness: 0.15,
    });
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 12), lMat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(-2.55 + i * 1.7, 7.9, -1.12);
    gantry.add(visor, pod);
    startLights.push(lMat);
    disposables.push(lMat);
  }
  disposables.push(visorGeo);
  group.add(gantry);
  disposables.push(gantryMat, accentBarMat, pillarGeo);

  // 7. Upgraded Grandstand with Spectator Rows, Parapet, Canopy Truss & Cantilevered Race-Control Tower
  const standMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.72, metalness: 0.14 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#1b2434', roughness: 0.45, metalness: 0.58 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.88, metalness: 0.04 });
  const standSp = spline.samples[Math.floor(spline.samples.length * 0.04)];
  const standGroup = new THREE.Group();
  standGroup.position.set(standSp.x + standSp.nx * (hw + 14.5), standSp.y, standSp.z + standSp.nz * (hw + 14.5));
  standGroup.rotation.y = Math.atan2(standSp.tx, standSp.tz);
  // Concrete foundation wall & safety rail
  const baseWall = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.4, 38), concreteMat);
  baseWall.position.set(0.2, 0.3, 0);
  const parapetRail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.9, 37), gantryMat);
  parapetRail.position.set(-4.6, 1.45, 0);
  standGroup.add(baseWall, parapetRail);

  const crowdColors = ['#ef4444', '#f59e0b', '#38bdf8', '#f8fafc', '#10b981', '#a855f7'];
  const crowdGeo = new THREE.BoxGeometry(0.55, 0.65, 0.55);
  const crowdMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  const crowdMesh = new THREE.InstancedMesh(crowdGeo, crowdMat, 120);
  let crIdx = 0;
  for (let tier = 0; tier < 5; tier++) {
    const stepH = 1.1 + tier * 0.98;
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.1, stepH, 36), tier % 2 === 0 ? standMat : roofMat);
    step.position.set(-3.4 + tier * 1.85, stepH * 0.5, 0);
    step.castShadow = !options.isSoftwareGl;
    step.receiveShadow = true;
    standGroup.add(step);
    for (let z = -16.5; z <= 16.5 && crIdx < 120; z += 1.45) {
      if (Math.abs(Math.sin(tier * 13.7 + z * 2.1)) < 0.35) continue;
      dummy.position.set(-3.6 + tier * 1.85, stepH + 0.35, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.85 + Math.abs(Math.sin(z)) * 0.3, 0.8 + Math.abs(Math.cos(tier + z)) * 0.35, 0.85);
      dummy.updateMatrix();
      crowdMesh.setMatrixAt(crIdx, dummy.matrix);
      crowdMesh.setColorAt(crIdx, new THREE.Color(crowdColors[(crIdx + tier) % crowdColors.length]));
      crIdx++;
    }
  }
  crowdMesh.count = crIdx;
  crowdMesh.instanceMatrix.needsUpdate = true;
  if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
  standGroup.add(crowdMesh);
  fastHideObjects.push(crowdMesh);

  const standRoof = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.52, 39.2), roofMat);
  standRoof.position.set(-0.6, 9.2, 0);
  standRoof.rotation.z = 0.08;
  standRoof.castShadow = !options.isSoftwareGl;
  const roofGlowBar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.28, 38.6), accentBarMat);
  roofGlowBar.position.set(-6.75, 8.65, 0);
  glowObjects.push(roofGlowBar);
  const colGeo = new THREE.CylinderGeometry(0.26, 0.32, 8.2, 8);
  for (const cz of [-16.5, -5.5, 5.5, 16.5]) {
    const c = new THREE.Mesh(colGeo, gantryMat);
    c.position.set(4.1, 4.9, cz);
    standGroup.add(c);
  }
  // Tall architectural Race-Control Timing Tower with cantilevered glass observation deck & radar dish
  const towerCore = new THREE.Mesh(new THREE.BoxGeometry(4.8, 16.5, 5.2), concreteMat);
  towerCore.position.set(0.6, 7.6, -23.0);
  towerCore.castShadow = !options.isSoftwareGl;
  const towerDeckBase = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.7, 7.4), roofMat);
  towerDeckBase.position.set(-0.3, 12.2, -23.0);
  const towerGlassMat = registerEmissive(new THREE.MeshStandardMaterial({
    color: '#0ea5e9',
    emissive: '#38bdf8',
    emissiveIntensity: config.hasFloodlights ? 1.15 : 0.35,
    roughness: 0.14,
    metalness: 0.65,
  }));
  const towerGlass = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.1, 7.0), towerGlassMat);
  towerGlass.position.set(-0.3, 14.0, -23.0);
  const towerDeckRoof = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.6, 7.8), roofMat);
  towerDeckRoof.position.set(-0.3, 15.8, -23.0);
  // Corner window mullions on observation deck
  for (const mx of [-3.55, 2.95]) {
    for (const mz of [-26.35, -19.65]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.2, 0.28), gantryMat);
      m.position.set(mx, 14.0, mz);
      standGroup.add(m);
    }
  }
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.18, 4.2, 6), gantryMat);
  mast.position.set(-0.3, 18.0, -23.0);
  const beaconMat = registerEmissive(new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 3.6 }));
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), beaconMat);
  beacon.position.set(-0.3, 20.2, -23.0);
  glowObjects.push(beacon);
  standGroup.add(standRoof, roofGlowBar, towerCore, towerDeckBase, towerGlass, towerDeckRoof, mast, beacon);
  group.add(standGroup);
  disposables.push(standMat, roofMat, concreteMat, crowdGeo, crowdMat, colGeo, towerGlassMat, beaconMat);

  if (config.hasFloodlights) {
    const poleMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.78, roughness: 0.3 });
    const lampMat = registerEmissive(new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fde68a', emissiveIntensity: 3.8 }));
    const poleBaseGeo = new THREE.CylinderGeometry(0.45, 0.56, 1.3, 8);
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.26, 14.0, 7);
    const armGeo = new THREE.BoxGeometry(2.8, 0.22, 0.26);
    const hoodGeo = new THREE.BoxGeometry(3.1, 0.42, 0.92);
    const headGeo = new THREE.BoxGeometry(2.85, 0.22, 0.7);
    const floodConeGeo = new THREE.ConeGeometry(8.5, 16.5, 14, 1, true);
    const floodShaft = createVolumetricShaftMaterial({
      color: '#fde68a',
      opacity: 0.14,
      falloff: 2.35,
      enabled: true,
    });
    volumetricUniformsList.push(floodShaft.uniforms);

    const poleIndices: number[] = [];
    for (let i = 0; i < spline.samples.length; i += 24) poleIndices.push(i);
    const pCount = poleIndices.length;

    const iPeds = new THREE.InstancedMesh(poleBaseGeo, concreteMat, pCount);
    const iPoles = new THREE.InstancedMesh(poleGeo, poleMat, pCount);
    const iArms = new THREE.InstancedMesh(armGeo, poleMat, pCount);
    const iHoods = new THREE.InstancedMesh(hoodGeo, poleMat, pCount);
    const iHeads = new THREE.InstancedMesh(headGeo, lampMat, pCount);
    const iBeams = new THREE.InstancedMesh(floodConeGeo, floodShaft.material, pCount);
    iPeds.castShadow = !options.isSoftwareGl;
    iPeds.receiveShadow = true;
    iPoles.castShadow = !options.isSoftwareGl;
    iArms.castShadow = !options.isSoftwareGl;
    iHoods.castShadow = !options.isSoftwareGl;

    const baseObj = new THREE.Object3D();
    const localMat = new THREE.Matrix4();
    const outMat = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const eul = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);

    poleIndices.forEach((sampleIdx, idx) => {
      const sp = spline.samples[sampleIdx];
      const side = (sampleIdx / 24) % 2 === 0 ? 1 : -1;
      const baseLat = side * (hw + 7.6);
      baseObj.position.set(
        sp.x + sp.nx * baseLat,
        sp.y + baseLat * Math.sin(sp.bankAngle) - 0.15,
        sp.z + sp.nz * baseLat
      );
      baseObj.rotation.set(0, Math.atan2(sp.nx * -side, sp.nz * -side), 0);
      baseObj.scale.set(1, 1, 1);
      baseObj.updateMatrix();

      localMat.compose(new THREE.Vector3(0, 0.65, 0), q.identity(), one);
      iPeds.setMatrixAt(idx, outMat.multiplyMatrices(baseObj.matrix, localMat));

      localMat.compose(new THREE.Vector3(0, 7.4, 0), q.identity(), one);
      iPoles.setMatrixAt(idx, outMat.multiplyMatrices(baseObj.matrix, localMat));

      eul.set(0, Math.PI * 0.5, 0);
      localMat.compose(new THREE.Vector3(0, 14.1, 1.15), q.setFromEuler(eul), one);
      iArms.setMatrixAt(idx, outMat.multiplyMatrices(baseObj.matrix, localMat));

      eul.set(0.28, 0, 0);
      localMat.compose(new THREE.Vector3(0, 14.25, 2.25), q.setFromEuler(eul), one);
      iHoods.setMatrixAt(idx, outMat.multiplyMatrices(baseObj.matrix, localMat));

      localMat.compose(new THREE.Vector3(0, 14.05, 2.28), q.setFromEuler(eul), one);
      iHeads.setMatrixAt(idx, outMat.multiplyMatrices(baseObj.matrix, localMat));

      eul.set(-0.28, 0, 0);
      localMat.compose(new THREE.Vector3(0, 6.2, 4.4), q.setFromEuler(eul), one);
      iBeams.setMatrixAt(idx, outMat.multiplyMatrices(baseObj.matrix, localMat));
    });

    for (const im of [iPeds, iPoles, iArms, iHoods, iHeads, iBeams]) {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      im.updateMatrix();
      group.add(im);
    }
    glowObjects.push(iHeads, iBeams);
    fastHideObjects.push(iBeams);
    disposables.push(poleMat, lampMat, poleBaseGeo, poleGeo, armGeo, hoodGeo, headGeo, floodConeGeo, floodShaft.material);
  }

  // 8. Terrain Mesh with Photoscanned Sunlit Grass/Scrub + Natural Elevation Blend
  const terrainSize = 680;
  const segs = options.isSoftwareGl ? 68 : 96;
  const tGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, segs, segs);
  tGeo.rotateX(-Math.PI / 2);
  const posAttr = tGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);
  const colGround = new THREE.Color(config.groundColor).lerp(new THREE.Color('#ffffff'), 0.35);
  const colAlt = new THREE.Color(config.groundAltColor).lerp(new THREE.Color('#f5efe0'), 0.25);
  const colRock = new THREE.Color(config.rockColor);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i) - 85;
    const y = getTerrainHeightAroundTrack(spline, x, z, config);
    posAttr.setXYZ(i, x, y, z);

    const elevNorm = Math.max(0, Math.min(1, (y + 2) / 16));
    if (elevNorm > 0.62) {
      tmpColor.copy(colAlt).lerp(colRock, (elevNorm - 0.62) / 0.38);
    } else {
      tmpColor.copy(colGround).lerp(colAlt, elevNorm / 0.62);
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }
  tGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  tGeo.computeVertexNormals();

  const tMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: config.id === 'canyon' ? tex.rockAlbedo : tex.terrainGrassAlbedo,
    normalMap: tex.rockNormal,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness: config.id === 'alpine' ? 0.88 : 0.96,
    metalness: 0.0,
    envMapIntensity: 0.52,
  });
  // Subsurface scattering across terrain snow packs, sandstone cliffs & sunlit coastal limestone
  sssUniformsList.push(applySubsurfacePbr(tMat, {
    sunDir,
    sssColor:
      config.id === 'alpine' ? '#bfe0ff' :
      config.id === 'canyon' ? '#ff9e5e' :
      config.id === 'twilight' ? '#38bdf8' : '#e8d7a6',
    sssStrength: config.id === 'alpine' ? 0.58 : config.id === 'canyon' ? 0.46 : 0.28,
    wrap: config.id === 'alpine' ? 0.58 : 0.42,
    fresnelStrength: config.id === 'alpine' ? 0.28 : 0.16,
    cacheKey: `terrain-${config.id}`,
    enabled: options.leafTranslucencyEnabled,
  }));
  const terrainMesh = new THREE.Mesh(tGeo, tMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.matrixAutoUpdate = false;
  terrainMesh.updateMatrix();
  group.add(terrainMesh);
  disposables.push(tGeo, tMat);

  // 9. Interactive Water Ripple System (Track Puddles + Upgraded Coastal Ocean Shader)
  const rippleSystem = createWaterRippleSystem({
    sunDir,
    sunColor: config.sunColor,
    waterColor: config.waterColor,
    skyColor: config.skyHorizonColor,
    enabled: options.rippleEnabled,
  });
  disposables.push(rippleSystem.puddleMaterial, rippleSystem.oceanMaterial);

  for (const p of spline.puddlesWorld) {
    const pGeo = new THREE.PlaneGeometry(p.rx * 2, p.rz * 2, 1, 1);
    pGeo.rotateX(-Math.PI / 2);
    const pMesh = new THREE.Mesh(pGeo, rippleSystem.puddleMaterial);
    pMesh.position.set(p.x, p.y, p.z);
    pMesh.rotation.y = Math.atan2(p.tx, p.tz);
    pMesh.renderOrder = 2;
    pMesh.matrixAutoUpdate = false;
    pMesh.updateMatrix();
    group.add(pMesh);
    disposables.push(pGeo);
  }

  if (config.waterLevel !== null) {
    const oceanGeo = new THREE.PlaneGeometry(1400, 1400, 56, 56);
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMesh = new THREE.Mesh(oceanGeo, rippleSystem.oceanMaterial);
    oceanMesh.position.set(0, config.waterLevel, -80);
    oceanMesh.matrixAutoUpdate = false;
    oceanMesh.updateMatrix();
    group.add(oceanMesh);
    disposables.push(oceanGeo);
  }

  // 10. Photorealistic Multi-Branch Trees with 512px Alpha-Cutout Botanical Leaf-Spray Cards,
  //     Spherical Wrap-Lighting Normals, Bark Texture, Interior AO, Wind Flutter & Backlit SSS
  const treeCount = Math.floor(200 * config.foliageDensity);
  const isAlpine = config.id === 'alpine';

  // Procedural bark albedo texture (vertical furrows + lichen speckles)
  const barkCanvas = document.createElement('canvas');
  barkCanvas.width = 256;
  barkCanvas.height = 256;
  const bkCtx = barkCanvas.getContext('2d')!;
  bkCtx.fillStyle = '#4a3728';
  bkCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const bx = Math.abs(Math.sin(i * 19.7)) * 256;
    const by = Math.abs(Math.cos(i * 31.3)) * 256;
    const bw = 2 + (i % 4);
    const bh = 24 + (i % 48);
    bkCtx.fillStyle = i % 3 === 0 ? 'rgba(28,19,12,0.55)' : i % 5 === 0 ? 'rgba(98,84,62,0.38)' : 'rgba(72,56,38,0.42)';
    bkCtx.fillRect(bx, by, bw, bh);
  }
  const barkTex = new THREE.CanvasTexture(barkCanvas);
  barkTex.colorSpace = THREE.SRGBColorSpace;
  barkTex.wrapS = THREE.RepeatWrapping;
  barkTex.wrapT = THREE.RepeatWrapping;
  barkTex.repeat.set(1, 3);
  disposables.push(barkTex);

  // High-resolution 512px alpha-cutout botanical leaf spray / pine frond texture
  const leafCanvas = document.createElement('canvas');
  leafCanvas.width = 512;
  leafCanvas.height = 512;
  const lCtx = leafCanvas.getContext('2d')!;
  lCtx.clearRect(0, 0, 512, 512);

  if (isAlpine) {
    // Crisp layered evergreen pine needle bough spray
    lCtx.strokeStyle = '#3b2b1d';
    lCtx.lineWidth = 6;
    lCtx.beginPath();
    lCtx.moveTo(256, 480);
    lCtx.lineTo(256, 42);
    lCtx.stroke();
    for (let k = 0; k < 280; k++) {
      const f = k / 280;
      const sy = 460 - f * 400;
      const side = k % 2 === 0 ? 1 : -1;
      const span = Math.sin(Math.pow(f, 0.72) * Math.PI) * 195 + 24;
      const angle = (side * (0.45 + Math.abs(Math.sin(k * 7.3)) * 0.45));
      const ex = 256 + Math.sin(angle) * span;
      const ey = sy - Math.cos(angle) * span * 0.48;
      const shade = Math.floor(165 + f * 70 + (k % 3) * 12);
      lCtx.strokeStyle = `rgb(${Math.floor(shade * 0.68)}, ${Math.min(255, shade)}, ${Math.floor(shade * 0.62)})`;
      lCtx.lineWidth = 4.2 - f * 1.4;
      lCtx.beginPath();
      lCtx.moveTo(256, sy);
      lCtx.lineTo(ex, ey);
      lCtx.stroke();
    }
  } else {
    // Lush organic overlapping veined deciduous/olive leaf cluster spray
    // Subtle dark woody twigs radiating from center
    lCtx.strokeStyle = '#3d2e20';
    lCtx.lineWidth = 5;
    for (let tw = 0; tw < 7; tw++) {
      const a = (tw / 7) * Math.PI * 2 + 0.3;
      lCtx.beginPath();
      lCtx.moveTo(256, 286);
      lCtx.quadraticCurveTo(
        256 + Math.cos(a) * 90,
        266 + Math.sin(a) * 85,
        256 + Math.cos(a) * 175,
        256 + Math.sin(a) * 165
      );
      lCtx.stroke();
    }
    // 105 crisp pointed almond/olive/oak leaves with central midrib veins
    for (let k = 0; k < 105; k++) {
      const r1 = Math.sin(k * 12.9898) * 43758.5453;
      const u1 = r1 - Math.floor(r1);
      const r2 = Math.sin(k * 78.233 + 1.7) * 24634.6345;
      const u2 = r2 - Math.floor(r2);
      const ang = u1 * Math.PI * 2;
      const rad = Math.sqrt(u2) * 192;
      const lx = 256 + Math.cos(ang) * rad;
      const ly = 256 + Math.sin(ang) * rad;
      const leafRot = ang + (u1 - 0.5) * 1.1;
      const lw = 28 + (k % 5) * 6;
      const lh = 13 + (k % 4) * 3.5;
      // Brighter leaves near outer sunlit tips, richer shade toward interior
      const bright = Math.round(125 + (rad / 192) * 108 + (u2 - 0.5) * 28);
      const rr = Math.min(255, Math.round(bright * 0.86));
      const gg = Math.min(255, bright);
      const bb = Math.min(255, Math.round(bright * 0.72));

      lCtx.save();
      lCtx.translate(lx, ly);
      lCtx.rotate(leafRot);
      lCtx.fillStyle = `rgb(${rr},${gg},${bb})`;
      lCtx.beginPath();
      lCtx.moveTo(-lw * 0.55, 0);
      lCtx.quadraticCurveTo(0, -lh, lw * 0.65, 0);
      lCtx.quadraticCurveTo(0, lh, -lw * 0.55, 0);
      lCtx.closePath();
      lCtx.fill();
      // Subtle sunlit central vein highlight
      lCtx.strokeStyle = `rgba(255,255,220,0.34)`;
      lCtx.lineWidth = 1.4;
      lCtx.beginPath();
      lCtx.moveTo(-lw * 0.48, 0);
      lCtx.lineTo(lw * 0.55, 0);
      lCtx.stroke();
      lCtx.restore();
    }
  }
  const botanicalLeafTex = new THREE.CanvasTexture(leafCanvas);
  botanicalLeafTex.colorSpace = THREE.SRGBColorSpace;
  botanicalLeafTex.anisotropy = 4;
  disposables.push(botanicalLeafTex);

  // Build detailed tapered multi-level branching trunk (buttress roots + trunk + primary + secondary limbs)
  const trunkParts: THREE.BufferGeometry[] = [];
  const mainTrunk = new THREE.CylinderGeometry(isAlpine ? 0.10 : 0.19, 0.46, isAlpine ? 8.6 : 4.8, 9, 4);
  mainTrunk.translate(0, isAlpine ? 4.3 : 2.4, 0);
  // Subtle organic curve along trunk height
  const mtPos = mainTrunk.attributes.position as THREE.BufferAttribute;
  for (let v = 0; v < mtPos.count; v++) {
    const yy = mtPos.getY(v);
    mtPos.setX(v, mtPos.getX(v) + Math.sin(yy * 0.45) * 0.18);
  }
  trunkParts.push(mainTrunk);

  // Flared root buttresses gripping ground naturally
  for (let r = 0; r < 5; r++) {
    const ra = (r / 5) * Math.PI * 2 + 0.2;
    const root = new THREE.CylinderGeometry(0.11, 0.26, 1.35, 6);
    root.translate(0, 0.65, 0);
    root.rotateZ(0.72);
    root.rotateY(ra);
    root.translate(0, -0.05, 0);
    trunkParts.push(root);
  }

  // Primary & secondary spreading limbs
  const limbAnchors: Array<[number, number, number, number]> = [];
  const branchCount = isAlpine ? 8 : 5;
  for (let b = 0; b < branchCount; b++) {
    const ba = (b / branchCount) * Math.PI * 2 + (b % 2) * 0.35;
    const by = isAlpine ? 2.4 + b * 0.72 : 2.9 + (b % 3) * 0.45;
    const blen = isAlpine ? 2.1 - (b / branchCount) * 1.15 : 2.5 + (b % 2) * 0.45;
    const tilt = isAlpine ? 1.15 : 0.56 + (b % 2) * 0.14;
    const limb = new THREE.CylinderGeometry(0.06, 0.16, blen, 6);
    limb.translate(0, blen * 0.5, 0);
    limb.rotateZ(tilt);
    limb.rotateY(ba);
    limb.translate(0, by, 0);
    trunkParts.push(limb);

    const tipX = Math.sin(tilt) * blen * Math.cos(ba);
    const tipY = by + Math.cos(tilt) * blen;
    const tipZ = -Math.sin(tilt) * blen * Math.sin(ba);
    limbAnchors.push([tipX, tipY, tipZ, isAlpine ? 1.45 - (b / branchCount) * 0.4 : 1.72]);
    if (!isAlpine) {
      // Forked secondary twig
      const subA = ba + 0.55;
      const subTilt = tilt + 0.38;
      const subLen = 1.45;
      const twig = new THREE.CylinderGeometry(0.035, 0.08, subLen, 5);
      twig.translate(0, subLen * 0.5, 0);
      twig.rotateZ(subTilt);
      twig.rotateY(subA);
      twig.translate(tipX * 0.62, by + (tipY - by) * 0.62, tipZ * 0.62);
      trunkParts.push(twig);
    }
  }

  const tPosArr: number[] = [];
  const tUvArr: number[] = [];
  const tIdxArr: number[] = [];
  for (const part of trunkParts) {
    const nonIdx = part.index ? part.toNonIndexed() : part;
    const p = nonIdx.attributes.position as THREE.BufferAttribute;
    const u = nonIdx.attributes.uv as THREE.BufferAttribute;
    const vOff = tPosArr.length / 3;
    for (let v = 0; v < p.count; v++) {
      tPosArr.push(p.getX(v), p.getY(v), p.getZ(v));
      tUvArr.push(u ? u.getX(v) : 0, u ? u.getY(v) : 0);
    }
    for (let k = 0; k < p.count; k++) tIdxArr.push(k + vOff);
    if (nonIdx !== part) nonIdx.dispose();
    part.dispose();
  }
  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPosArr, 3));
  trunkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUvArr, 2));
  trunkGeo.setIndex(tIdxArr);
  trunkGeo.computeVertexNormals();
  const trunkMat = new THREE.MeshStandardMaterial({
    color: '#c4ab93',
    map: barkTex,
    roughness: 0.94,
    metalness: 0.02,
  });

  // Build lush overlapping botanical leaf-card canopy with SPHERICAL OUTWARD NORMALS
  // so sunlight wraps smoothly across the crown instead of showing flat card seams!
  const crownPos: number[] = [];
  const crownNorm: number[] = [];
  const crownUv: number[] = [];
  const crownCol: number[] = [];
  const crownIdx: number[] = [];
  const crownCenterY = isAlpine ? 5.2 : 5.4;

  const pushLeafCard = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    rx: number,
    ry: number,
    rz: number,
    shadeBoost: number
  ) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
    const vOff = crownPos.length / 3;
    // Slight curved V-bend on each card so it looks lush & sculptural from every viewing angle
    const corners: Array<[number, number, number, number, number]> = [
      [-w * 0.5, -h * 0.5, -0.14 * w, 0, 0],
      [w * 0.5, -h * 0.5, -0.14 * w, 1, 0],
      [0, h * 0.5, 0.16 * w, 0.5, 1],
      [-w * 0.5, h * 0.5, -0.06 * w, 0, 1],
      [w * 0.5, h * 0.5, -0.06 * w, 1, 1],
    ];
    const tmpV = new THREE.Vector3();
    for (const [lx, ly, lz, lu, lv] of corners) {
      tmpV.set(lx, ly, lz).applyQuaternion(q);
      const wx = cx + tmpV.x;
      const wy = cy + tmpV.y;
      const wz = cz + tmpV.z;
      crownPos.push(wx, wy, wz);
      crownUv.push(lu, lv);
      // Spherical outward normal centered inside the crown for silky golden-hour wrap lighting
      const nx = wx;
      const ny = (wy - crownCenterY) * 1.15 + 1.0;
      const nz = wz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      crownNorm.push(nx / nl, ny / nl, nz / nl);
      // Natural botanical interior AO + crisp sunlit canopy tips
      const distOut = Math.hypot(wx, (wy - crownCenterY) * 0.85, wz);
      const ao = THREE.MathUtils.clamp(shadeBoost * (0.48 + Math.min(0.46, distOut * 0.16) + (wy - crownCenterY) * 0.06), 0.42, 0.98);
      crownCol.push(ao * 0.96, ao * 1.0, ao * 0.88);
    }
    crownIdx.push(vOff + 0, vOff + 1, vOff + 2);
    crownIdx.push(vOff + 0, vOff + 2, vOff + 3);
    crownIdx.push(vOff + 2, vOff + 1, vOff + 4);
  };

  if (isAlpine) {
    // 7 drooping layered spruce bough tiers spiraling around the conifer trunk
    for (let tier = 0; tier < 7; tier++) {
      const f = tier / 6;
      const y = 2.25 + f * 6.35;
      const radius = 2.85 * (1 - f * 0.72) + 0.35;
      const cardsInTier = Math.max(4, Math.round(9 - f * 4));
      for (let c = 0; c < cardsInTier; c++) {
        const ang = (c / cardsInTier) * Math.PI * 2 + tier * 0.65;
        const dist = radius * 0.48;
        pushLeafCard(
          Math.cos(ang) * dist,
          y,
          Math.sin(ang) * dist,
          radius * 1.52,
          radius * 1.28,
          -1.02 + f * 0.14,
          -ang + Math.PI * 0.5,
          0,
          0.84 + f * 0.38
        );
      }
    }
    // Crown tip fronds
    pushLeafCard(0, 8.9, 0, 1.2, 1.65, 0, 0, 0, 1.15);
    pushLeafCard(0, 8.9, 0, 1.2, 1.65, 0, Math.PI * 0.5, 0, 1.15);
  } else {
    // Lush Mediterranean broadleaf crown: 42 overlapping curved botanical leaf cards anchored to limbs!
    const anchors = [
      ...limbAnchors,
      [0, 6.25, 0, 1.95],
      [0.9, 6.9, 0.7, 1.48],
      [-0.85, 6.75, -0.75, 1.5],
      [0, 7.35, 0.1, 1.35],
    ];
    anchors.forEach(([ax, ay, az, ar], ai) => {
      for (let k = 0; k < 4; k++) {
        const ka = (k / 4) * Math.PI * 2 + ai * 1.13;
        const tiltX = ((k % 2 === 0 ? 1 : -1) * 0.42) + Math.sin(ai + k) * 0.25;
        const tiltZ = Math.cos(ai * 1.7 + k) * 0.32;
        const off = ar * 0.26;
        pushLeafCard(
          ax + Math.cos(ka) * off,
          ay + ((k % 3) - 1) * 0.26,
          az + Math.sin(ka) * off,
          ar * 1.88,
          ar * 1.74,
          tiltX,
          ka,
          tiltZ,
          ay > 6.2 ? 1.12 : 0.96
        );
      }
    });
  }

  const mergedCrownGeo = new THREE.BufferGeometry();
  mergedCrownGeo.setAttribute('position', new THREE.Float32BufferAttribute(crownPos, 3));
  mergedCrownGeo.setAttribute('normal', new THREE.Float32BufferAttribute(crownNorm, 3));
  mergedCrownGeo.setAttribute('uv', new THREE.Float32BufferAttribute(crownUv, 2));
  mergedCrownGeo.setAttribute('color', new THREE.Float32BufferAttribute(crownCol, 3));
  mergedCrownGeo.setIndex(crownIdx);

  // Translucent wind-fluttering botanical leaf material connected to Graphics leafUniforms!
  const leafUniforms = createLeafTranslucencyMaterial({
    baseColor: config.foliageBaseColor,
    backlitColor: config.foliageBacklitColor,
    sunDir,
    enabled: options.leafTranslucencyEnabled,
    leafMap: botanicalLeafTex,
  }).uniforms;

  const canopyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: botanicalLeafTex,
    alphaTest: 0.28,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.01,
    envMapIntensity: 0.78,
    side: THREE.DoubleSide,
  });
  canopyMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = leafUniforms.uTime;
    shader.uniforms.uSunDir = leafUniforms.uSunDir;
    shader.uniforms.uBacklitColor = leafUniforms.uBacklitColor;
    shader.uniforms.uTranslucencyEnabled = leafUniforms.uTranslucencyEnabled;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec3 vCanopyWorldPos;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float swayMask = smoothstep(2.6, 7.2, position.y);
        float phaseOff = 0.0;
        #ifdef USE_INSTANCING
          phaseOff = instanceMatrix[3].x * 0.14 + instanceMatrix[3].z * 0.12;
        #endif
        transformed.x += sin(uTime * 1.9 + position.y * 0.7 + phaseOff) * 0.18 * swayMask;
        transformed.z += cos(uTime * 1.5 + position.x * 0.6 + phaseOff) * 0.11 * swayMask;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 cWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cWp = instanceMatrix * cWp;
        #endif
        vCanopyWorldPos = (modelMatrix * cWp).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform vec3 uSunDir;\nuniform vec3 uBacklitColor;\nuniform float uTranslucencyEnabled;\nvarying vec3 vCanopyWorldPos;`
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uTranslucencyEnabled > 0.5) {
          vec3 Vc = normalize(cameraPosition - vCanopyWorldPos);
          float sss = pow(clamp(dot(Vc, -uSunDir), 0.0, 1.0), 3.0);
          outgoingLight += uBacklitColor * sss * 0.26;
        }
        #include <opaque_fragment>`
      );
  };
  canopyMat.customProgramCacheKey = () => 'apex-botanical-canopy-v4';

  // Sculpted Mediterranean Cypress built from layered intersecting leaf-spray tiers (not a solid cone!)
  const cypPos: number[] = [];
  const cypUv: number[] = [];
  const cypIdx: number[] = [];
  for (let tier = 0; tier < 8; tier++) {
    const f = tier / 7;
    const y = 1.6 + f * 9.8;
    const r = Math.sin(f * Math.PI * 0.88 + 0.25) * 1.55 * (1 - f * 0.28) + 0.35;
    for (let c = 0; c < 3; c++) {
      const ang = (c / 3) * Math.PI + tier * 0.52;
      const vOff = cypPos.length / 3;
      const dx = Math.cos(ang) * r;
      const dz = Math.sin(ang) * r;
      cypPos.push(-dx, y - 1.15, -dz, dx, y - 1.15, dz, dx, y + 1.45, dz, -dx, y + 1.45, -dz);
      cypUv.push(0, 0, 1, 0, 1, 1, 0, 1);
      cypIdx.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
    }
  }
  const cypressGeo = new THREE.BufferGeometry();
  cypressGeo.setAttribute('position', new THREE.Float32BufferAttribute(cypPos, 3));
  cypressGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cypUv, 2));
  cypressGeo.setIndex(cypIdx);
  cypressGeo.computeVertexNormals();
  const cypressMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(config.foliageBaseColor).lerp(new THREE.Color('#22492d'), 0.32),
    map: botanicalLeafTex,
    alphaTest: 0.28,
    roughness: 0.84,
    metalness: 0.01,
    envMapIntensity: 0.72,
    side: THREE.DoubleSide,
  });

  // Grounding organic shrub clusters built from crossed botanical leaf cards (no blob spheres!)
  const shPosArr: number[] = [];
  const shUvArr: number[] = [];
  const shIdxArr: number[] = [];
  for (let s = 0; s < 4; s++) {
    const sa = (s / 4) * Math.PI + 0.25;
    const vOff = shPosArr.length / 3;
    const dx = Math.cos(sa) * 1.15;
    const dz = Math.sin(sa) * 1.15;
    shPosArr.push(-dx, -0.24, -dz, dx, -0.24, dz, dx, 1.25, dz, -dx, 1.25, -dz);
    shUvArr.push(0, 0, 1, 0, 1, 1, 0, 1);
    shIdxArr.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
  }
  const shrubGeo = new THREE.BufferGeometry();
  shrubGeo.setAttribute('position', new THREE.Float32BufferAttribute(shPosArr, 3));
  shrubGeo.setAttribute('uv', new THREE.Float32BufferAttribute(shUvArr, 2));
  shrubGeo.setIndex(shIdxArr);
  shrubGeo.computeVertexNormals();
  const shrubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: botanicalLeafTex,
    alphaTest: 0.28,
    roughness: 0.86,
    metalness: 0.01,
    envMapIntensity: 0.72,
    side: THREE.DoubleSide,
  });

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const canopies = new THREE.InstancedMesh(mergedCrownGeo, canopyMat, treeCount);
  const cypresses = new THREE.InstancedMesh(cypressGeo, cypressMat, 80);
  const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, 140);
  trunks.castShadow = !options.isSoftwareGl;
  canopies.castShadow = !options.isSoftwareGl;
  canopies.receiveShadow = true;
  cypresses.castShadow = !options.isSoftwareGl;
  shrubs.receiveShadow = true;

  const cBase = new THREE.Color(config.foliageBaseColor).lerp(new THREE.Color('#1d4023'), 0.34);
  const cTip = new THREE.Color(config.foliageTipColor).lerp(new THREE.Color('#4d6b2e'), 0.36);
  const cWarm = new THREE.Color(config.id === 'canyon' ? '#9c631c' : config.id === 'alpine' ? '#2e5938' : '#657830');
  const cInst = new THREE.Color();
  let placed = 0;
  let cypPlaced = 0;
  let shPlaced = 0;

  for (let i = 0; i < spline.samples.length && placed < treeCount; i += 2) {
    const sp = spline.samples[i];
    const side = (i % 4 === 0) ? 1 : -1;
    const seed = Math.sin(i * 91.7 + config.id.length * 13.3) * 43758.5;
    const frac = seed - Math.floor(seed);
    const dist = hw + 9.2 + frac * 50;
    const tx = sp.x + sp.nx * side * dist;
    const tz = sp.z + sp.nz * side * dist;
    const ty = getTerrainHeightAroundTrack(spline, tx, tz, config);
    if (config.waterLevel !== null && ty < config.waterLevel + 0.6) continue;

    // Grounding shrub clusters closer to track barrier (sunk firmly into sloped terrain)
    if (shPlaced < 140 && i % 2 === 0) {
      const sd = hw + 6.8 + frac * 8.5;
      const sx = sp.x - sp.nx * side * sd;
      const sz = sp.z - sp.nz * side * sd;
      const sy = getTerrainHeightAroundTrack(spline, sx, sz, config);
      if (config.waterLevel === null || sy > config.waterLevel + 0.5) {
        dummy.position.set(sx, sy - 0.14, sz);
        dummy.rotation.set(0, frac * Math.PI * 2, 0);
        const ss = 0.7 + frac * 0.75;
        dummy.scale.set(ss, ss * (0.85 + frac * 0.3), ss);
        dummy.updateMatrix();
        shrubs.setMatrixAt(shPlaced, dummy.matrix);
        cInst.copy(cBase).lerp(cWarm, frac * 0.45);
        shrubs.setColorAt(shPlaced, cInst);
        shPlaced++;
      }
    }

    if (config.id !== 'canyon' && config.id !== 'alpine' && frac > 0.68 && cypPlaced < 80) {
      const s = 0.85 + (frac - 0.68) * 1.45;
      dummy.position.set(tx, ty - 0.65, tz);
      dummy.rotation.set((frac - 0.8) * 0.04, frac * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.95 + frac * 0.28), s);
      dummy.updateMatrix();
      cypresses.setMatrixAt(cypPlaced++, dummy.matrix);
      continue;
    }

    const scale = 0.92 + (frac * 0.76);
    dummy.position.set(tx, ty - 0.68, tz);
    dummy.rotation.set((frac - 0.5) * 0.04, frac * Math.PI * 2, (frac - 0.5) * 0.04);
    dummy.scale.set(scale, scale * (0.96 + frac * 0.28), scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    canopies.setMatrixAt(placed, dummy.matrix);

    cInst.copy(cBase).lerp(frac > 0.55 ? cWarm : cTip, frac * 0.72);
    canopies.setColorAt(placed, cInst);
    placed++;
  }
  trunks.count = placed;
  canopies.count = placed;
  cypresses.count = cypPlaced;
  shrubs.count = shPlaced;
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  cypresses.instanceMatrix.needsUpdate = true;
  shrubs.instanceMatrix.needsUpdate = true;
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
  trunks.computeBoundingSphere();
  canopies.computeBoundingSphere();
  cypresses.computeBoundingSphere();
  shrubs.computeBoundingSphere();
  trunks.matrixAutoUpdate = false;
  canopies.matrixAutoUpdate = false;
  cypresses.matrixAutoUpdate = false;
  shrubs.matrixAutoUpdate = false;
  trunks.updateMatrix();
  canopies.updateMatrix();
  cypresses.updateMatrix();
  shrubs.updateMatrix();
  group.add(trunks, canopies, cypresses, shrubs);
  disposables.push(trunkGeo, trunkMat, mergedCrownGeo, canopyMat, cypressGeo, cypressMat, shrubGeo, shrubMat);

  // 10b. High-Contrast Outer Corner Chevron Arrow Boards (grounded onto steel posts above outer rail!)
  const chevCanvas = document.createElement('canvas');
  chevCanvas.width = 128;
  chevCanvas.height = 64;
  const chCtx = chevCanvas.getContext('2d')!;
  chCtx.fillStyle = '#0f172a';
  chCtx.fillRect(0, 0, 128, 64);
  chCtx.strokeStyle = '#f59e0b';
  chCtx.lineWidth = 14;
  chCtx.beginPath();
  chCtx.moveTo(28, 10);
  chCtx.lineTo(66, 32);
  chCtx.lineTo(28, 54);
  chCtx.moveTo(68, 10);
  chCtx.lineTo(106, 32);
  chCtx.lineTo(68, 54);
  chCtx.stroke();
  const chevTex = new THREE.CanvasTexture(chevCanvas);
  chevTex.colorSpace = THREE.SRGBColorSpace;
  const chevGeo = new THREE.BoxGeometry(2.1, 1.0, 0.1);
  const chevPostGeo = new THREE.CylinderGeometry(0.055, 0.065, 1.65, 6);
  const chevPostMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.6 });
  const chevMat = registerEmissive(new THREE.MeshStandardMaterial({
    map: chevTex,
    emissive: '#f59e0b',
    emissiveIntensity: config.hasFloodlights ? 0.55 : 0.08,
    roughness: 0.45,
  }));
  const chevrons = new THREE.InstancedMesh(chevGeo, chevMat, 48);
  const chevPosts = new THREE.InstancedMesh(chevPostGeo, chevPostMat, 48);
  chevrons.castShadow = !options.isSoftwareGl;
  chevPosts.castShadow = !options.isSoftwareGl;
  let chIdx = 0;
  for (let i = 0; i < spline.samples.length && chIdx < 48; i += 6) {
    const sp = spline.samples[i];
    if (Math.abs(sp.curvature) < 0.015) continue;
    const outSide = sp.curvature > 0 ? -1 : 1;
    const lat = outSide * (hw + 5.38);
    const baseY = sp.y + lat * Math.sin(sp.bankAngle);
    const rotY = Math.atan2(-sp.nx * outSide, -sp.nz * outSide);
    dummy.position.set(sp.x + sp.nx * lat, baseY + 1.48, sp.z + sp.nz * lat);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    chevrons.setMatrixAt(chIdx, dummy.matrix);

    dummy.position.set(sp.x + sp.nx * lat, baseY + 0.72, sp.z + sp.nz * lat);
    dummy.updateMatrix();
    chevPosts.setMatrixAt(chIdx, dummy.matrix);
    chIdx++;
  }
  chevrons.count = chIdx;
  chevPosts.count = chIdx;
  chevrons.instanceMatrix.needsUpdate = true;
  chevPosts.instanceMatrix.needsUpdate = true;
  chevrons.computeBoundingSphere();
  chevPosts.computeBoundingSphere();
  chevrons.matrixAutoUpdate = false;
  chevPosts.matrixAutoUpdate = false;
  chevrons.updateMatrix();
  chevPosts.updateMatrix();
  group.add(chevrons, chevPosts);
  disposables.push(chevTex, chevGeo, chevMat, chevPostGeo, chevPostMat);

  // 10c. Upgraded Architectural Buildings & Hero Landmarks for EVERY Circuit!
  if (config.id === 'coastal' || config.id === 'alpine') {
    const isCoastal = config.id === 'coastal';
    // Detailed 512px facade texture: stucco/cedar walls, arched/mullioned windows, shutters, cornice & stone base
    const fCanvas = document.createElement('canvas');
    fCanvas.width = 256;
    fCanvas.height = 256;
    const fCtx = fCanvas.getContext('2d')!;
    const wCanvas = document.createElement('canvas');
    wCanvas.width = 256;
    wCanvas.height = 256;
    const wGlowCtx = wCanvas.getContext('2d')!;
    wGlowCtx.fillStyle = '#000000';
    wGlowCtx.fillRect(0, 0, 256, 256);

    if (isCoastal) {
      fCtx.fillStyle = '#f2e6cf';
      fCtx.fillRect(0, 0, 256, 256);
      // Warm stone dado base
      fCtx.fillStyle = '#a89f91';
      fCtx.fillRect(0, 200, 256, 56);
      fCtx.fillStyle = '#d6c7ad';
      fCtx.fillRect(0, 124, 256, 8);
      fCtx.fillRect(0, 0, 256, 10);
      // Plaster grain
      for (let g = 0; g < 600; g++) {
        const gx = (g * 73) % 256;
        const gy = (g * 41) % 200;
        fCtx.fillStyle = g % 2 === 0 ? 'rgba(180,150,115,0.12)' : 'rgba(255,250,240,0.16)';
        fCtx.fillRect(gx, gy, 4, 3);
      }
      // Mediterranean arched windows with teal/green shutters
      for (let row = 0; row < 2; row++) {
        const wy = row === 0 ? 36 : 148;
        for (let col = 0; col < 3; col++) {
          const wx = 26 + col * 78;
          // Shutters
          fCtx.fillStyle = '#3d6e66';
          fCtx.fillRect(wx - 10, wy, 10, 44);
          fCtx.fillRect(wx + 28, wy, 10, 44);
          // Dark window arch
          fCtx.fillStyle = '#24303e';
          fCtx.fillRect(wx, wy + 8, 28, 36);
          fCtx.beginPath();
          fCtx.arc(wx + 14, wy + 8, 14, Math.PI, 0);
          fCtx.fill();
          // Window mullions
          fCtx.fillStyle = '#f8fafc';
          fCtx.fillRect(wx + 13, wy, 2, 44);
          fCtx.fillRect(wx, wy + 24, 28, 2);
          // Subtle warm interior window glow
          if ((row + col) % 2 === 0) {
            wGlowCtx.fillStyle = '#fcd34d';
            wGlowCtx.fillRect(wx + 2, wy + 8, 24, 32);
          }
        }
      }
    } else {
      // Alpine cedar timber & fieldstone chalet facade
      fCtx.fillStyle = '#7c4e2d';
      fCtx.fillRect(0, 0, 256, 158);
      // Horizontal log siding lines
      fCtx.fillStyle = 'rgba(42,24,12,0.35)';
      for (let y = 8; y < 158; y += 12) fCtx.fillRect(0, y, 256, 2);
      // Lower fieldstone masonry base
      fCtx.fillStyle = '#6b7280';
      fCtx.fillRect(0, 158, 256, 98);
      for (let y = 162; y < 252; y += 18) {
        for (let x = ((y / 18) % 2) * 12; x < 256; x += 26) {
          fCtx.fillStyle = (x + y) % 3 === 0 ? '#7f8794' : '#565d68';
          fCtx.fillRect(x, y, 22, 14);
        }
      }
      // Warm lit mullioned chalet windows with wooden shutters
      for (let col = 0; col < 3; col++) {
        const wx = 26 + col * 78;
        fCtx.fillStyle = '#3b2414';
        fCtx.fillRect(wx - 9, 52, 9, 46);
        fCtx.fillRect(wx + 32, 52, 9, 46);
        fCtx.fillStyle = '#fef3c7';
        fCtx.fillRect(wx, 52, 32, 46);
        fCtx.fillStyle = '#5a361d';
        fCtx.fillRect(wx + 15, 52, 2, 46);
        fCtx.fillRect(wx, 74, 32, 2);
        wGlowCtx.fillStyle = '#fbbf24';
        wGlowCtx.fillRect(wx + 2, 54, 28, 42);
      }
      // Timber door below
      fCtx.fillStyle = '#3f2615';
      fCtx.fillRect(108, 186, 40, 68);
    }

    const facadeTex = new THREE.CanvasTexture(fCanvas);
    facadeTex.colorSpace = THREE.SRGBColorSpace;
    const facadeGlowTex = new THREE.CanvasTexture(wCanvas);
    facadeGlowTex.colorSpace = THREE.SRGBColorSpace;

    // Grounded foundation plinth extends deep downward (-6m) so buildings never float on steep slopes!
    const plinthGeo = new THREE.BoxGeometry(9.6, 7.0, 7.4);
    plinthGeo.translate(0, -3.2, 0);
    const villaWallGeo = new THREE.BoxGeometry(9.0, 6.0, 6.6);
    villaWallGeo.translate(0, 3.0, 0);
    const villaRoofGeo = new THREE.ConeGeometry(7.6, 3.3, 4);
    villaRoofGeo.rotateY(Math.PI / 4);
    villaRoofGeo.scale(1.16, 1.0, 0.9);
    villaRoofGeo.translate(0, 7.55, 0);
    const balconyGeo = new THREE.BoxGeometry(9.4, 0.35, 1.6);
    balconyGeo.translate(0, 3.1, 3.6);
    const chimneyGeo = new THREE.BoxGeometry(1.1, 2.8, 1.1);
    chimneyGeo.translate(2.4, 8.2, -1.2);

    const vPlinthMat = new THREE.MeshStandardMaterial({ color: isCoastal ? '#9a9285' : '#4b5563', roughness: 0.92, metalness: 0.02 });
    const villaWallMat = registerEmissive(new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: facadeTex,
      emissive: '#ffffff',
      emissiveMap: facadeGlowTex,
      emissiveIntensity: isCoastal ? 0.55 : 1.05,
      roughness: 0.84,
      metalness: 0.02,
    }));
    sssUniformsList.push(applySubsurfacePbr(villaWallMat, {
      sunDir,
      sssColor: isCoastal ? '#fde6c8' : '#ffcf91',
      sssStrength: 0.36,
      fresnelStrength: 0.18,
      cacheKey: `villa-wall-${config.id}`,
      enabled: options.leafTranslucencyEnabled,
    }));
    const villaRoofMat = new THREE.MeshStandardMaterial({
      color: isCoastal ? '#b65332' : '#d6e4f0', // Terracotta / snow-dusted alpine slate
      roughness: isCoastal ? 0.82 : 0.68,
      metalness: 0.04,
    });
    if (!isCoastal) {
      sssUniformsList.push(applySubsurfacePbr(villaRoofMat, {
        sunDir,
        sssColor: '#bae6fd',
        sssStrength: 0.65,
        wrap: 0.6,
        fresnelStrength: 0.32,
        cacheKey: 'snow-roof',
        enabled: options.leafTranslucencyEnabled,
      }));
    }
    const balconyMat = new THREE.MeshStandardMaterial({ color: isCoastal ? '#e7dcc8' : '#5b3a22', roughness: 0.86 });

    const vPlinths = new THREE.InstancedMesh(plinthGeo, vPlinthMat, 26);
    const vWalls = new THREE.InstancedMesh(villaWallGeo, villaWallMat, 26);
    const vRoofs = new THREE.InstancedMesh(villaRoofGeo, villaRoofMat, 26);
    const vBalcs = new THREE.InstancedMesh(balconyGeo, balconyMat, 26);
    const vChims = new THREE.InstancedMesh(chimneyGeo, vPlinthMat, 26);
    vWalls.castShadow = !options.isSoftwareGl;
    vRoofs.castShadow = !options.isSoftwareGl;
    vWalls.receiveShadow = true;
    const tintPalette = isCoastal
      ? ['#fff7ed', '#fef3c7', '#ffedd5', '#f5e6d3', '#fde6d2']
      : ['#ffffff', '#f5ebe0', '#e8dfd5'];
    let vp = 0;
    for (let i = 14; i < spline.samples.length && vp < 26; i += 12) {
      const sp = spline.samples[i];
      const side = vp % 2 === 0 ? 1 : -1;
      const vx = sp.x + sp.nx * side * (hw + 38 + (vp % 3) * 14);
      const vz = sp.z + sp.nz * side * (hw + 38 + (vp % 3) * 14);
      const vy = getTerrainHeightAroundTrack(spline, vx, vz, config);
      if (config.waterLevel !== null && vy < config.waterLevel + 1.8) continue;
      dummy.position.set(vx, vy - 0.15, vz);
      dummy.rotation.set(0, Math.atan2(sp.tx, sp.tz) + (vp % 2 === 0 ? 0.15 : -0.15), 0);
      const sc = 0.85 + (vp % 3) * 0.24;
      dummy.scale.set(sc, sc * (0.94 + (vp % 2) * 0.16), sc);
      dummy.updateMatrix();
      vPlinths.setMatrixAt(vp, dummy.matrix);
      vWalls.setMatrixAt(vp, dummy.matrix);
      vRoofs.setMatrixAt(vp, dummy.matrix);
      vBalcs.setMatrixAt(vp, dummy.matrix);
      vChims.setMatrixAt(vp, dummy.matrix);
      if (isCoastal) vWalls.setColorAt(vp, new THREE.Color(tintPalette[vp % tintPalette.length]));
      vp++;
    }
    for (const im of [vPlinths, vWalls, vRoofs, vBalcs, vChims]) {
      im.count = vp;
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
    }
    if (vWalls.instanceColor) vWalls.instanceColor.needsUpdate = true;
    group.add(vPlinths, vWalls, vRoofs, vBalcs, vChims);
    disposables.push(facadeTex, facadeGlowTex, plinthGeo, villaWallGeo, villaRoofGeo, balconyGeo, chimneyGeo, vPlinthMat, villaWallMat, villaRoofMat, balconyMat);

    // Hero Amalfi Lighthouse with octagonal seawall base, iron gallery balcony & volumetric lantern beam!
    if (isCoastal) {
      const lhGrp = new THREE.Group();
      const lhSp = spline.samples[Math.floor(spline.samples.length * 0.35)];
      const lx = lhSp.x - lhSp.nx * 58;
      const lz = lhSp.z - lhSp.nz * 58;
      const ly = Math.max((config.waterLevel ?? -4) + 1.5, getTerrainHeightAroundTrack(spline, lx, lz, config));
      lhGrp.position.set(lx, ly - 1.2, lz);
      const lhStoneMat = new THREE.MeshStandardMaterial({ color: '#8a857b', roughness: 0.92 });
      const lhTowerMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.72 });
      const lhRedMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.58 });
      const lhIronMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.75, roughness: 0.35 });
      const lhGlowMat = registerEmissive(new THREE.MeshStandardMaterial({ color: '#fffbeb', emissive: '#fde68a', emissiveIntensity: 3.6 }));
      const seawall = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.4, 5.5, 8), lhStoneMat);
      seawall.position.y = 1.2;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 3.3, 22, 14), lhTowerMat);
      body.position.y = 13.0;
      body.castShadow = !options.isSoftwareGl;
      const band1 = new THREE.Mesh(new THREE.CylinderGeometry(2.45, 2.78, 4.4, 14), lhRedMat);
      band1.position.y = 15.0;
      const band2 = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 3.15, 3.4, 14), lhRedMat);
      band2.position.y = 7.2;
      const gallery = new THREE.Mesh(new THREE.CylinderGeometry(2.85, 2.35, 0.8, 12), lhIronMat);
      gallery.position.y = 24.0;
      const rail = new THREE.Mesh(new THREE.TorusGeometry(2.75, 0.08, 6, 16), lhIronMat);
      rail.rotation.x = Math.PI / 2;
      rail.position.y = 25.0;
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 3.0, 10), lhGlowMat);
      lantern.position.y = 25.6;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(2.55, 3.8, 12), lhRedMat);
      cap.position.y = 28.8;
      // Soft Fresnel-feathered volumetric beacon cone
      const lhShaft = createVolumetricShaftMaterial({
        color: '#fef08a',
        opacity: 0.24,
        falloff: 1.9,
        enabled: true,
      });
      volumetricUniformsList.push(lhShaft.uniforms);
      const lhBeamPivot = new THREE.Group();
      lhBeamPivot.position.y = 25.6;
      const lhBeam = new THREE.Mesh(new THREE.ConeGeometry(8.2, 46, 16, 1, true), lhShaft.material);
      lhBeam.rotation.z = Math.PI / 2;
      lhBeam.position.set(23, 0, 0);
      lhBeamPivot.add(lhBeam);
      animatedRotors.push({ obj: lhBeamPivot, axis: 'y', speed: 0.55 });
      glowObjects.push(lantern, lhBeamPivot);
      lhGrp.add(seawall, body, band1, band2, gallery, rail, lantern, cap, lhBeamPivot);
      group.add(lhGrp);
      disposables.push(lhStoneMat, lhTowerMat, lhRedMat, lhIronMat, lhGlowMat, lhShaft.material);
    }
  } else if (config.id === 'canyon') {
    // Mojave Dusk Desert Outpost Complex: Service Canopies, Stacked Containers, Solar Arrays & Radio Towers!
    const steelMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.72, roughness: 0.42 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.65, metalness: 0.35 });
    const solarMat = new THREE.MeshStandardMaterial({ color: '#0f2942', roughness: 0.18, metalness: 0.85 });
    const containerGeo = new THREE.BoxGeometry(6.2, 2.7, 2.6);
    containerGeo.translate(0, 1.35, 0);
    const contMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0.32 });
    const contColors = ['#9a3412', '#b45309', '#475569', '#d6c7ad', '#1e3a5f'];
    const containers = new THREE.InstancedMesh(containerGeo, contMat, 30);
    containers.castShadow = !options.isSoftwareGl;
    containers.receiveShadow = true;
    const solarGeo = new THREE.BoxGeometry(4.8, 0.18, 2.8);
    const solars = new THREE.InstancedMesh(solarGeo, solarMat, 24);
    solars.castShadow = !options.isSoftwareGl;
    solars.receiveShadow = true;
    const beaconRedMat = registerEmissive(new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 3.5 }));
    let cp = 0;
    let spIdx = 0;
    for (let i = 18; i < spline.samples.length && cp < 30; i += 16) {
      const sp = spline.samples[i];
      const side = (i / 16) % 2 === 0 ? 1 : -1;
      const bx = sp.x + sp.nx * side * (hw + 28 + (cp % 3) * 10);
      const bz = sp.z + sp.nz * side * (hw + 28 + (cp % 3) * 10);
      const by = getTerrainHeightAroundTrack(spline, bx, bz, config);
      const yaw = Math.atan2(sp.tx, sp.tz);

      dummy.position.set(bx, by - 0.35, bz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      containers.setMatrixAt(cp, dummy.matrix);
      containers.setColorAt(cp, new THREE.Color(contColors[cp % contColors.length]));
      cp++;

      if (cp % 3 === 0 && cp < 30) {
        dummy.position.set(bx, by + 2.35, bz);
        dummy.rotation.set(0, yaw + 0.12, 0);
        dummy.updateMatrix();
        containers.setMatrixAt(cp, dummy.matrix);
        containers.setColorAt(cp, new THREE.Color(contColors[(cp + 2) % contColors.length]));
        cp++;
      }

      if (spIdx < 24) {
        dummy.position.set(bx + sp.nx * side * 8.5, by + 1.2, bz + sp.nz * side * 8.5);
        dummy.rotation.set(0.42, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        solars.setMatrixAt(spIdx++, dummy.matrix);
      }

      if (i % 64 === 18) {
        // Tall steel lattice desert radar tower with rotating parabolic dish & beacon
        const towerGrp = new THREE.Group();
        towerGrp.position.set(bx + sp.nx * side * 14, by - 0.5, bz + sp.nz * side * 14);
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 2.2, 26, 4), steelMat);
        mast.position.y = 13;
        mast.castShadow = !options.isSoftwareGl;
        mast.receiveShadow = true;
        const dishPivot = new THREE.Group();
        dishPivot.position.set(0, 23.5, 0);
        const dish = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 0.4, 1.0, 10), canopyMat);
        dish.rotation.z = 0.85;
        dish.position.set(1.2, 0, 0);
        dish.castShadow = !options.isSoftwareGl;
        dishPivot.add(dish);
        animatedRotors.push({ obj: dishPivot, axis: 'y', speed: 0.45 });
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.38, 8, 8), beaconRedMat);
        beacon.position.y = 26.5;
        glowObjects.push(beacon);
        towerGrp.add(mast, dishPivot, beacon);
        group.add(towerGrp);
      }
    }
    containers.count = cp;
    containers.instanceMatrix.needsUpdate = true;
    if (containers.instanceColor) containers.instanceColor.needsUpdate = true;
    containers.computeBoundingSphere();
    solars.count = spIdx;
    solars.instanceMatrix.needsUpdate = true;
    solars.computeBoundingSphere();
    group.add(containers, solars);
    disposables.push(steelMat, canopyMat, solarMat, containerGeo, contMat, solarGeo, beaconRedMat);
  } else if (config.id === 'twilight') {
    // High-Resolution 512x1024 Architectural Glass Curtain-Wall Facade & Multi-Tier Setback Cyber Skyscrapers!
    const winCanvas = document.createElement('canvas');
    winCanvas.width = 512;
    winCanvas.height = 1024;
    const wCtx = winCanvas.getContext('2d')!;
    wCtx.fillStyle = '#070b15';
    wCtx.fillRect(0, 0, 512, 1024);

    // Subtle reflective glass gradient bands
    const grad = wCtx.createLinearGradient(0, 0, 512, 1024);
    grad.addColorStop(0, 'rgba(30, 58, 138, 0.25)');
    grad.addColorStop(0.5, 'rgba(15, 23, 42, 0.15)');
    grad.addColorStop(1, 'rgba(88, 28, 135, 0.25)');
    wCtx.fillStyle = grad;
    wCtx.fillRect(0, 0, 512, 1024);

    // Architectural window grid: floor slabs + vertical steel mullions + office clusters + mechanical dark bands
    const wGlowCanvas = document.createElement('canvas');
    wGlowCanvas.width = 512;
    wGlowCanvas.height = 1024;
    const gCtx = wGlowCanvas.getContext('2d')!;
    gCtx.fillStyle = '#000000';
    gCtx.fillRect(0, 0, 512, 1024);

    for (let floor = 0; floor < 42; floor++) {
      const fy = 14 + floor * 24;
      const isMechFloor = floor === 12 || floor === 26 || floor === 40;
      if (isMechFloor) {
        wCtx.fillStyle = '#0f172a';
        wCtx.fillRect(0, fy, 512, 18);
        if (floor === 40) {
          gCtx.fillStyle = '#22d3ee';
          gCtx.fillRect(0, fy + 6, 512, 4);
        }
        continue;
      }
      const floorLitBias = Math.abs(Math.sin(floor * 3.7));
      for (let col = 0; col < 16; col++) {
        const fx = 10 + col * 31;
        const rnd = Math.abs(Math.sin(col * 17.3 + floor * 43.1));
        wCtx.fillStyle = '#111827';
        wCtx.fillRect(fx, fy, 24, 15);
        if (rnd > 0.34 + floorLitBias * 0.22) {
          const tint =
            rnd > 0.90 ? '#f43f5e' :
            rnd > 0.74 ? '#38bdf8' :
            rnd > 0.62 ? '#c084fc' :
            rnd > 0.48 ? '#e0f2fe' : '#fbbf24';
          wCtx.fillStyle = tint;
          wCtx.fillRect(fx + 2, fy + 2, 20, 11);
          gCtx.fillStyle = tint;
          gCtx.fillRect(fx + 2, fy + 2, 20, 11);
        }
      }
    }
    // Crisp structural steel vertical columns
    wCtx.fillStyle = '#050811';
    for (let x = 0; x <= 512; x += 128) wCtx.fillRect(x - 3, 0, 6, 1024);

    const winTex = new THREE.CanvasTexture(winCanvas);
    winTex.colorSpace = THREE.SRGBColorSpace;
    winTex.anisotropy = 4;
    const winGlowTex = new THREE.CanvasTexture(wGlowCanvas);
    winGlowTex.colorSpace = THREE.SRGBColorSpace;

    // Holographic racing/city billboard texture
    const bbCanvas = document.createElement('canvas');
    bbCanvas.width = 256;
    bbCanvas.height = 128;
    const bbCtx = bbCanvas.getContext('2d')!;
    bbCtx.fillStyle = '#090d1a';
    bbCtx.fillRect(0, 0, 256, 128);
    bbCtx.strokeStyle = '#22d3ee';
    bbCtx.lineWidth = 6;
    bbCtx.strokeRect(6, 6, 244, 116);
    bbCtx.fillStyle = '#f43f5e';
    bbCtx.fillRect(18, 22, 16, 84);
    bbCtx.fillStyle = '#e0f2fe';
    bbCtx.font = 'bold italic 46px sans-serif';
    bbCtx.fillText('APEX-9', 50, 74);
    bbCtx.fillStyle = '#22d3ee';
    bbCtx.font = 'bold 18px sans-serif';
    bbCtx.fillText('NIGHT CIRCUIT', 52, 102);
    const bbTex = new THREE.CanvasTexture(bbCanvas);
    bbTex.colorSpace = THREE.SRGBColorSpace;

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0.5, 0);
    const spireGeo = new THREE.CylinderGeometry(0.06, 0.32, 1, 6);
    spireGeo.translate(0, 0.5, 0);

    const towerMat = registerEmissive(new THREE.MeshStandardMaterial({
      color: '#1e293b',
      map: winTex,
      emissive: '#ffffff',
      emissiveMap: winGlowTex,
      emissiveIntensity: 1.65,
      roughness: 0.24,
      metalness: 0.78,
    }));
    const podiumMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.55, metalness: 0.6 });
    const capCyanMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#22d3ee').multiplyScalar(2.4) });
    const capMagMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#f43f5e').multiplyScalar(2.3) });
    const bbMat = new THREE.MeshBasicMaterial({ map: bbTex });

    const count = 42;
    const podiums = new THREE.InstancedMesh(unitBox, podiumMat, count);
    const towers = new THREE.InstancedMesh(unitBox, towerMat, count);
    const crowns = new THREE.InstancedMesh(unitBox, towerMat, count);
    const spires = new THREE.InstancedMesh(spireGeo, podiumMat, count);
    podiums.castShadow = !options.isSoftwareGl;
    podiums.receiveShadow = true;
    towers.castShadow = !options.isSoftwareGl;
    towers.receiveShadow = true;
    crowns.castShadow = !options.isSoftwareGl;
    spires.castShadow = !options.isSoftwareGl;
    const cyanCaps = new THREE.InstancedMesh(unitBox, capCyanMat, Math.ceil(count / 2));
    const magCaps = new THREE.InstancedMesh(unitBox, capMagMat, Math.floor(count / 2));
    const finCyan = new THREE.InstancedMesh(unitBox, capCyanMat, Math.ceil(count / 2));
    const finMag = new THREE.InstancedMesh(unitBox, capMagMat, Math.floor(count / 2));
    const billboards = new THREE.InstancedMesh(new THREE.PlaneGeometry(16, 8), bbMat, 8);

    let cIdx = 0;
    let mIdx = 0;
    let bIdx = 0;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const dist = 178 + (i % 4) * 32;
      const h = 48 + ((i * 47) % 88);
      const w = 14 + (i % 3) * 6;
      const d = 14 + ((i + 1) % 3) * 5;
      const tx = Math.cos(ang) * dist;
      const tz = Math.sin(ang) * dist - 78;

      // Grounded podium base
      dummy.position.set(tx, -12, tz);
      dummy.rotation.set(0, ang, 0);
      dummy.scale.set(w * 1.28, 20, d * 1.28);
      dummy.updateMatrix();
      podiums.setMatrixAt(i, dummy.matrix);

      // Main glass curtain-wall shaft
      dummy.position.set(tx, 8, tz);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      towers.setMatrixAt(i, dummy.matrix);

      // Stepped architectural upper setback crown
      const ch = 12 + (i % 4) * 6;
      dummy.position.set(tx, 8 + h, tz);
      dummy.scale.set(w * 0.68, ch, d * 0.68);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);

      // Rooftop radio spire mast
      const sh = 14 + (i % 3) * 9;
      dummy.position.set(tx, 8 + h + ch, tz);
      dummy.scale.set(1, sh, 1);
      dummy.updateMatrix();
      spires.setMatrixAt(i, dummy.matrix);

      // Glowing crown band & vertical edge light fin
      const isCyan = i % 2 === 0;
      dummy.position.set(tx, 8 + h + ch - 1.4, tz);
      dummy.scale.set(w * 0.72, 1.35, d * 0.72);
      dummy.updateMatrix();
      if (isCyan) cyanCaps.setMatrixAt(cIdx, dummy.matrix);
      else magCaps.setMatrixAt(mIdx, dummy.matrix);

      dummy.position.set(tx + Math.cos(ang + Math.PI * 0.5) * (w * 0.51), 8, tz + Math.sin(ang + Math.PI * 0.5) * (w * 0.51));
      dummy.scale.set(0.45, h, 0.45);
      dummy.updateMatrix();
      if (isCyan) finCyan.setMatrixAt(cIdx++, dummy.matrix);
      else finMag.setMatrixAt(mIdx++, dummy.matrix);

      // Holographic billboards on inner towers facing circuit center
      if (i % 5 === 0 && bIdx < 8) {
        dummy.position.set(tx - Math.cos(ang) * (w * 0.65), 26 + (i % 3) * 8, tz - Math.sin(ang) * (w * 0.65));
        dummy.rotation.set(0, Math.atan2(-tx, -tz), 0);
        dummy.scale.set(1.25, 1.25, 1);
        dummy.updateMatrix();
        billboards.setMatrixAt(bIdx++, dummy.matrix);
      }
    }
    billboards.count = bIdx;
    for (const im of [podiums, towers, crowns, spires, cyanCaps, magCaps, finCyan, finMag, billboards]) {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
    }
    glowObjects.push(cyanCaps, magCaps, finCyan, finMag, billboards);
    group.add(podiums, towers, crowns, spires, cyanCaps, magCaps, finCyan, finMag, billboards);
    disposables.push(winTex, winGlowTex, bbTex, unitBox, spireGeo, towerMat, podiumMat, capCyanMat, capMagMat, bbMat);
  }

  // 10d. Emissive Guardrail Neon Light Strips running continuously around the circuit
  const isCyber = config.id === 'twilight';
  const railColorL = isCyber ? '#22d3ee' : config.accentHex;
  const railColorR = isCyber ? '#f43f5e' : (config.id === 'canyon' ? '#f59e0b' : '#f8fafc');
  const neonRailGeoL = buildRibbonGeometry(spline, -hw - 4.72, -hw - 4.58, 0.98, 8);
  const neonRailGeoR = buildRibbonGeometry(spline, hw + 4.58, hw + 4.72, 0.98, 8);
  const neonRailMatL = new THREE.MeshBasicMaterial({
    color: new THREE.Color(railColorL).multiplyScalar(isCyber ? 2.4 : 1.05),
    side: THREE.DoubleSide,
  });
  const neonRailMatR = new THREE.MeshBasicMaterial({
    color: new THREE.Color(railColorR).multiplyScalar(isCyber ? 2.4 : 1.05),
    side: THREE.DoubleSide,
  });
  const neonRailL = new THREE.Mesh(neonRailGeoL, neonRailMatL);
  const neonRailR = new THREE.Mesh(neonRailGeoR, neonRailMatR);
  glowObjects.push(neonRailL, neonRailR);
  group.add(neonRailL, neonRailR);
  disposables.push(neonRailGeoL, neonRailGeoR, neonRailMatL, neonRailMatR);

  // 10e. Upgraded Procedural Overhead Neon Speed Gate Arches with concrete anchor blocks & rib collars
  const archCount = isCyber ? 8 : 4;
  const archAnchorGeo = new THREE.BoxGeometry(1.15, 0.9, 1.35);
  const archLegGeo = new THREE.BoxGeometry(0.62, 7.6, 0.82);
  const archTopGeo = new THREE.BoxGeometry(spline.width + 6.0, 0.85, 0.95);
  const archGlowGeo = new THREE.BoxGeometry(spline.width + 5.2, 0.24, 1.04);
  const archLegMat = new THREE.MeshStandardMaterial({ color: '#0f172a', metalness: 0.78, roughness: 0.28 });
  const archGlowCyan = new THREE.MeshBasicMaterial({ color: new THREE.Color('#22d3ee').multiplyScalar(isCyber ? 2.8 : 1.55) });
  const archGlowMag = new THREE.MeshBasicMaterial({ color: new THREE.Color(isCyber ? '#ec4899' : '#f59e0b').multiplyScalar(isCyber ? 2.6 : 1.45) });
  for (let a = 0; a < archCount; a++) {
    const frac = (a + 0.5) / archCount;
    const sp = spline.samples[Math.floor(frac * spline.samples.length) % spline.samples.length];
    const ag = new THREE.Group();
    ag.position.set(sp.x, sp.y, sp.z);
    ag.rotation.y = Math.atan2(sp.tx, sp.tz);
    const sinBank = Math.sin(sp.bankAngle);
    const lOffY = (-hw - 2.6) * sinBank;
    const rOffY = (hw + 2.6) * sinBank;
    const ancL = new THREE.Mesh(archAnchorGeo, concreteMat);
    ancL.position.set(-hw - 2.6, lOffY + 0.45, 0);
    ancL.castShadow = !options.isSoftwareGl;
    ancL.receiveShadow = true;
    const ancR = new THREE.Mesh(archAnchorGeo, concreteMat);
    ancR.position.set(hw + 2.6, rOffY + 0.45, 0);
    ancR.castShadow = !options.isSoftwareGl;
    ancR.receiveShadow = true;
    const lLeg = new THREE.Mesh(archLegGeo, archLegMat);
    lLeg.position.set(-hw - 2.6, lOffY + 3.8, 0);
    lLeg.castShadow = !options.isSoftwareGl;
    const rLeg = new THREE.Mesh(archLegGeo, archLegMat);
    rLeg.position.set(hw + 2.6, rOffY + 3.8, 0);
    rLeg.castShadow = !options.isSoftwareGl;
    const topY = Math.max(lOffY, rOffY) + 7.5;
    const topBar = new THREE.Mesh(archTopGeo, archLegMat);
    topBar.position.set(0, topY, 0);
    topBar.castShadow = !options.isSoftwareGl;
    const glowBar = new THREE.Mesh(archGlowGeo, a % 2 === 0 ? archGlowCyan : archGlowMag);
    glowBar.position.set(0, topY - 0.45, 0);
    glowObjects.push(glowBar);
    ag.add(ancL, ancR, lLeg, rLeg, topBar, glowBar);
    group.add(ag);
  }
  disposables.push(archAnchorGeo, archLegGeo, archTopGeo, archGlowGeo, archLegMat, archGlowCyan, archGlowMag);

  // 10f. Animated Emissive Turbo Boost Pads flush on the asphalt!
  const boostPadGeo = new THREE.PlaneGeometry(3.6, 10.5);
  boostPadGeo.rotateX(-Math.PI / 2);
  const boostPadMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: skyObj.uniforms.uTime,
      uColorA: { value: new THREE.Color(isCyber ? '#22d3ee' : '#06b6d4') },
      uColorB: { value: new THREE.Color(isCyber ? '#f43f5e' : '#f59e0b') },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv;
        float cx = abs(p.x - 0.5) * 2.0;
        float border = smoothstep(0.84, 0.96, cx) + smoothstep(0.92, 0.99, abs(p.y - 0.5) * 2.0);
        // Animated forward-pointing triple neon chevrons scrolling in +V direction
        float chevCoord = fract(p.y * 3.8 - cx * 0.95 - uTime * 2.6);
        float chev = smoothstep(0.32, 0.44, chevCoord) * (1.0 - smoothstep(0.56, 0.68, chevCoord));
        float edgeFade = 1.0 - smoothstep(0.76, 1.0, cx);
        float pulse = 0.78 + 0.22 * sin(uTime * 6.0);
        vec3 col = mix(uColorA, uColorB, clamp(border, 0.0, 1.0)) * (2.4 * pulse);
        float a = clamp(chev * edgeFade * 0.92 + border * 0.85, 0.0, 1.0);
        if (a < 0.04) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  });
  for (const bp of spline.boostPadsWorld) {
    const padMesh = new THREE.Mesh(boostPadGeo, boostPadMat);
    padMesh.position.set(bp.x, bp.y + 0.03, bp.z);
    padMesh.rotation.order = 'YXZ';
    padMesh.rotation.set(0, Math.atan2(bp.tx, bp.tz), -bp.bankAngle);
    group.add(padMesh);
  }
  disposables.push(boostPadGeo, boostPadMat);

  // 10g. Massive Instanced 3D Foliage Clusters (multi-blade 3D splayed grass tufts grounded deep into slopes)
  const grassCount = options.isSoftwareGl ? 620 : 1280;
  const gPos: number[] = [];
  const gIdx: number[] = [];
  for (let b = 0; b < 3; b++) {
    const ang = (b / 3) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const tiltX = ca * 0.28;
    const tiltZ = sa * 0.28;
    const wX = -sa * 0.14;
    const wZ = ca * 0.14;
    const v0 = gPos.length / 3;
    // Deep root anchor (-0.22) so grass tufts stay grounded even on steep terrain slopes
    gPos.push(-wX, -0.22, -wZ, wX, -0.22, wZ, tiltX, 1.05 + (b % 2) * 0.16, tiltZ);
    gIdx.push(v0, v0 + 1, v0 + 2);
  }
  const gBladeGeo = new THREE.BufferGeometry();
  gBladeGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  gBladeGeo.setIndex(gIdx);
  gBladeGeo.computeVertexNormals();
  const gMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  gMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = leafUniforms.uTime;
    shader.uniforms.uSunDir = leafUniforms.uSunDir;
    shader.uniforms.uBacklitColor = leafUniforms.uBacklitColor;
    shader.uniforms.uTranslucencyEnabled = leafUniforms.uTranslucencyEnabled;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec3 vGrassWp;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float gTip = smoothstep(0.05, 1.0, position.y);
        float gPhase = 0.0;
        #ifdef USE_INSTANCING
          gPhase = instanceMatrix[3].x * 0.25 + instanceMatrix[3].z * 0.22;
        #endif
        transformed.x += sin(uTime * 2.1 + gPhase) * 0.12 * gTip;
        transformed.z += cos(uTime * 1.7 + gPhase * 0.8) * 0.07 * gTip;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 gw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          gw = instanceMatrix * gw;
        #endif
        vGrassWp = (modelMatrix * gw).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uSunDir;\nuniform vec3 uBacklitColor;\nuniform float uTranslucencyEnabled;\nvarying vec3 vGrassWp;`)
      .replace(
        '#include <opaque_fragment>',
        `if (uTranslucencyEnabled > 0.5) {
          vec3 Vg = normalize(cameraPosition - vGrassWp);
          float gSss = pow(clamp(dot(Vg, -uSunDir), 0.0, 1.0), 2.8);
          outgoingLight += uBacklitColor * gSss * 0.26;
        }
        #include <opaque_fragment>`
      );
  };
  gMat.customProgramCacheKey = () => 'apex-instanced-grass-sss-v2';

  const grasses = new THREE.InstancedMesh(gBladeGeo, gMat, grassCount);
  let gPlaced = 0;
  const terrainTone = new THREE.Color(config.groundColor);
  const gBase = new THREE.Color(config.foliageBaseColor).lerp(terrainTone, 0.58);
  const gTipCol = new THREE.Color(config.foliageTipColor).lerp(terrainTone, 0.52);
  for (let i = 0; i < grassCount * 2 && gPlaced < grassCount; i++) {
    const sp = spline.samples[(i * 7 + (i % 5)) % spline.samples.length];
    const side = i % 2 === 0 ? 1 : -1;
    const h1 = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
    const f1 = h1 - Math.floor(h1);
    const h2 = Math.sin(i * 78.233 + 1.23) * 24634.6345;
    const f2 = h2 - Math.floor(h2);
    const dist = hw + 5.9 + f1 * 46;
    const gx = sp.x + sp.nx * side * dist;
    const gz = sp.z + sp.nz * side * dist;
    const gy = getTerrainHeightAroundTrack(spline, gx, gz, config);
    if (config.waterLevel !== null && gy < config.waterLevel + 0.5) continue;
    dummy.position.set(gx, gy - 0.16, gz);
    dummy.rotation.set((f2 - 0.5) * 0.24, f1 * Math.PI * 2, (f1 - 0.5) * 0.24);
    const isDesert = config.id === 'canyon';
    const s = isDesert ? (0.42 + f2 * 0.5) : (0.58 + f2 * 0.92);
    dummy.scale.set(s * 1.35, s * (isDesert ? 0.36 : 0.65 + f1 * 0.72), s * 1.35);
    dummy.updateMatrix();
    grasses.setMatrixAt(gPlaced, dummy.matrix);
    cInst.copy(gBase).lerp(isDesert ? new THREE.Color('#7a6a4d') : gTipCol, f2 * 0.72);
    grasses.setColorAt(gPlaced, cInst);
    gPlaced++;
  }
  grasses.count = gPlaced;
  grasses.instanceMatrix.needsUpdate = true;
  if (grasses.instanceColor) grasses.instanceColor.needsUpdate = true;
  grasses.computeBoundingSphere();
  grasses.matrixAutoUpdate = false;
  grasses.updateMatrix();
  group.add(grasses);
  fastHideObjects.push(grasses);
  disposables.push(gBladeGeo, gMat);

  // Horizon Festival pennant flagpoles with 3D wavy banners & metallic top finials flanking start/finish straight
  const flagPoleGeo = new THREE.CylinderGeometry(0.06, 0.09, 6.2, 6);
  flagPoleGeo.translate(0, 3.1, 0);
  const finialGeo = new THREE.SphereGeometry(0.14, 10, 8);
  finialGeo.translate(0, 6.28, 0);
  const flagGeo = new THREE.PlaneGeometry(1.15, 2.5, 5, 4);
  const flPos = flagGeo.attributes.position as THREE.BufferAttribute;
  for (let vi = 0; vi < flPos.count; vi++) {
    const fx = flPos.getX(vi) + 0.58;
    const fy = flPos.getY(vi);
    const wave = Math.sin((fx / 1.15) * Math.PI * 1.6 + fy * 0.45) * 0.14 * Math.min(1, fx / 0.8);
    flPos.setZ(vi, wave);
  }
  flagGeo.computeVertexNormals();
  flagGeo.translate(0.58, 4.9, 0);
  const flagPoleMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.72, roughness: 0.28 });
  const finialMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.9, roughness: 0.22 });
  const flagCanvas = document.createElement('canvas');
  flagCanvas.width = 128;
  flagCanvas.height = 256;
  const fCtx = flagCanvas.getContext('2d')!;
  fCtx.fillStyle = config.accentHex;
  fCtx.fillRect(0, 0, 128, 256);
  fCtx.fillStyle = '#0f172a';
  fCtx.fillRect(0, 0, 128, 42);
  fCtx.fillStyle = '#f8fafc';
  for (let s = 0; s < 4; s++) {
    fCtx.beginPath();
    fCtx.moveTo(0, 74 + s * 34);
    fCtx.lineTo(128, 52 + s * 34);
    fCtx.lineTo(128, 66 + s * 34);
    fCtx.lineTo(0, 88 + s * 34);
    fCtx.closePath();
    fCtx.fill();
  }
  const flagTex = new THREE.CanvasTexture(flagCanvas);
  flagTex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(flagTex);
  const flagMat = registerEmissive(new THREE.MeshStandardMaterial({
    map: flagTex,
    emissive: config.accentHex,
    emissiveIntensity: config.hasFloodlights ? 0.26 : 0.08,
    side: THREE.DoubleSide,
    roughness: 0.62,
  }));
  const fPoles = new THREE.InstancedMesh(flagPoleGeo, flagPoleMat, 16);
  fPoles.castShadow = !options.isSoftwareGl;
  const fFinials = new THREE.InstancedMesh(finialGeo, finialMat, 16);
  const flags = new THREE.InstancedMesh(flagGeo, flagMat, 16);
  flags.castShadow = !options.isSoftwareGl;
  let fp = 0;
  for (let i = 0; i < 32 && fp < 16; i += 4) {
    const sp = spline.samples[(i + spline.samples.length - 8) % spline.samples.length];
    const h = Math.atan2(sp.tx, sp.tz);
    const sinBank = Math.sin(sp.bankAngle);
    for (const side of [-1, 1]) {
      const lat = side * (hw + 6.4);
      dummy.position.set(sp.x + sp.nx * lat, sp.y + lat * sinBank, sp.z + sp.nz * lat);
      dummy.rotation.set(0, h + Math.PI * 0.5, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      fPoles.setMatrixAt(fp, dummy.matrix);
      fFinials.setMatrixAt(fp, dummy.matrix);
      flags.setMatrixAt(fp, dummy.matrix);
      fp++;
    }
  }
  for (const im of [fPoles, fFinials, flags]) {
    im.count = fp;
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.matrixAutoUpdate = false;
    im.updateMatrix();
  }
  group.add(fPoles, fFinials, flags);
  disposables.push(flagPoleGeo, finialGeo, flagGeo, flagPoleMat, finialMat, flagMat);

  // 11. Ambient Drifting Atmospheric Particles (480 glowing pollen / snow / dust / cyber sparks!)
  const moteCount = 480;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const sp = spline.samples[(i * 2) % spline.samples.length];
    const spread = Math.sin(i * 19.3) * 0.5 * 58;
    motePos[i * 3] = sp.x + sp.nx * spread;
    motePos[i * 3 + 1] = sp.y + 1.0 + Math.abs(Math.cos(i * 7.7)) * 20;
    motePos[i * 3 + 2] = sp.z + sp.nz * spread;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteColor =
    config.id === 'alpine' ? '#f1f5f9' :
    config.id === 'canyon' ? '#fdba74' :
    config.id === 'twilight' ? '#38bdf8' : '#fef3c7';
  const moteMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: skyObj.uniforms.uTime,
      uColor: { value: new THREE.Color(moteColor).multiplyScalar(config.id === 'twilight' ? 1.85 : 1.15) },
      uFallSpeed: { value: config.id === 'alpine' ? 2.8 : config.id === 'twilight' ? 4.2 : 0.45 },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uFallSpeed;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 0.45 + p.z * 0.08) * 2.2;
        p.y = mod(p.y - uTime * uFallSpeed, 22.0) + 0.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(24.0 / max(1.0, -mv.z), 1.5, 4.5);
        vAlpha = smoothstep(140.0, 20.0, -mv.z) * 0.55;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float glow = smoothstep(0.5, 0.05, d);
        gl_FragColor = vec4(uColor, glow * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.frustumCulled = false;
  group.add(motes);
  disposables.push(moteGeo, moteMat);

  // 12. Instanced Roadside Boulders / Canyon Mesas (sculpted rock-facet noise, grounded deep into slopes)
  const rockCount = 62;
  const rockGeo = new THREE.DodecahedronGeometry(1.8, 1);
  const rockPos = rockGeo.attributes.position;
  for (let vi = 0; vi < rockPos.count; vi++) {
    const vx = rockPos.getX(vi);
    const vy = rockPos.getY(vi);
    const vz = rockPos.getZ(vi);
    const n1 = Math.sin(vx * 1.7 + vy * 2.1) * Math.cos(vz * 1.9);
    const n2 = Math.sin(vx * 3.4 - vz * 2.8) * 0.14;
    const flatten = vy < 0 ? 0.62 : 0.88;
    const rScale = 0.86 + Math.abs(n1) * 0.28 + n2;
    rockPos.setXYZ(vi, vx * rScale, vy * rScale * flatten, vz * rScale);
  }
  rockGeo.computeVertexNormals();
  const rockMat = new THREE.MeshStandardMaterial({
    color: config.id === 'twilight' ? 0x64748b : 0xffffff,
    map: tex.rockAlbedo,
    normalMap: tex.rockNormal,
    roughness: 0.94,
    metalness: 0.02,
  });
  sssUniformsList.push(applySubsurfacePbr(rockMat, {
    sunDir,
    sssColor:
      config.id === 'canyon' ? '#fb923c' :
      config.id === 'alpine' ? '#bae6fd' :
      config.id === 'twilight' ? '#38bdf8' : '#e7d5b7',
    sssStrength: config.id === 'canyon' ? 0.52 : config.id === 'alpine' ? 0.44 : 0.3,
    wrap: 0.46,
    fresnelStrength: 0.2,
    cacheKey: `rocks-${config.id}`,
    enabled: options.leafTranslucencyEnabled,
  }));
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  rocks.castShadow = !options.isSoftwareGl;
  rocks.receiveShadow = true;
  const rockTint = new THREE.Color();
  let rPlaced = 0;
  for (let i = 3; i < spline.samples.length && rPlaced < rockCount; i += 5) {
    const sp = spline.samples[i];
    const side = (rPlaced % 2 === 0) ? -1 : 1;
    const f = Math.abs(Math.sin(i * 41.3));
    const rx = sp.x + sp.nx * side * (hw + 12 + f * 35);
    const rz = sp.z + sp.nz * side * (hw + 12 + f * 35);
    const s = (config.id === 'canyon' ? 2.6 : 1.0) * (0.7 + f * 1.25);
    // Sample terrain heights across footprint so rocks embed solidly and skip near-vertical cliff walls
    const sampleR = s * 2.2;
    const hCenter = getTerrainHeightAroundTrack(spline, rx, rz, config);
    const hSamples = [
      hCenter,
      getTerrainHeightAroundTrack(spline, rx + sampleR, rz, config),
      getTerrainHeightAroundTrack(spline, rx - sampleR, rz, config),
      getTerrainHeightAroundTrack(spline, rx, rz + sampleR, config),
      getTerrainHeightAroundTrack(spline, rx, rz - sampleR, config),
    ];
    const ryMin = Math.min(...hSamples);
    const ryMax = Math.max(...hSamples);
    if (ryMax - ryMin > 5.0) continue;
    dummy.position.set(rx, ryMin - s * 1.45, rz);
    dummy.rotation.set(f * 0.18, f * Math.PI * 2, f * 0.14);
    dummy.scale.set(
      s * (config.id === 'canyon' ? 2.2 : 1.45),
      s * (config.id === 'canyon' ? 0.58 : 0.72),
      s * (config.id === 'canyon' ? 1.8 : 1.2)
    );
    dummy.updateMatrix();
    rocks.setMatrixAt(rPlaced, dummy.matrix);
    // Subtle per-instance mineral color shift so instanced boulders never look cloned
    const shade = 0.84 + f * 0.28;
    rockTint.setRGB(
      shade * (config.id === 'canyon' ? 1.06 : 1.0),
      shade * (config.id === 'canyon' ? 0.94 : 1.0),
      shade * (config.id === 'alpine' ? 1.06 : config.id === 'canyon' ? 0.86 : 0.98)
    );
    rocks.setColorAt(rPlaced, rockTint);
    rPlaced++;
  }
  rocks.count = rPlaced;
  rocks.instanceMatrix.needsUpdate = true;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  rocks.computeBoundingSphere();
  group.add(rocks);
  disposables.push(rockGeo, rockMat);

  // Swap cleanly to full-res photoscanned PBR albedo + derived normal/roughness/height maps
  const pitWallMat = new THREE.MeshStandardMaterial({
    color: config.id === 'twilight' ? '#1e293b' : '#cbd5e1',
    roughness: 0.72,
    metalness: config.id === 'twilight' ? 0.38 : 0.10,
  });
  tex.bindAsyncMaterialMaps({
    asphaltMat: roadMat,
    pomHeightUniform: pomUniforms.uHeightMap,
    rockMats: config.id === 'canyon' ? [tMat, rockMat] : [rockMat],
    terrainMat: config.id === 'canyon' ? undefined : tMat,
    curbMat,
    barrierMat: wallMat,
    apronMat,
    concreteMats: [concreteMat, pitWallMat],
  });

  // 13. Piece-by-Piece Procedural Modeling Showcase: Architectural 4-Bay Pit-Lane Garage Complex & Pit Wall
  const pitSp = spline.samples[Math.floor(spline.samples.length * 0.04)];
  const pitGrp = new THREE.Group();
  pitGrp.position.set(pitSp.x - pitSp.nx * (hw + 11.8), pitSp.y, pitSp.z - pitSp.nz * (hw + 11.8));
  pitGrp.rotation.y = Math.atan2(pitSp.tx, pitSp.tz) + Math.PI;
  const pitSteelMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.80, roughness: 0.28 });
  const pitRecessMat = new THREE.MeshStandardMaterial({ color: '#0f131a', roughness: 0.86, metalness: 0.15 });
  const pitShutterMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.42, metalness: 0.65 });
  const pitToolMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.42, metalness: 0.38 });
  const pitBayMat = registerEmissive(new THREE.MeshStandardMaterial({
    color: '#0f172a',
    emissive: config.id === 'twilight' ? '#22d3ee' : '#fde68a',
    emissiveIntensity: config.hasFloodlights ? 1.45 : 0.45,
    roughness: 0.22,
  }));
  const pitTeamNames = ['01 APEX WORKS', '02 CORSA GT', '03 STRADALE', '04 VALKYRIE'];
  const pitTeamAccents = ['#ef4444', '#f59e0b', '#0ea5e9', '#10b981'];
  const pitSignCanvas = document.createElement('canvas');
  pitSignCanvas.width = 256;
  pitSignCanvas.height = 64;

  // Modular 4-bay pit building: foundation slab, recessed bays, rolled shutters, cantilevered awning, louvers, fuel booms & team signage
  const pitSlab = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.45, 34.4), concreteMat);
  pitSlab.position.set(1.0, 0.08, 0);
  pitSlab.castShadow = !options.isSoftwareGl;
  pitSlab.receiveShadow = true;
  const pitBack = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.8, 32.0), pitWallMat);
  pitBack.position.set(-4.1, 2.9, 0);
  pitBack.castShadow = !options.isSoftwareGl;
  pitBack.receiveShadow = true;
  const pitRoof = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.52, 34.0), pitSteelMat);
  pitRoof.position.set(1.2, 5.9, 0);
  pitRoof.castShadow = !options.isSoftwareGl;
  pitRoof.receiveShadow = true;
  const pitCanopyAwning = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.14, 33.4), pitSteelMat);
  pitCanopyAwning.position.set(6.4, 5.05, 0);
  pitCanopyAwning.rotation.z = -0.14;
  pitCanopyAwning.castShadow = !options.isSoftwareGl;
  const pitAccent = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.30, 34.0), pitBayMat);
  pitAccent.position.set(7.35, 5.85, 0);
  const pitEndAccent = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.28, 0.22), pitBayMat);
  pitEndAccent.position.set(1.2, 5.85, -17.0);
  const pitEndAccent2 = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.28, 0.22), pitBayMat);
  pitEndAccent2.position.set(1.2, 5.85, 17.0);
  glowObjects.push(pitAccent, pitEndAccent, pitEndAccent2);

  // Low trackside pit wall telemetry barrier between apron and pit building
  const pitDividerWall = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.05, 31.6), concreteMat);
  pitDividerWall.position.set(6.6, 0.62, 0);
  pitDividerWall.castShadow = !options.isSoftwareGl;
  pitDividerWall.receiveShadow = true;
  pitGrp.add(pitSlab, pitBack, pitRoof, pitCanopyAwning, pitAccent, pitEndAccent, pitEndAccent2, pitDividerWall);

  const shutterRollGeo = new THREE.CylinderGeometry(0.32, 0.32, 6.6, 10);
  shutterRollGeo.rotateX(Math.PI / 2);
  const fuelBoomGeo = new THREE.BoxGeometry(2.8, 0.14, 0.14);
  const tireRackTireGeo = new THREE.TorusGeometry(0.34, 0.14, 6, 10);
  disposables.push(shutterRollGeo, fuelBoomGeo, tireRackTireGeo);

  for (let b = 0; b < 5; b++) {
    const bz = -15.2 + b * 7.6;
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.48, 5.8, 0.48), pitSteelMat);
    col.position.set(4.2, 2.9, bz);
    col.castShadow = !options.isSoftwareGl;
    const divider = new THREE.Mesh(new THREE.BoxGeometry(8.2, 5.5, 0.34), pitWallMat);
    divider.position.set(0, 2.75, bz);
    divider.castShadow = !options.isSoftwareGl;
    divider.receiveShadow = true;
    pitGrp.add(col, divider);
    if (b < 4) {
      const bayCenterZ = bz + 3.8;
      // Recessed bay interior backing & rolled aluminum overhead shutter cylinder
      const recessPanel = new THREE.Mesh(new THREE.BoxGeometry(0.24, 4.4, 6.7), pitRecessMat);
      recessPanel.position.set(-3.72, 2.4, bayCenterZ);
      const shutter = new THREE.Mesh(shutterRollGeo, pitShutterMat);
      shutter.position.set(3.85, 4.75, bayCenterZ);
      shutter.castShadow = !options.isSoftwareGl;

      // Overhead team garage signage plank
      const sCtx = pitSignCanvas.getContext('2d')!;
      sCtx.fillStyle = '#0f172a';
      sCtx.fillRect(0, 0, 256, 64);
      sCtx.fillStyle = pitTeamAccents[b];
      sCtx.fillRect(0, 0, 20, 64);
      sCtx.fillStyle = '#f8fafc';
      sCtx.font = 'bold 24px sans-serif';
      sCtx.textAlign = 'left';
      sCtx.textBaseline = 'middle';
      sCtx.fillText(pitTeamNames[b], 34, 34);
      const signTex = new THREE.CanvasTexture(pitSignCanvas);
      signTex.colorSpace = THREE.SRGBColorSpace;
      const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.36, metalness: 0.2 });
      const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 1.05), signMat);
      signBoard.position.set(4.52, 5.42, bayCenterZ);
      signBoard.rotation.y = Math.PI / 2;
      disposables.push(signTex, signMat);

      // Cantilevered pit-lane fuel & air-gun hose gantry boom extending over pit box
      const fuelBoom = new THREE.Mesh(fuelBoomGeo, pitSteelMat);
      fuelBoom.position.set(5.6, 4.15, bayCenterZ);
      fuelBoom.castShadow = !options.isSoftwareGl;

      const toolCart = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.15, 1.8), pitToolMat);
      toolCart.position.set(-2.3, 0.85, bayCenterZ - 1.4);
      toolCart.castShadow = !options.isSoftwareGl;

      // Stacked spare pit tires beside each garage stall
      for (let t = 0; t < 3; t++) {
        const pt = new THREE.Mesh(tireRackTireGeo, pitRecessMat);
        pt.rotation.y = Math.PI / 2;
        pt.position.set(2.4, 0.62, bayCenterZ + 2.2 + t * 0.32);
        pitGrp.add(pt);
      }

      const bayLight = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.14, 0.42), pitBayMat);
      bayLight.position.set(1.2, 5.35, bayCenterZ);
      // Glowing telemetry screen mounted atop pit divider wall
      const teleScreen = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.96), pitBayMat);
      teleScreen.position.set(6.6, 1.38, bayCenterZ);
      glowObjects.push(bayLight, teleScreen);
      pitGrp.add(recessPanel, shutter, signBoard, fuelBoom, toolCart, bayLight, teleScreen);
    }
  }
  group.add(pitGrp);
  disposables.push(pitSteelMat, pitWallMat, pitRecessMat, pitShutterMat, pitToolMat, pitBayMat);

  // Stacked Rubber Tire Barriers lining sharp outer corner hairpins
  const tireGeo = new THREE.TorusGeometry(0.38, 0.18, 6, 12);
  tireGeo.rotateX(Math.PI / 2);
  const tireMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.04 });
  const cornerTireBarriers = new THREE.InstancedMesh(tireGeo, tireMat, 180);
  cornerTireBarriers.castShadow = !options.isSoftwareGl;
  cornerTireBarriers.receiveShadow = true;
  const tireAccentCol = new THREE.Color(config.accentHex);
  const tireDarkCol = new THREE.Color('#18181b');
  let tPlaced = 0;
  for (let i = 0; i < spline.samples.length && tPlaced < 180; i += 3) {
    const sp = spline.samples[i];
    if (Math.abs(sp.curvature) < 0.017) continue;
    const outSide = sp.curvature > 0 ? -1 : 1;
    const lat = outSide * (hw + 4.15);
    const bankY = lat * Math.sin(sp.bankAngle);
    for (let st = 0; st < 3 && tPlaced < 180; st++) {
      dummy.position.set(
        sp.x + sp.nx * lat,
        sp.y + bankY + 0.22 + st * 0.34,
        sp.z + sp.nz * lat
      );
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cornerTireBarriers.setMatrixAt(tPlaced, dummy.matrix);
      cornerTireBarriers.setColorAt(tPlaced, st === 1 && (i % 6 === 0) ? tireAccentCol : tireDarkCol);
      tPlaced++;
    }
  }
  cornerTireBarriers.count = tPlaced;
  cornerTireBarriers.instanceMatrix.needsUpdate = true;
  if (cornerTireBarriers.instanceColor) cornerTireBarriers.instanceColor.needsUpdate = true;
  cornerTireBarriers.computeBoundingSphere();
  cornerTireBarriers.matrixAutoUpdate = false;
  cornerTireBarriers.updateMatrix();
  group.add(cornerTireBarriers);
  fastHideObjects.push(cornerTireBarriers);
  disposables.push(tireGeo, tireMat);

  // Piece-by-Piece Procedural Rotating Wind Turbines on Distant Scenic Ridges
  const wtMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.42, metalness: 0.25 });
  const wtMastGeo = new THREE.CylinderGeometry(0.55, 1.45, 42, 8);
  const wtNacelleGeo = new THREE.BoxGeometry(1.8, 1.6, 4.4);
  const wtBladeGeo = new THREE.BoxGeometry(0.65, 13.5, 0.16);
  wtBladeGeo.translate(0, 6.75, 0);
  const wtCount = config.id === 'twilight' ? 0 : 5;
  for (let w = 0; w < wtCount; w++) {
    const frac = (w * 0.19 + 0.12) % 1;
    const wsp = spline.samples[Math.floor(frac * spline.samples.length)];
    const side = w % 2 === 0 ? 1 : -1;
    // Choose the highest scenic ridge crest along the radial profile so masts are never clipped behind foreground hills
    let bestX = wsp.x + wsp.nx * side * (hw + 64);
    let bestZ = wsp.z + wsp.nz * side * (hw + 64);
    let bestY = -Infinity;
    for (const d of [44, 62, 82]) {
      const cx = wsp.x + wsp.nx * side * (hw + d + (w % 2) * 8);
      const cz = wsp.z + wsp.nz * side * (hw + d + (w % 2) * 8);
      const cy = getTerrainHeightAroundTrack(spline, cx, cz, config);
      if (cy > bestY && (config.waterLevel === null || cy > config.waterLevel + 3)) {
        bestY = cy;
        bestX = cx;
        bestZ = cz;
      }
    }
    const wx = bestX;
    const wz = bestZ;
    const wy = Math.max((config.waterLevel ?? -6) + 2, bestY);
    const wt = new THREE.Group();
    wt.position.set(wx, wy - 2.2, wz);
    wt.rotation.y = Math.atan2(wsp.nx * -side, wsp.nz * -side);
    const mast = new THREE.Mesh(wtMastGeo, wtMat);
    mast.position.y = 21;
    mast.castShadow = !options.isSoftwareGl;
    const nacelle = new THREE.Mesh(wtNacelleGeo, wtMat);
    nacelle.position.set(0, 42, 0.6);
    nacelle.castShadow = !options.isSoftwareGl;
    const hub = new THREE.Group();
    hub.position.set(0, 42, 3.0);
    for (let bl = 0; bl < 3; bl++) {
      const blade = new THREE.Mesh(wtBladeGeo, wtMat);
      blade.rotation.z = (bl / 3) * Math.PI * 2;
      blade.castShadow = !options.isSoftwareGl;
      hub.add(blade);
    }
    animatedRotors.push({ obj: hub, axis: 'z', speed: 1.05 + (w % 3) * 0.25 });
    wt.add(mast, nacelle, hub);
    group.add(wt);
  }
  disposables.push(wtMat, wtMastGeo, wtNacelleGeo, wtBladeGeo);

  // 13b. Universal Trackside Marshal Posts + Map-Specific Procedural Hero Landmarks
  const marshalPadGeo = new THREE.BoxGeometry(3.2, 0.4, 3.2);
  const marshalCabinGeo = new THREE.BoxGeometry(2.1, 2.5, 2.1);
  const marshalRoofGeo = new THREE.BoxGeometry(2.7, 0.24, 2.7);
  const marshalFlagGeo = new THREE.PlaneGeometry(0.9, 0.55);
  const marshalCabinMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.62, metalness: 0.14 });
  const marshalFlagMat = new THREE.MeshStandardMaterial({
    color: config.accentHex,
    emissive: config.accentHex,
    emissiveIntensity: config.hasFloodlights ? 0.55 : 0.1,
    side: THREE.DoubleSide,
    roughness: 0.5,
  });
  const marshalFlags: THREE.Mesh[] = [];
  for (const frac of [0.2, 0.45, 0.68, 0.9]) {
    const sp = spline.samples[Math.floor(frac * spline.samples.length) % spline.samples.length];
    const side = Math.floor(frac * 10) % 2 === 0 ? 1 : -1;
    const lat = side * (hw + 6.9);
    const mGrp = new THREE.Group();
    mGrp.position.set(sp.x + sp.nx * lat, sp.y + lat * Math.sin(sp.bankAngle) - 0.1, sp.z + sp.nz * lat);
    mGrp.rotation.y = Math.atan2(-sp.nx * side, -sp.nz * side);
    const mPad = new THREE.Mesh(marshalPadGeo, concreteMat);
    mPad.position.y = 0.2;
    mPad.receiveShadow = true;
    const mCabin = new THREE.Mesh(marshalCabinGeo, marshalCabinMat);
    mCabin.position.y = 1.65;
    mCabin.castShadow = !options.isSoftwareGl;
    mCabin.receiveShadow = true;
    const mRoof = new THREE.Mesh(marshalRoofGeo, gantryMat);
    mRoof.position.y = 3.05;
    mRoof.rotation.x = 0.12;
    mRoof.castShadow = !options.isSoftwareGl;
    const mFlagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1.8, 5), gantryMat);
    mFlagPole.position.set(0.95, 3.8, 0.95);
    const mFlag = new THREE.Mesh(marshalFlagGeo, marshalFlagMat);
    mFlag.position.set(1.4, 4.45, 0.95);
    marshalFlags.push(mFlag);
    mGrp.add(mPad, mCabin, mRoof, mFlagPole, mFlag);
    group.add(mGrp);
  }
  if (marshalFlags.length > 0) {
    frameUpdaters.push((t) => {
      marshalFlags.forEach((mf, idx) => {
        mf.rotation.y = Math.sin(t * 4.2 + idx * 1.7) * 0.35;
      });
    });
  }
  disposables.push(marshalPadGeo, marshalCabinGeo, marshalRoofGeo, marshalFlagGeo, marshalCabinMat, marshalFlagMat);

  // 13c. Dense Micro-Detailing: Cat-Eye Reflective Road Studs, FIA Apex Bollards, Trackside Junction Boxes & TV Camera Booms
  const studGeo = new THREE.BoxGeometry(0.16, 0.045, 0.22);
  const studMat = registerEmissive(new THREE.MeshStandardMaterial({
    color: '#fef3c7',
    emissive: config.hasFloodlights ? '#fbbf24' : '#f59e0b',
    emissiveIntensity: config.hasFloodlights ? 1.85 : 0.45,
    roughness: 0.2,
    metalness: 0.35,
  }));
  const studMax = Math.floor(spline.samples.length / 2) * 2;
  const roadStuds = new THREE.InstancedMesh(studGeo, studMat, studMax);
  let stIdx = 0;
  for (let i = 0; i < spline.samples.length && stIdx < studMax; i += 2) {
    const sp = spline.samples[i];
    const h = Math.atan2(sp.tx, sp.tz);
    const sinBank = Math.sin(sp.bankAngle);
    for (const side of [-1, 1]) {
      const lat = side * (hw - 0.72);
      dummy.position.set(sp.x + sp.nx * lat, sp.y + lat * sinBank + 0.024, sp.z + sp.nz * lat);
      dummy.rotation.set(0, h, -sp.bankAngle);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      roadStuds.setMatrixAt(stIdx++, dummy.matrix);
    }
  }
  roadStuds.count = stIdx;
  roadStuds.instanceMatrix.needsUpdate = true;
  roadStuds.computeBoundingSphere();
  roadStuds.matrixAutoUpdate = false;
  roadStuds.updateMatrix();
  group.add(roadStuds);
  disposables.push(studGeo, studMat);

  // Flexible FIA Apex Turn-In Bollards along high-curvature inside kerbs
  const bollardGeo = new THREE.CylinderGeometry(0.085, 0.11, 0.76, 8);
  bollardGeo.translate(0, 0.38, 0);
  const bollardMat = new THREE.MeshStandardMaterial({
    color: '#f97316',
    emissive: '#ea580c',
    emissiveIntensity: config.hasFloodlights ? 0.55 : 0.12,
    roughness: 0.42,
    metalness: 0.1,
  });
  const bollards = new THREE.InstancedMesh(bollardGeo, bollardMat, 96);
  bollardGeo.computeBoundingSphere();
  bollards.castShadow = !options.isSoftwareGl;
  let blIdx = 0;
  for (let i = 4; i < spline.samples.length && blIdx < 96; i += 3) {
    const sp = spline.samples[i];
    if (Math.abs(sp.curvature) < 0.0175) continue;
    const inSide = sp.curvature > 0 ? 1 : -1;
    const lat = inSide * (hw + 0.52);
    dummy.position.set(sp.x + sp.nx * lat, sp.y + lat * Math.sin(sp.bankAngle) + 0.04, sp.z + sp.nz * lat);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bollards.setMatrixAt(blIdx++, dummy.matrix);
  }
  bollards.count = blIdx;
  bollards.instanceMatrix.needsUpdate = true;
  bollards.computeBoundingSphere();
  bollards.matrixAutoUpdate = false;
  bollards.updateMatrix();
  group.add(bollards);
  disposables.push(bollardGeo, bollardMat);

  // Trackside Electrical Conduit Utility Cabinets + Telephoto Broadcast Camera Cranes along key turns
  const cabGeo = new THREE.BoxGeometry(0.85, 1.35, 0.55);
  const cabMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.58, metalness: 0.52 });
  const cabinets = new THREE.InstancedMesh(cabGeo, cabMat, 28);
  cabinets.castShadow = !options.isSoftwareGl;
  cabinets.receiveShadow = true;
  let cbIdx = 0;
  for (let i = 6; i < spline.samples.length && cbIdx < 28; i += 12) {
    const sp = spline.samples[i];
    const side = cbIdx % 2 === 0 ? 1 : -1;
    const lat = side * (hw + 5.45);
    dummy.position.set(sp.x + sp.nx * lat, sp.y + lat * Math.sin(sp.bankAngle) + 0.65, sp.z + sp.nz * lat);
    dummy.rotation.set(0, Math.atan2(sp.tx, sp.tz), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    cabinets.setMatrixAt(cbIdx++, dummy.matrix);
  }
  cabinets.count = cbIdx;
  cabinets.instanceMatrix.needsUpdate = true;
  cabinets.computeBoundingSphere();
  cabinets.matrixAutoUpdate = false;
  cabinets.updateMatrix();
  group.add(cabinets);
  fastHideObjects.push(cabinets);
  disposables.push(cabGeo, cabMat);

  const camPostGeo = new THREE.CylinderGeometry(0.14, 0.19, 4.4, 8);
  const camBodyGeo = new THREE.BoxGeometry(0.62, 0.48, 1.05);
  const camLensGeo = new THREE.CylinderGeometry(0.17, 0.21, 0.72, 10);
  camLensGeo.rotateX(Math.PI / 2);
  const camMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.32, metalness: 0.42 });
  const camLensMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.18, metalness: 0.86 });
  for (const frac of [0.14, 0.36, 0.62, 0.84]) {
    const sp = spline.samples[Math.floor(frac * spline.samples.length) % spline.samples.length];
    const side = Math.floor(frac * 10) % 2 === 0 ? -1 : 1;
    const lat = side * (hw + 6.2);
    const camGrp = new THREE.Group();
    camGrp.position.set(sp.x + sp.nx * lat, sp.y + lat * Math.sin(sp.bankAngle), sp.z + sp.nz * lat);
    camGrp.rotation.y = Math.atan2(-sp.nx * side, -sp.nz * side);
    const pole = new THREE.Mesh(camPostGeo, gantryMat);
    pole.position.y = 2.2;
    pole.castShadow = !options.isSoftwareGl;
    const head = new THREE.Mesh(camBodyGeo, camMat);
    head.position.set(0, 4.5, 0);
    head.castShadow = !options.isSoftwareGl;
    const lens = new THREE.Mesh(camLensGeo, camLensMat);
    lens.position.set(0, 4.48, 0.72);
    camGrp.add(pole, head, lens);
    group.add(camGrp);
  }
  disposables.push(camPostGeo, camBodyGeo, camLensGeo, camMat, camLensMat);

  if (config.id === 'coastal') {
    // Coastal Stone Viaduct Arches flanking elevated ridge turn + Mediterranean Marina Jetty & Sailboats
    const stoneMat = new THREE.MeshStandardMaterial({ color: '#b8a993', roughness: 0.9, metalness: 0.03 });
    const stoneTrimMat = new THREE.MeshStandardMaterial({ color: '#ded4c2', roughness: 0.85, metalness: 0.04 });
    const pierGeo = new THREE.BoxGeometry(2.2, 11.5, 2.2);
    const archCapGeo = new THREE.BoxGeometry(2.8, 1.1, 6.8);
    for (let i = Math.floor(spline.samples.length * 0.25); i <= Math.floor(spline.samples.length * 0.38); i += 6) {
      const sp = spline.samples[i % spline.samples.length];
      for (const side of [-1, 1]) {
        const lat = side * (hw + 4.9);
        const pier = new THREE.Mesh(pierGeo, stoneMat);
        pier.position.set(sp.x + sp.nx * lat, sp.y + lat * Math.sin(sp.bankAngle) - 5.9, sp.z + sp.nz * lat);
        pier.rotation.y = Math.atan2(sp.tx, sp.tz);
        pier.castShadow = !options.isSoftwareGl;
        pier.receiveShadow = true;
        const cap = new THREE.Mesh(archCapGeo, stoneTrimMat);
        cap.position.set(sp.x + sp.nx * lat, sp.y + lat * Math.sin(sp.bankAngle) - 0.55, sp.z + sp.nz * lat);
        cap.rotation.y = Math.atan2(sp.tx, sp.tz);
        cap.castShadow = !options.isSoftwareGl;
        cap.receiveShadow = true;
        group.add(pier, cap);
      }
    }

    // Marina Jetty Pier & 4 Procedural Sailboats + Rocky Coastal Sea-Stack Promontory & Lighthouse in the open bay
    const woodMat = new THREE.MeshStandardMaterial({ color: '#8a623f', roughness: 0.86, metalness: 0.04 });
    const hullMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.32, metalness: 0.12 });
    const sailMat = new THREE.MeshStandardMaterial({ color: '#fffbf2', roughness: 0.72, side: THREE.DoubleSide });
    const lhWhiteMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.72, metalness: 0.04 });
    const lhBandMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.62, metalness: 0.06 });
    const lhBeaconMat = registerEmissive(new THREE.MeshStandardMaterial({
      color: '#fde68a',
      emissive: '#fbbf24',
      emissiveIntensity: 3.2,
      roughness: 0.2,
    }));
    const wl = config.waterLevel ?? -4.2;

    // Terraced limestone sea-stacks breaking the horizon line across the bay (using photoscanned rockMat!)
    const seaStacks: Array<[number, number, number, number]> = [
      [76, 58, 12.5, 8.2],
      [63, 49, 6.2, 4.6],
      [-58, 48, 8.8, 5.4],
      [98, 76, 11.0, 6.8],
    ];
    seaStacks.forEach(([sx, sz, sr, sh]) => {
      const stack = new THREE.Mesh(rockGeo, rockMat);
      stack.position.set(sx, wl - 1.2, sz);
      stack.scale.set(sr * 0.55, sh * 0.48, sr * 0.45);
      stack.rotation.y = sx * 0.2;
      stack.castShadow = !options.isSoftwareGl;
      stack.receiveShadow = true;
      group.add(stack);
    });

    // Coastal Lighthouse standing proudly atop the main limestone headland (76, wl, 58)
    const lhGrp = new THREE.Group();
    lhGrp.position.set(76, wl + 2.4, 58);
    const lhPlinth = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.1, 3.2, 8), stoneMat);
    lhPlinth.position.y = 1.6;
    lhPlinth.castShadow = !options.isSoftwareGl;
    lhPlinth.receiveShadow = true;
    const lhShaftLow = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.7, 7.5, 12), lhWhiteMat);
    lhShaftLow.position.y = 6.9;
    lhShaftLow.castShadow = !options.isSoftwareGl;
    const lhBand = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.1, 2.4, 12), lhBandMat);
    lhBand.position.y = 11.8;
    lhBand.castShadow = !options.isSoftwareGl;
    const lhShaftTop = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.9, 4.0, 12), lhWhiteMat);
    lhShaftTop.position.y = 15.0;
    lhShaftTop.castShadow = !options.isSoftwareGl;
    const lhGallery = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.15, 0.55, 12), stoneTrimMat);
    lhGallery.position.y = 17.2;
    const lhLantern = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 1.85, 10), lhBeaconMat);
    lhLantern.position.y = 18.4;
    const lhCupola = new THREE.Mesh(new THREE.ConeGeometry(1.55, 1.65, 10), lhBandMat);
    lhCupola.position.y = 20.1;
    glowObjects.push(lhLantern);
    lhGrp.add(lhPlinth, lhShaftLow, lhBand, lhShaftTop, lhGallery, lhLantern, lhCupola);
    group.add(lhGrp);

    const pierGrp = new THREE.Group();
    pierGrp.position.set(6, wl + 1.15, 22);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.35, 34), woodMat);
    deck.position.set(0, 0, 17);
    deck.castShadow = !options.isSoftwareGl;
    deck.receiveShadow = true;
    pierGrp.add(deck);
    const pileGeo = new THREE.CylinderGeometry(0.18, 0.22, 4.5, 6);
    for (let pz = 3; pz <= 33; pz += 6) {
      for (const px of [-1.85, 1.85]) {
        const pile = new THREE.Mesh(pileGeo, woodMat);
        pile.position.set(px, -1.6, pz);
        pile.castShadow = !options.isSoftwareGl;
        pierGrp.add(pile);
      }
    }
    group.add(pierGrp);

    const boatCoords: Array<[number, number, number]> = [
      [-18, 52, 0.42],
      [24, 58, -0.35],
      [44, 42, 0.78],
      [-38, 66, -0.62],
    ];
    const boatGroups: Array<{ grp: THREE.Group; baseY: number; phase: number }> = [];
    boatCoords.forEach(([bx, bz, rot], idx) => {
      const bg = new THREE.Group();
      bg.position.set(bx, wl + 0.18, bz);
      bg.rotation.y = rot;
      const hull = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.1, 8.2), hullMat);
      hull.position.y = 0.25;
      hull.castShadow = !options.isSoftwareGl;
      hull.receiveShadow = true;
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.85, 3.6), woodMat);
      cabin.position.set(0, 1.1, -0.5);
      cabin.castShadow = !options.isSoftwareGl;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 10.5, 6), woodMat);
      mast.position.set(0, 5.8, 0.3);
      mast.castShadow = !options.isSoftwareGl;
      const sailGeo = new THREE.BufferGeometry();
      sailGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([0, 1.6, 0.3, 0, 10.5, 0.3, 0, 2.0, -3.4], 3)
      );
      sailGeo.computeVertexNormals();
      const mainSail = new THREE.Mesh(sailGeo, sailMat);
      mainSail.castShadow = !options.isSoftwareGl;
      bg.add(hull, cabin, mast, mainSail);
      group.add(bg);
      disposables.push(sailGeo);
      boatGroups.push({ grp: bg, baseY: wl + 0.18, phase: idx * 1.4 });
    });
    frameUpdaters.push((t) => {
      for (const b of boatGroups) {
        b.grp.position.y = b.baseY + Math.sin(t * 1.4 + b.phase) * 0.16;
        b.grp.rotation.z = Math.sin(t * 1.1 + b.phase) * 0.035;
      }
    });
    disposables.push(stoneMat, stoneTrimMat, pierGeo, archCapGeo, woodMat, hullMat, sailMat, lhWhiteMat, lhBandMat, lhBeaconMat, pileGeo);
  } else if (config.id === 'alpine') {
    // Avalanche Snow-Shed Gallery casting diagonal slat shadows + Cable-Car Gondola Line with 2 Animated Cabins
    const shedMat = new THREE.MeshStandardMaterial({ color: '#78828d', roughness: 0.88, metalness: 0.08 });
    const timberMat = new THREE.MeshStandardMaterial({ color: '#5c3c24', roughness: 0.84, metalness: 0.05 });
    const shedStart = Math.floor(spline.samples.length * 0.44);
    const shedEnd = Math.floor(spline.samples.length * 0.495);
    const shedColGeo = new THREE.BoxGeometry(0.65, 9.6, 0.65);
    const shedBeamGeo = new THREE.BoxGeometry(spline.width + 11.4, 0.65, 0.85);
    for (let i = shedStart; i <= shedEnd; i += 2) {
      const sp = spline.samples[i % spline.samples.length];
      const sg = new THREE.Group();
      sg.position.set(sp.x, sp.y, sp.z);
      sg.rotation.y = Math.atan2(sp.tx, sp.tz);
      const colL = new THREE.Mesh(shedColGeo, shedMat);
      colL.position.set(-hw - 5.2, 4.7, 0);
      colL.castShadow = !options.isSoftwareGl;
      colL.receiveShadow = true;
      const colR = new THREE.Mesh(shedColGeo, shedMat);
      colR.position.set(hw + 5.2, 4.7, 0);
      colR.castShadow = !options.isSoftwareGl;
      colR.receiveShadow = true;
      const roofBeam = new THREE.Mesh(shedBeamGeo, timberMat);
      roofBeam.position.set(0, 9.3, 0);
      roofBeam.rotation.z = -0.06;
      roofBeam.castShadow = !options.isSoftwareGl;
      roofBeam.receiveShadow = true;
      sg.add(colL, colR, roofBeam);
      group.add(sg);
    }

    // Alpine Gondola Line spanning across high summit ridge
    const spA = spline.samples[Math.floor(spline.samples.length * 0.34)];
    const spB = spline.samples[Math.floor(spline.samples.length * 0.56)];
    const pAx = spA.x + spA.nx * (hw + 34);
    const pAz = spA.z + spA.nz * (hw + 34);
    const pAy = getTerrainHeightAroundTrack(spline, pAx, pAz, config) + 22;
    const pBx = spB.x - spB.nx * (hw + 38);
    const pBz = spB.z - spB.nz * (hw + 38);
    const pBy = getTerrainHeightAroundTrack(spline, pBx, pBz, config) + 24;

    const cableDist = Math.hypot(pBx - pAx, pBy - pAy, pBz - pAz);
    const cableMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.78, roughness: 0.35 });
    const pylonGeo = new THREE.CylinderGeometry(0.45, 1.35, 25, 6);
    for (const [px, py, pz] of [[pAx, pAy, pAz], [pBx, pBy, pBz]] as const) {
      const pylon = new THREE.Mesh(pylonGeo, cableMat);
      pylon.position.set(px, py - 12.5, pz);
      pylon.castShadow = !options.isSoftwareGl;
      const crossArm = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.45, 0.6), cableMat);
      crossArm.position.set(px, py, pz);
      crossArm.rotation.y = Math.atan2(pBx - pAx, pBz - pAz);
      crossArm.castShadow = !options.isSoftwareGl;
      group.add(pylon, crossArm);
    }
    const cableGeo = new THREE.CylinderGeometry(0.08, 0.08, cableDist, 5);
    cableGeo.rotateX(Math.PI / 2);
    const cable = new THREE.Mesh(cableGeo, cableMat);
    cable.position.set((pAx + pBx) * 0.5, (pAy + pBy) * 0.5, (pAz + pBz) * 0.5);
    cable.lookAt(pBx, pBy, pBz);
    group.add(cable);

    const cabinRedMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.38, metalness: 0.35 });
    const cabinGlassMat = new THREE.MeshStandardMaterial({ color: '#7dd3fc', roughness: 0.14, metalness: 0.65 });
    const makeCabin = () => {
      const cg = new THREE.Group();
      const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.4, 5), cableMat);
      hanger.position.y = -1.2;
      const shell = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 3.2), cabinRedMat);
      shell.position.y = -3.2;
      shell.castShadow = !options.isSoftwareGl;
      const glass = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.0, 2.8), cabinGlassMat);
      glass.position.y = -3.0;
      cg.add(hanger, shell, glass);
      group.add(cg);
      return cg;
    };
    const cab1 = makeCabin();
    const cab2 = makeCabin();
    const cableYaw = Math.atan2(pBx - pAx, pBz - pAz);
    cab1.rotation.y = cableYaw;
    cab2.rotation.y = cableYaw;
    frameUpdaters.push((t) => {
      const u1 = 0.5 + 0.42 * Math.sin(t * 0.16);
      const u2 = 1.0 - u1;
      cab1.position.set(pAx + (pBx - pAx) * u1, pAy + (pBy - pAy) * u1, pAz + (pBz - pAz) * u1);
      cab2.position.set(pAx + (pBx - pAx) * u2, pAy + (pBy - pAy) * u2, pAz + (pBz - pAz) * u2);
    });
    disposables.push(shedMat, timberMat, shedColGeo, shedBeamGeo, cableMat, pylonGeo, cableGeo, cabinRedMat, cabinGlassMat);
  } else if (config.id === 'canyon') {
    // Mojave Dusk: Sculpted Red-Rock Sandstone Natural Arches spanning high above the circuit + Paddock Canopies
    const sandArchMat = new THREE.MeshStandardMaterial({
      color: '#b4532a',
      map: tex.rockAlbedo,
      normalMap: tex.rockNormal,
      roughness: 0.94,
      metalness: 0.02,
    });
    const stoneSegGeo = new THREE.DodecahedronGeometry(3.2, 1);
    for (const frac of [0.28, 0.72]) {
      const sp = spline.samples[Math.floor(frac * spline.samples.length) % spline.samples.length];
      const archGrp = new THREE.Group();
      archGrp.position.set(sp.x, sp.y, sp.z);
      archGrp.rotation.y = Math.atan2(sp.tx, sp.tz);
      const spanX = hw + 8.5;
      for (let step = 0; step <= 14; step++) {
        const theta = (step / 14) * Math.PI;
        const ax = Math.cos(theta) * spanX;
        const ay = Math.sin(theta) * 14.5 - 1.5;
        const block = new THREE.Mesh(stoneSegGeo, sandArchMat);
        block.position.set(ax, ay, 0);
        const bulge = 1.0 + Math.sin(step * 1.9) * 0.22;
        block.scale.set(1.25 * bulge, 1.05 * bulge, 1.35);
        block.rotation.set(step * 0.4, step * 0.7, step * 0.3);
        block.castShadow = !options.isSoftwareGl;
        block.receiveShadow = true;
        archGrp.add(block);
      }
      group.add(archGrp);
    }
    // Tensile Shade Canopies beside desert paddock
    const desertCanopyMat = new THREE.MeshStandardMaterial({ color: '#f5efe2', roughness: 0.72, side: THREE.DoubleSide });
    const postStMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.72, roughness: 0.4 });
    const tentRoofGeo = new THREE.ConeGeometry(5.5, 1.8, 4);
    tentRoofGeo.rotateY(Math.PI / 4);
    for (const frac of [0.16, 0.52]) {
      const sp = spline.samples[Math.floor(frac * spline.samples.length) % spline.samples.length];
      const cx = sp.x + sp.nx * (hw + 16);
      const cz = sp.z + sp.nz * (hw + 16);
      const cy = getTerrainHeightAroundTrack(spline, cx, cz, config);
      const cg = new THREE.Group();
      cg.position.set(cx, cy - 0.1, cz);
      const roof = new THREE.Mesh(tentRoofGeo, desertCanopyMat);
      roof.position.y = 4.6;
      roof.castShadow = !options.isSoftwareGl;
      roof.receiveShadow = true;
      cg.add(roof);
      for (const [px, pz] of [[-3.4, -3.4], [3.4, -3.4], [-3.4, 3.4], [3.4, 3.4]] as const) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 4.2, 6), postStMat);
        leg.position.set(px, 2.1, pz);
        leg.castShadow = !options.isSoftwareGl;
        cg.add(leg);
      }
      group.add(cg);
    }
    disposables.push(sandArchMat, stoneSegGeo, desertCanopyMat, postStMat, tentRoofGeo);
  } else if (config.id === 'twilight') {
    // Suzuka Twilight: GP Pedestrian Hospitality Skybridge + Outer Elevated Monorail Viaduct & Neon Train
    const brSp = spline.samples[Math.floor(spline.samples.length * 0.58)];
    const bridgeMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.72, roughness: 0.34 });
    const glassWalkMat = new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.18, metalness: 0.55, transparent: true, opacity: 0.72 });
    const neonTrimMat = registerEmissive(new THREE.MeshStandardMaterial({ color: '#22d3ee', emissive: '#22d3ee', emissiveIntensity: 2.2 }));
    const brGrp = new THREE.Group();
    brGrp.position.set(brSp.x, brSp.y, brSp.z);
    brGrp.rotation.y = Math.atan2(brSp.tx, brSp.tz);
    const brTowerGeo = new THREE.BoxGeometry(3.4, 12.2, 4.2);
    const brSpanW = spline.width + 13.5;
    const brDeck = new THREE.Mesh(new THREE.BoxGeometry(brSpanW, 0.75, 4.4), bridgeMat);
    brDeck.position.set(0, 9.2, 0);
    brDeck.castShadow = !options.isSoftwareGl;
    brDeck.receiveShadow = true;
    const brGlass = new THREE.Mesh(new THREE.BoxGeometry(brSpanW - 2.0, 2.6, 3.8), glassWalkMat);
    brGlass.position.set(0, 10.8, 0);
    const brRoof = new THREE.Mesh(new THREE.BoxGeometry(brSpanW + 0.6, 0.55, 4.8), bridgeMat);
    brRoof.position.set(0, 12.3, 0);
    brRoof.castShadow = !options.isSoftwareGl;
    const brNeonF = new THREE.Mesh(new THREE.BoxGeometry(brSpanW - 1.0, 0.22, 4.6), neonTrimMat);
    brNeonF.position.set(0, 9.35, 0);
    glowObjects.push(brNeonF);
    for (const side of [-1, 1]) {
      const tMesh = new THREE.Mesh(brTowerGeo, bridgeMat);
      tMesh.position.set(side * (hw + 7.2), 6.0, 0);
      tMesh.castShadow = !options.isSoftwareGl;
      tMesh.receiveShadow = true;
      brGrp.add(tMesh);
    }
    brGrp.add(brDeck, brGlass, brRoof, brNeonF);
    group.add(brGrp);

    // Outer Elevated Monorail Loop (radius 210m around circuit skyline, y = 21m)
    const monoR = 205;
    const monoY = 21;
    const monoCx = 0;
    const monoCz = -88;
    const railGeo = new THREE.TorusGeometry(monoR, 0.62, 6, 72);
    railGeo.rotateX(Math.PI / 2);
    const railMesh = new THREE.Mesh(railGeo, bridgeMat);
    railMesh.position.set(monoCx, monoY, monoCz);
    railMesh.castShadow = !options.isSoftwareGl;
    group.add(railMesh);
    const pierCylGeo = new THREE.CylinderGeometry(0.65, 1.15, 25, 8);
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI * 2;
      const mp = new THREE.Mesh(pierCylGeo, concreteMat);
      mp.position.set(monoCx + Math.cos(a) * monoR, monoY - 12.5, monoCz + Math.sin(a) * monoR);
      mp.castShadow = !options.isSoftwareGl;
      group.add(mp);
    }
    const trainCarMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.28, metalness: 0.45 });
    const trainGlowMat = registerEmissive(new THREE.MeshStandardMaterial({ color: '#f43f5e', emissive: '#f43f5e', emissiveIntensity: 2.8 }));
    const trainCarGeo = new THREE.BoxGeometry(2.6, 2.2, 8.8);
    const trainStripGeo = new THREE.BoxGeometry(2.72, 0.32, 8.6);
    const trainCars = [0, 1, 2].map(() => {
      const tg = new THREE.Group();
      const body = new THREE.Mesh(trainCarGeo, trainCarMat);
      body.castShadow = !options.isSoftwareGl;
      const strip = new THREE.Mesh(trainStripGeo, trainGlowMat);
      strip.position.y = 0.2;
      glowObjects.push(strip);
      tg.add(body, strip);
      group.add(tg);
      return tg;
    });
    frameUpdaters.push((t) => {
      trainCars.forEach((tc, idx) => {
        const ang = t * 0.14 - idx * 0.048;
        const x = monoCx + Math.cos(ang) * monoR;
        const z = monoCz + Math.sin(ang) * monoR;
        tc.position.set(x, monoY + 1.5, z);
        tc.rotation.y = Math.atan2(-Math.sin(ang), Math.cos(ang));
      });
    });
    disposables.push(bridgeMat, glassWalkMat, neonTrimMat, brTowerGeo, railGeo, pierCylGeo, trainCarMat, trainGlowMat, trainCarGeo, trainStripGeo);
  }

  // Dynamic On-Track 3D Beveled Racing / Braking Guide Chevrons (Green straight -> Amber turn-in -> Red braking zone)
  const guideShape = new THREE.Shape();
  guideShape.moveTo(0, 0.85);
  guideShape.lineTo(0.85, -0.45);
  guideShape.lineTo(0.54, -0.68);
  guideShape.lineTo(0, 0.28);
  guideShape.lineTo(-0.54, -0.68);
  guideShape.lineTo(-0.85, -0.45);
  guideShape.closePath();
  const guideGeo = new THREE.ExtrudeGeometry(guideShape, {
    depth: 0.025,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.014,
    bevelSegments: 1,
  });
  guideGeo.rotateX(-Math.PI / 2);
  const guideMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#ffffff',
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.15,
    transparent: true,
    opacity: 0.62,
  });
  const guideCount = Math.floor(spline.samples.length / 3);
  const racingLine = new THREE.InstancedMesh(guideGeo, guideMat, guideCount);
  let glIdx = 0;
  for (let i = 0; i < spline.samples.length && glIdx < guideCount; i += 3) {
    const sp = spline.samples[i];
    const nextSp = spline.samples[(i + 8) % spline.samples.length];
    const peakCurv = Math.max(Math.abs(sp.curvature), Math.abs(nextSp.curvature));
    dummy.position.set(sp.x, sp.y + 0.026, sp.z);
    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(
      -Math.asin(THREE.MathUtils.clamp(sp.ty, -0.4, 0.4)),
      Math.atan2(sp.tx, sp.tz),
      -sp.bankAngle
    );
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    racingLine.setMatrixAt(glIdx, dummy.matrix);
    racingLine.setColorAt(
      glIdx,
      new THREE.Color(peakCurv > 0.022 ? '#ef4444' : peakCurv > 0.012 ? '#f59e0b' : '#22c55e')
    );
    glIdx++;
  }
  dummy.rotation.order = 'XYZ';
  racingLine.count = glIdx;
  racingLine.instanceMatrix.needsUpdate = true;
  if (racingLine.instanceColor) racingLine.instanceColor.needsUpdate = true;
  racingLine.computeBoundingSphere();
  racingLine.matrixAutoUpdate = false;
  racingLine.updateMatrix();
  glowObjects.push(racingLine);
  group.add(racingLine);
  disposables.push(guideGeo, guideMat);

  return {
    group,
    pomUniforms,
    leafUniforms,
    waterUniforms: rippleSystem.uniforms,
    skyUniforms: { uTime: skyObj.uniforms.uTime, uAtmosEnabled: skyObj.uniforms.uAtmosEnabled },
    pushRipple: rippleSystem.pushRipple,
    sunDir,
    sunMesh,
    startLights,
    skyDome,
    emissiveMaterials,
    glowObjects,
    fastHideObjects,
    sssUniformsList,
    volumetricUniformsList,
    animatedRotors,
    updateAnimations: (elapsedTime: number) => {
      for (const fn of frameUpdaters) fn(elapsedTime);
    },
    motesMesh: motes,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
