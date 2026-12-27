import * as THREE from 'three';

const POOL_SIZE = 340;

interface SmokeParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  growth: number;
  seed: number;
  kind: number; // 0 = tire smoke, 1 = gravel dust, 2 = water spray, 3 = boost flame, 4 = sparks
}

/**
 * Volumetric Smoke, Spray, Nitro & Metallic Spark Particle System (Zero-GC Pooled InstancedMesh)
 * Uses soft FBM scrolling noise billboards with forward sun-scattering rim lighting
 * plus bright emissive metallic spark streaks for collisions, curb scrapes, and exhaust pops.
 */
export class VolumetricSmokeSystem {
  readonly mesh: THREE.InstancedMesh;
  readonly material: THREE.ShaderMaterial;
  private particles: SmokeParticle[] = [];
  private cursor = 0;
  private dummy = new THREE.Object3D();
  private seedsAttr: THREE.InstancedBufferAttribute;
  private agesAttr: THREE.InstancedBufferAttribute;
  private kindsAttr: THREE.InstancedBufferAttribute;
  private enabled = true;

  constructor(sunDir: THREE.Vector3, sunColor: string) {
    const geom = new THREE.PlaneGeometry(1, 1);

    const seeds = new Float32Array(POOL_SIZE);
    const ages = new Float32Array(POOL_SIZE);
    const kinds = new Float32Array(POOL_SIZE);
    this.seedsAttr = new THREE.InstancedBufferAttribute(seeds, 1);
    this.agesAttr = new THREE.InstancedBufferAttribute(ages, 1);
    this.kindsAttr = new THREE.InstancedBufferAttribute(kinds, 1);
    geom.setAttribute('aSeed', this.seedsAttr);
    geom.setAttribute('aAge', this.agesAttr);
    geom.setAttribute('aKind', this.kindsAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDir.clone().normalize() },
        uSunColor: { value: new THREE.Color(sunColor) },
      },
      vertexShader: `
        attribute float aSeed;
        attribute float aAge;
        attribute float aKind;
        varying vec2 vUv;
        varying float vSeed;
        varying float vAge;
        varying float vKind;
        varying vec3 vWorldPos;

        void main() {
          vUv = uv;
          vSeed = aSeed;
          vAge = aAge;
          vKind = aKind;
          vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float scaleX = length(instanceMatrix[0].xyz);
          float scaleY = length(instanceMatrix[1].xyz);
          float rot = aSeed * 6.2831 + aAge * (aKind > 3.5 ? 0.0 : 1.05);
          float c = cos(rot);
          float s = sin(rot);
          vec2 offset = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
          mvCenter.xy += offset * vec2(scaleX, scaleY);
          vWorldPos = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec2 vUv;
        varying float vSeed;
        varying float vAge;
        varying float vKind;
        varying vec3 vWorldPos;

        float h21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = h21(i);
          float b = h21(i + vec2(1.0, 0.0));
          float c = h21(i + vec2(0.0, 1.0));
          float d = h21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 3; i++) {
            v += a * noise(p);
            p *= 2.08;
            a *= 0.5;
          }
          return v;
        }

        void main() {
          if (vAge <= 0.0 || vAge >= 1.0) discard;
          vec2 p = vUv - 0.5;

          // Kind 4: Hot emissive metallic sparks (triggers bloom!)
          if (vKind > 3.5) {
            float core = exp(-dot(p * vec2(1.6, 4.2), p * vec2(1.6, 4.2)) * 22.0);
            float fade = 1.0 - smoothstep(0.25, 1.0, vAge);
            float a = core * fade;
            if (a < 0.02) discard;
            vec3 sparkCol = mix(vec3(3.2, 2.6, 1.1), vec3(2.8, 0.75, 0.12), vAge);
            gl_FragColor = vec4(sparkCol, a);
            return;
          }

          float dist = length(p);
          float radial = smoothstep(0.5, 0.08, dist);
          float cloud = fbm(vUv * 4.0 + vec2(vSeed * 12.0, uTime * 0.35 - vAge * 0.9));
          float density = radial * smoothstep(0.16, 0.76, cloud);

          float fade = smoothstep(0.0, 0.12, vAge) * (1.0 - smoothstep(0.35, 1.0, vAge));
          float alpha = density * fade * (vKind > 2.5 ? 0.96 : vKind > 1.5 ? 0.56 : 0.62);
          if (alpha < 0.015) discard;

          vec3 V = normalize(cameraPosition - vWorldPos);
          float scatter = pow(clamp(dot(V, -uSunDir), 0.0, 1.0), 2.2);
          float selfLit = clamp(0.46 + vUv.y * 0.48 + cloud * 0.30, 0.0, 1.0);

          vec3 baseCol = vec3(0.94, 0.95, 0.99); // dense billowing tire smoke
          if (vKind > 0.5 && vKind < 1.5) baseCol = vec3(0.84, 0.68, 0.46); // golden gravel rooster tail
          else if (vKind >= 1.5 && vKind < 2.5) baseCol = vec3(0.82, 0.94, 1.0); // sparkling puddle spray
          else if (vKind >= 2.5) baseCol = mix(vec3(2.0, 1.05, 0.28), vec3(0.32, 1.35, 2.25), smoothstep(0.0, 0.85, vAge)); // balanced orange-to-cyan nitro flame

          vec3 col = baseCol * selfLit + uSunColor * scatter * (vKind > 2.5 ? 0.28 : 0.44);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.InstancedMesh(geom, this.material, POOL_SIZE);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;

    for (let i = 0; i < POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 1,
        life: 1,
        size: 0.1,
        growth: 1,
        seed: Math.random(),
        kind: 0,
      });
      this.dummy.position.set(0, -999, 0);
      this.dummy.scale.set(0.01, 0.01, 0.01);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.mesh.visible = enabled;
  }

  setLighting(sunDir: THREE.Vector3, sunColor: string): void {
    this.material.uniforms.uSunDir.value.copy(sunDir).normalize();
    this.material.uniforms.uSunColor.value.set(sunColor);
  }

  emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    kind: 0 | 1 | 2 | 3 | 4,
    size = 0.75,
    life = 1.05
  ): void {
    if (!this.enabled) return;
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % POOL_SIZE;
    p.active = true;
    p.x = x + (Math.random() - 0.5) * (kind === 4 ? 0.12 : 0.28);
    p.y = y;
    p.z = z + (Math.random() - 0.5) * (kind === 4 ? 0.12 : 0.28);
    p.vx = vx + (Math.random() - 0.5) * (kind === 4 ? 6.5 : 1.4);
    p.vy = vy + Math.random() * (kind === 4 ? 4.2 : 0.9);
    p.vz = vz + (Math.random() - 0.5) * (kind === 4 ? 6.5 : 1.4);
    p.age = 0;
    p.life = life * (0.82 + Math.random() * 0.36);
    p.size = size;
    p.growth = kind === 4 ? -0.35 : kind === 3 ? -0.42 : kind === 2 ? 1.85 : 2.75;
    p.seed = Math.random();
    p.kind = kind;
  }

  emitSparks(x: number, y: number, z: number, vx: number, vz: number, count = 8): void {
    if (!this.enabled) return;
    for (let i = 0; i < count; i++) {
      this.emit(x, y, z, -vx * 0.25, 1.8, -vz * 0.25, 4, 0.38, 0.32);
    }
  }

  update(dt: number, elapsedTime: number): void {
    this.material.uniforms.uTime.value = elapsedTime;
    let dirty = false;

    for (let i = 0; i < POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.agesAttr.setX(i, 1);
        this.dummy.position.set(0, -999, 0);
        this.dummy.scale.set(0.01, 0.01, 0.01);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const normAge = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= p.kind === 4 ? 0.96 : 0.94;
      p.vz *= p.kind === 4 ? 0.96 : 0.94;
      p.vy += (p.kind === 4 ? -11.0 : p.kind === 2 ? -2.4 : 0.65) * dt;
      if (p.kind === 4 && p.y < 0.08) {
        p.y = 0.08;
        p.vy = Math.abs(p.vy) * 0.45;
      }

      const s = Math.max(0.05, p.size + p.growth * p.age);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.set(s, s, 1);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.seedsAttr.setX(i, p.seed);
      this.agesAttr.setX(i, normAge);
      this.kindsAttr.setX(i, p.kind);
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.seedsAttr.needsUpdate = true;
      this.agesAttr.needsUpdate = true;
      this.kindsAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
