import * as THREE from 'three';

export interface FlakeShaderUniforms {
  uFlakeColor: { value: THREE.Color };
  uPearlColor: { value: THREE.Color };
  uFlakeIntensity: { value: number };
  uPearlStrength: { value: number };
  uFlakeEnabled: { value: number };
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
}

/**
 * Metallic Clearcoat Flake Shader
 * Extends MeshPhysicalMaterial with view-dependent pearlescent flip/flop,
 * sun-aligned micro-flake Voronoi sparkle, and subtle clearcoat orange-peel breakup.
 */
export function createClearcoatFlakeMaterial(options: {
  paintColor: string;
  flakeColor: string;
  pearlColor: string;
  flakeIntensity: number;
  pearlStrength: number;
  enabled: boolean;
  envMapIntensity?: number;
}): { material: THREE.MeshPhysicalMaterial; uniforms: FlakeShaderUniforms } {
  const uniforms: FlakeShaderUniforms = {
    uFlakeColor: { value: new THREE.Color(options.flakeColor) },
    uPearlColor: { value: new THREE.Color(options.pearlColor) },
    uFlakeIntensity: { value: options.flakeIntensity },
    uPearlStrength: { value: options.pearlStrength },
    uFlakeEnabled: { value: options.enabled ? 1.0 : 0.0 },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.72, 0.28, -0.63).normalize() },
  };

  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(options.paintColor),
    metalness: 0.56,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.055,
    reflectivity: 0.92,
    ior: 1.54,
    envMapIntensity: options.envMapIntensity ?? 0.62,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFlakeColor = uniforms.uFlakeColor;
    shader.uniforms.uPearlColor = uniforms.uPearlColor;
    shader.uniforms.uFlakeIntensity = uniforms.uFlakeIntensity;
    shader.uniforms.uPearlStrength = uniforms.uPearlStrength;
    shader.uniforms.uFlakeEnabled = uniforms.uFlakeEnabled;
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSunDir = uniforms.uSunDir;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlakeObjPos;
        varying vec3 vFlakeWorldPos;
        varying vec3 vFlakeWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFlakeObjPos = position;
        vFlakeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vFlakeWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uFlakeColor;
        uniform vec3 uPearlColor;
        uniform float uFlakeIntensity;
        uniform float uPearlStrength;
        uniform float uFlakeEnabled;
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vFlakeObjPos;
        varying vec3 vFlakeWorldPos;
        varying vec3 vFlakeWorldNormal;

        float flakeHash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        vec3 flakeHash33(vec3 p) {
          p = vec3(
            dot(p, vec3(127.1, 311.7, 74.7)),
            dot(p, vec3(269.5, 183.3, 246.1)),
            dot(p, vec3(113.5, 271.9, 124.6))
          );
          return fract(sin(p) * 43758.5453123);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uFlakeEnabled > 0.5) {
          vec3 Nview = normalize(vNormal);
          vec3 Vview = normalize(vViewPosition);
          float ndotv = clamp(dot(Nview, Vview), 0.0, 1.0);

          // Pearlescent dual-tone flip-flop color shift at grazing angles
          float flop = pow(1.0 - ndotv, 2.35) * uPearlStrength;
          diffuseColor.rgb = mix(diffuseColor.rgb, uPearlColor, flop * 0.58);

          // Deep candy-coat richness facing the camera (Forza automotive lacquer depth)
          diffuseColor.rgb *= mix(0.76, 1.08, pow(1.0 - ndotv, 1.35));
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uFlakeEnabled > 0.5) {
          vec3 Nw = normalize(vFlakeWorldNormal);
          vec3 Vworld = normalize(cameraPosition - vFlakeWorldPos);
          vec3 Lsun = normalize(uSunDir);

          // Subtle orange-peel micro-undulation for authentic hand-sprayed clearcoat ribbons
          vec3 peelCell = vFlakeObjPos * 52.0;
          vec3 peelOff = (vec3(
            sin(peelCell.x * 1.7 + peelCell.z * 0.9),
            sin(peelCell.y * 1.5 - peelCell.x * 1.1),
            cos(peelCell.z * 1.6 + peelCell.y * 0.8)
          )) * 0.012;
          vec3 clearN = normalize(Nw + peelOff);
          vec3 Hsun = normalize(Lsun + Vworld);
          float coatSpec = pow(max(0.0, dot(clearN, Hsun)), 320.0) * 1.45;
          float coatSheen = pow(max(0.0, dot(clearN, Hsun)), 48.0) * 0.22;

          // Two-layer metallic micro-flake sparkle aligned to actual scene sun vector
          vec3 cell = floor(vFlakeObjPos * 360.0);
          vec3 rnd = flakeHash33(cell);
          float flakeMask = step(0.48, flakeHash31(cell + vec3(3.1, 7.2, 1.7)));
          vec3 flakeN = normalize(Nw + (rnd - 0.5) * 0.36);
          float sparkle = pow(max(0.0, dot(reflect(-Vworld, flakeN), Lsun)), 56.0);
          float sheen = pow(max(0.0, dot(flakeN, Hsun)), 22.0) * 0.28;
          float flakeAmt = (sparkle * 1.1 + sheen * 0.42) * flakeMask * uFlakeIntensity;

          // Ultra-fine secondary shimmer flake layer visible close-up
          vec3 cell2 = floor(vFlakeObjPos * 580.0 + 11.7);
          vec3 rnd2 = flakeHash33(cell2);
          float flakeMask2 = step(0.62, flakeHash31(cell2));
          float sparkle2 = pow(max(0.0, dot(reflect(-Vworld, normalize(Nw + (rnd2 - 0.5) * 0.44)), Lsun)), 72.0);
          flakeAmt += sparkle2 * flakeMask2 * 0.42 * uFlakeIntensity;

          // Subtle fresnel golden rim catch & candy-coat subsurface scattering along fender creases
          float fresnel = pow(1.0 - max(0.0, dot(Nw, Vworld)), 3.6);
          float sunCatch = max(0.0, dot(reflect(-Vworld, Nw), Lsun));
          float candySss = pow(clamp(dot(Vworld, -normalize(Lsun + Nw * 0.35)), 0.0, 1.0), 2.5) * 0.16;
          outgoingLight += uFlakeColor * (flakeAmt * 0.3 + coatSheen * 0.28)
            + diffuseColor.rgb * candySss
            + vec3(1.0, 0.94, 0.84) * (coatSpec * 0.55 + fresnel * sunCatch * 0.26);
        }
        #include <opaque_fragment>`
      );
  };

  material.customProgramCacheKey = () => 'apex-clearcoat-flake-v3';
  return { material, uniforms };
}
