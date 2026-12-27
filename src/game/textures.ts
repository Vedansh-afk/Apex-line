import * as THREE from 'three';

const ASPHALT_ALBEDO_URL = '/src/assets/images/tarmac_racing_seamless_1798178596041.jpg';
const ROCK_ALBEDO_URL = '/src/assets/images/cliff_rock_seamless_1798177125204.jpg';
const CONCRETE_ALBEDO_URL = '/src/assets/images/track_concrete_seamless_1798177123514.jpg';
const TERRAIN_GRASS_URL = '/src/assets/images/terrain_grass_seamless_1798178183506.jpg';
const CURB_RUMBLE_URL = '/src/assets/images/curb_rumble_seamless_1798178182207.jpg';
const BARRIER_ARMCO_URL = '/src/assets/images/barrier_armco_seamless_1798178596477.jpg';

export interface ProceduralTexturePack {
  asphaltAlbedo: THREE.Texture;
  asphaltNormal: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  asphaltHeight: THREE.CanvasTexture;
  rockAlbedo: THREE.Texture;
  rockNormal: THREE.CanvasTexture;
  terrainGrassAlbedo: THREE.Texture;
  concreteAlbedo: THREE.Texture;
  barrierAlbedo: THREE.Texture;
  leafCluster: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  curbTexture: THREE.Texture;
  startFinishTexture: THREE.CanvasTexture;
  carbonTexture: THREE.CanvasTexture;
  distanceBoardTextures: Record<string, THREE.CanvasTexture>;
  headlightConeTexture: THREE.CanvasTexture;
  bindAsyncMaterialMaps: (targets: {
    asphaltMat?: THREE.MeshStandardMaterial;
    pomHeightUniform?: { value: THREE.Texture };
    rockMats?: THREE.MeshStandardMaterial[];
    terrainMat?: THREE.MeshStandardMaterial;
    curbMat?: THREE.MeshStandardMaterial;
    barrierMat?: THREE.MeshStandardMaterial;
    apronMat?: THREE.MeshStandardMaterial;
    concreteMats?: THREE.MeshStandardMaterial[];
  }) => void;
  dispose: () => void;
}

interface DerivedPbrSet {
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  height: THREE.CanvasTexture;
}

function makeNoise(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

function configureRepeat(tex: THREE.Texture, rx: number, ry: number, maxAniso: number, isSrgb: boolean): void {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = maxAniso;
  if (isSrgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
}

/**
 * Extracts toroidally-seamless Sobel normal, cavity roughness, and luminance height maps
 * directly from any loaded photoscanned JPG albedo image.
 */
function derivePhotoscannedPbrMaps(
  image: CanvasImageSource,
  options: {
    size?: number;
    normalStrength: number;
    roughMin: number;
    roughMax: number;
    invertCavityRoughness?: boolean;
    repeatX: number;
    repeatY: number;
    maxAniso: number;
  }
): DerivedPbrSet | null {
  const size = options.size ?? 256;
  try {
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = size;
    srcCanvas.height = size;
    const sCtx = srcCanvas.getContext('2d');
    if (!sCtx) return null;
    sCtx.drawImage(image, 0, 0, size, size);
    const pixels = sCtx.getImageData(0, 0, size, size).data;

    const lum = new Float32Array(size * size);
    for (let i = 0; i < size * size; i++) {
      const r = pixels[i * 4] / 255;
      const g = pixels[i * 4 + 1] / 255;
      const b = pixels[i * 4 + 2] / 255;
      lum[i] = r * 0.299 + g * 0.587 + b * 0.114;
    }

    const nCanvas = document.createElement('canvas');
    const rCanvas = document.createElement('canvas');
    const hCanvas = document.createElement('canvas');
    nCanvas.width = rCanvas.width = hCanvas.width = size;
    nCanvas.height = rCanvas.height = hCanvas.height = size;

    const nCtx = nCanvas.getContext('2d')!;
    const rCtx = rCanvas.getContext('2d')!;
    const hCtx = hCanvas.getContext('2d')!;

    const nImg = nCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const hImg = hCtx.createImageData(size, size);

    const s = options.normalStrength;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;

        // Toroidal 3x3 Sobel gradients from photoscanned albedo micro-detail
        const tl = lum[ym * size + xm];
        const tc = lum[ym * size + x];
        const tr = lum[ym * size + xp];
        const ml = lum[y * size + xm];
        const mc = lum[y * size + x];
        const mr = lum[y * size + xp];
        const bl = lum[yp * size + xm];
        const bc = lum[yp * size + x];
        const br = lum[yp * size + xp];

        const gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * 0.25;
        const gy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * 0.25;

        const dx = -gx * s;
        const dy = -gy * s;
        const dz = 1.0;
        const len = Math.hypot(dx, dy, dz) || 1;

        const idx = (y * size + x) * 4;
        nImg.data[idx] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
        nImg.data[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
        nImg.data[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
        nImg.data[idx + 3] = 255;

        const roughT = options.invertCavityRoughness ? 1.0 - mc : mc;
        const roughVal = options.roughMin + roughT * (options.roughMax - options.roughMin);
        const rv = Math.round(Math.max(0.08, Math.min(0.98, roughVal)) * 255);
        rImg.data[idx] = rv;
        rImg.data[idx + 1] = rv;
        rImg.data[idx + 2] = rv;
        rImg.data[idx + 3] = 255;

        const hv = Math.round(Math.max(0, Math.min(1, mc * 0.85 + 0.08)) * 255);
        hImg.data[idx] = hv;
        hImg.data[idx + 1] = hv;
        hImg.data[idx + 2] = hv;
        hImg.data[idx + 3] = 255;
      }
    }

    nCtx.putImageData(nImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    hCtx.putImageData(hImg, 0, 0);

    const normal = new THREE.CanvasTexture(nCanvas);
    const roughness = new THREE.CanvasTexture(rCanvas);
    const height = new THREE.CanvasTexture(hCanvas);

    configureRepeat(normal, options.repeatX, options.repeatY, options.maxAniso, false);
    configureRepeat(roughness, options.repeatX, options.repeatY, options.maxAniso, false);
    configureRepeat(height, options.repeatX, options.repeatY, options.maxAniso, false);

    return { normal, roughness, height };
  } catch {
    return null;
  }
}

function createAsphaltReliefMaps(size = 512): {
  height: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const hData = new Float32Array(size * size);
  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;
  const hImg = hCtx.createImageData(size, size);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Multi-scale aggregate: fine silica grit + medium gravel + weathered undulations
      const n1 = makeNoise(x, y, 1.3);
      const n2 = makeNoise(Math.floor(x / 2), Math.floor(y / 2), 4.7);
      const n3 = makeNoise(Math.floor(x / 4), Math.floor(y / 4), 9.1);
      const n4 = makeNoise(Math.floor(x / 12), Math.floor(y / 12), 17.5);
      // Tileable low-frequency patchiness for worn tar & damp cavities
      const patch =
        0.5 +
        0.5 *
          Math.sin((x / size) * Math.PI * 4.0 + Math.cos((y / size) * Math.PI * 2.0) * 1.4) *
          Math.cos((y / size) * Math.PI * 4.0 - Math.sin((x / size) * Math.PI * 2.0) * 1.1);
      // Occasional micro-crack seams running across the tarmac
      const crackA = Math.abs(Math.sin((x / size) * Math.PI * 6.0 + n4 * 0.9 + Math.sin((y / size) * Math.PI * 4.0) * 0.6));
      const crackB = Math.abs(Math.sin((y / size) * Math.PI * 4.0 + n3 * 0.55 + Math.cos((x / size) * Math.PI * 6.0) * 0.5));
      const crack = Math.min(1, Math.pow(Math.min(crackA, crackB) / 0.032, 0.7));
      const crackMask = crackA < 0.028 || crackB < 0.022 ? crack * 0.65 : 1.0;

      const rawH = n1 * 0.22 + n2 * 0.34 + n3 * 0.26 + n4 * 0.18;
      const h = Math.max(0, Math.min(1, (rawH * 0.85 + patch * 0.15) * crackMask));
      hData[y * size + x] = h;

      const idx = (y * size + x) * 4;
      const hv = Math.round(h * 255);
      hImg.data[idx] = hv;
      hImg.data[idx + 1] = hv;
      hImg.data[idx + 2] = hv;
      hImg.data[idx + 3] = 255;

      // Coarse weathered mineral asphalt roughness
      const silicaSpec = n1 > 0.91 ? -0.10 : 0.0;
      const roughBase = 0.62 + (1.0 - h) * 0.26 - patch * 0.06 + silicaSpec;
      const rv = Math.round(Math.max(0.42, Math.min(0.95, roughBase)) * 255);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);
  const strength = 1.25;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = hData[y * size + ((x - 1 + size) % size)];
      const hR = hData[y * size + ((x + 1) % size)];
      const hU = hData[((y - 1 + size) % size) * size + x];
      const hD = hData[((y + 1) % size) * size + x];
      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz);
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  return {
    height: new THREE.CanvasTexture(hCanvas),
    roughness: new THREE.CanvasTexture(rCanvas),
    normal: new THREE.CanvasTexture(nCanvas),
  };
}

function createStratifiedRockNormal(size = 256): THREE.CanvasTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      const strata = Math.sin(ny * Math.PI * 10.0 + Math.sin(nx * Math.PI * 4.0) * 0.7) * 0.36;
      const ridge = Math.abs(Math.sin(nx * Math.PI * 6.0 - ny * Math.PI * 4.0)) * 0.32;
      const grit = makeNoise(x, y, 6.1) * 0.16 + makeNoise(Math.floor(x / 3), Math.floor(y / 3), 12.7) * 0.16;
      h[y * size + x] = strata + ridge + grit;
    }
  }
  const nCanvas = document.createElement('canvas');
  nCanvas.width = nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);
  const strength = 2.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h[y * size + ((x - 1 + size) % size)] - h[y * size + ((x + 1) % size)]) * strength;
      const dy = (h[((y - 1 + size) % size) * size + x] - h[((y + 1) % size) * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1.0);
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  return new THREE.CanvasTexture(nCanvas);
}

function createLeafClusterTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 84; i++) {
    const angle = (i / 84) * Math.PI * 2 + (makeNoise(i, 1, 3) - 0.5) * 0.6;
    const rad = Math.pow(makeNoise(i, 2, 7), 0.58) * 98;
    const cx = size / 2 + Math.cos(angle) * rad;
    const cy = size / 2 + Math.sin(angle) * rad;
    const leafW = 18 + makeNoise(i, 3, 11) * 18;
    const leafH = 28 + makeNoise(i, 4, 13) * 22;
    const shade = 165 + Math.floor(makeNoise(i, 5, 19) * 90);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle + Math.PI / 2 + (makeNoise(i, 6, 23) - 0.5) * 0.9);
    ctx.fillStyle = `rgb(${Math.round(shade * 0.84)}, ${shade}, ${Math.round(shade * 0.78)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, leafW * 0.5, leafH * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size * 0.48);
  grad.addColorStop(0, 'rgba(0,0,0,0.92)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.52)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

function createHeadlightConeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 256, 0, 0);
  grad.addColorStop(0, 'rgba(224,242,254,0.85)');
  grad.addColorStop(0.35, 'rgba(224,242,254,0.32)');
  grad.addColorStop(1, 'rgba(224,242,254,0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(48, 256);
  ctx.lineTo(80, 256);
  ctx.lineTo(126, 0);
  ctx.lineTo(2, 0);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDistanceBoardTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 118, 118);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 68);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCurbTexture(colorA: string, colorB: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = colorA;
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = colorB;
  ctx.fillRect(0, 64, 128, 64);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let i = 0; i < 160; i++) {
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 5, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createStartFinishTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const cellsX = 16;
  const cellsY = 4;
  const cw = canvas.width / cellsX;
  const ch = canvas.height / cellsY;
  for (let y = 0; y < cellsY; y++) {
    for (let x = 0; x < cellsX; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#f1f5f9' : '#111827';
      ctx.fillRect(x * cw, y * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCarbonTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#11141a';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      ctx.fillStyle = ((x + y) / 8) % 2 === 0 ? '#242934' : '#0e1117';
      ctx.fillRect(x, y, 7, 7);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFallbackSurface(baseHex: string, speckleHex: string): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = speckleHex;
  for (let i = 0; i < 1800; i++) {
    ctx.globalAlpha = 0.08 + makeNoise(i, 2, 5) * 0.2;
    ctx.fillRect(makeNoise(i, 0, 1) * size, makeNoise(i, 1, 2) * size, 2, 2);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTexturePack(
  renderer: THREE.WebGLRenderer,
  curbColorA: string,
  curbColorB: string,
  options?: { isMobile?: boolean }
): ProceduralTexturePack {
  const isMobile = Boolean(options?.isMobile);
  const hwMaxAniso = renderer.capabilities.getMaxAnisotropy();
  const maxAniso = isMobile ? Math.min(4, hwMaxAniso) : hwMaxAniso;
  const loader = new THREE.TextureLoader();

  const asphaltFallback = createFallbackSurface('#2a2e35', '#444a55');
  const rockFallback = createFallbackSurface('#9a8974', '#6d5e4d');
  const terrainGrassFallback = createFallbackSurface('#606c42', '#7d744f');
  const concreteFallback = createFallbackSurface('#8d9093', '#707378');
  const barrierFallback = createFallbackSurface('#9ba3ad', '#6b7280');

  configureRepeat(asphaltFallback, 2, 2, maxAniso, true);
  configureRepeat(rockFallback, 10, 10, maxAniso, true);
  configureRepeat(terrainGrassFallback, 18, 18, maxAniso, true);
  configureRepeat(concreteFallback, 3, 2, maxAniso, true);
  configureRepeat(barrierFallback, 1, 1, maxAniso, true);

  const loadedDisposables: THREE.Texture[] = [];
  let disposed = false;

  const relief = createAsphaltReliefMaps(isMobile ? 256 : 512);
  configureRepeat(relief.height, 2, 2, maxAniso, false);
  configureRepeat(relief.roughness, 2, 2, maxAniso, false);
  configureRepeat(relief.normal, 2, 2, maxAniso, false);

  const rockNormal = createStratifiedRockNormal(isMobile ? 128 : 256);
  configureRepeat(rockNormal, 12, 12, maxAniso, false);

  const leafCluster = createLeafClusterTexture();
  const contactShadow = createContactShadowTexture();
  const curbTexture = createCurbTexture(curbColorA, curbColorB);
  curbTexture.anisotropy = maxAniso;
  const startFinishTexture = createStartFinishTexture();
  startFinishTexture.anisotropy = maxAniso;
  const carbonTexture = createCarbonTexture();
  const headlightConeTexture = createHeadlightConeTexture();

  const distanceBoardTextures: Record<string, THREE.CanvasTexture> = {
    '150': createDistanceBoardTexture('150'),
    '100': createDistanceBoardTexture('100'),
    '50': createDistanceBoardTexture('50'),
  };

  function bindAsyncMaterialMaps(targets: {
    asphaltMat?: THREE.MeshStandardMaterial;
    pomHeightUniform?: { value: THREE.Texture };
    rockMats?: THREE.MeshStandardMaterial[];
    terrainMat?: THREE.MeshStandardMaterial;
    curbMat?: THREE.MeshStandardMaterial;
    barrierMat?: THREE.MeshStandardMaterial;
    apronMat?: THREE.MeshStandardMaterial;
    concreteMats?: THREE.MeshStandardMaterial[];
  }): void {
    if (targets.asphaltMat) {
      const m = targets.asphaltMat;
      loader.load(ASPHALT_ALBEDO_URL, (loaded) => {
        if (disposed) { loaded.dispose(); return; }
        configureRepeat(loaded, 2, 2, maxAniso, true);
        loadedDisposables.push(loaded);
        m.map = loaded;
        const pbr = derivePhotoscannedPbrMaps(loaded.image, {
          size: 256,
          normalStrength: 1.55,
          roughMin: 0.62,
          roughMax: 0.94,
          invertCavityRoughness: true,
          repeatX: 2,
          repeatY: 2,
          maxAniso,
        });
        if (pbr) {
          loadedDisposables.push(pbr.normal, pbr.roughness, pbr.height);
          m.normalMap = pbr.normal;
          m.roughnessMap = pbr.roughness;
          if (targets.pomHeightUniform) {
            targets.pomHeightUniform.value = pbr.height;
          }
        }
        m.needsUpdate = true;
      });
    }
    if (targets.barrierMat) {
      const m = targets.barrierMat;
      loader.load(BARRIER_ARMCO_URL, (loaded) => {
        if (disposed) { loaded.dispose(); return; }
        configureRepeat(loaded, 1, 1, maxAniso, true);
        loadedDisposables.push(loaded);
        m.map = loaded;
        const pbr = derivePhotoscannedPbrMaps(loaded.image, {
          size: 256,
          normalStrength: 2.2,
          roughMin: 0.28,
          roughMax: 0.68,
          invertCavityRoughness: true,
          repeatX: 1,
          repeatY: 1,
          maxAniso,
        });
        if (pbr) {
          loadedDisposables.push(pbr.normal, pbr.roughness, pbr.height);
          m.normalMap = pbr.normal;
          m.normalScale = new THREE.Vector2(0.85, 0.85);
          m.roughnessMap = pbr.roughness;
        }
        m.needsUpdate = true;
      });
    }
    if (targets.rockMats && targets.rockMats.length > 0) {
      const mats = targets.rockMats;
      loader.load(ROCK_ALBEDO_URL, (loaded) => {
        if (disposed) { loaded.dispose(); return; }
        configureRepeat(loaded, 12, 12, maxAniso, true);
        loadedDisposables.push(loaded);
        const pbr = derivePhotoscannedPbrMaps(loaded.image, {
          size: 256,
          normalStrength: 2.8,
          roughMin: 0.78,
          roughMax: 0.98,
          invertCavityRoughness: true,
          repeatX: 12,
          repeatY: 12,
          maxAniso,
        });
        if (pbr) loadedDisposables.push(pbr.normal, pbr.roughness, pbr.height);
        for (const m of mats) {
          m.map = loaded;
          if (pbr) {
            m.normalMap = pbr.normal;
            m.normalScale = new THREE.Vector2(1.15, 1.15);
            m.roughnessMap = pbr.roughness;
          }
          m.needsUpdate = true;
        }
      });
    }
    if (targets.terrainMat) {
      const m = targets.terrainMat;
      loader.load(TERRAIN_GRASS_URL, (loaded) => {
        if (disposed) { loaded.dispose(); return; }
        configureRepeat(loaded, 20, 20, maxAniso, true);
        loadedDisposables.push(loaded);
        m.map = loaded;
        const pbr = derivePhotoscannedPbrMaps(loaded.image, {
          size: 256,
          normalStrength: 1.65,
          roughMin: 0.84,
          roughMax: 0.98,
          invertCavityRoughness: true,
          repeatX: 20,
          repeatY: 20,
          maxAniso,
        });
        if (pbr) {
          loadedDisposables.push(pbr.normal, pbr.roughness, pbr.height);
          m.normalMap = pbr.normal;
          m.normalScale = new THREE.Vector2(0.55, 0.55);
          m.roughnessMap = pbr.roughness;
        }
        m.needsUpdate = true;
      });
    }
    if (targets.curbMat) {
      const m = targets.curbMat;
      loader.load(CURB_RUMBLE_URL, (loaded) => {
        if (disposed) { loaded.dispose(); return; }
        configureRepeat(loaded, 1, 1, maxAniso, true);
        loadedDisposables.push(loaded);
        m.map = loaded;
        const pbr = derivePhotoscannedPbrMaps(loaded.image, {
          size: 256,
          normalStrength: 2.0,
          roughMin: 0.52,
          roughMax: 0.86,
          invertCavityRoughness: true,
          repeatX: 1,
          repeatY: 1,
          maxAniso,
        });
        if (pbr) {
          loadedDisposables.push(pbr.normal, pbr.roughness, pbr.height);
          m.normalMap = pbr.normal;
          m.normalScale = new THREE.Vector2(0.75, 0.75);
          m.roughnessMap = pbr.roughness;
        }
        m.needsUpdate = true;
      });
    }
    const concreteTargets = [
      ...(targets.apronMat ? [targets.apronMat] : []),
      ...(targets.concreteMats ?? []),
    ];
    if (concreteTargets.length > 0) {
      loader.load(CONCRETE_ALBEDO_URL, (loaded) => {
        if (disposed) { loaded.dispose(); return; }
        configureRepeat(loaded, 3, 2, maxAniso, true);
        loadedDisposables.push(loaded);
        const pbr = derivePhotoscannedPbrMaps(loaded.image, {
          size: 256,
          normalStrength: 1.75,
          roughMin: 0.72,
          roughMax: 0.96,
          invertCavityRoughness: true,
          repeatX: 3,
          repeatY: 2,
          maxAniso,
        });
        if (pbr) loadedDisposables.push(pbr.normal, pbr.roughness, pbr.height);
        for (const m of concreteTargets) {
          m.map = loaded;
          if (pbr) {
            m.normalMap = pbr.normal;
            m.normalScale = new THREE.Vector2(0.65, 0.65);
            m.roughnessMap = pbr.roughness;
          }
          m.needsUpdate = true;
        }
      });
    }
  }

  return {
    asphaltAlbedo: asphaltFallback,
    asphaltNormal: relief.normal,
    asphaltRoughness: relief.roughness,
    asphaltHeight: relief.height,
    rockAlbedo: rockFallback,
    rockNormal,
    terrainGrassAlbedo: terrainGrassFallback,
    concreteAlbedo: concreteFallback,
    barrierAlbedo: barrierFallback,
    leafCluster,
    contactShadow,
    curbTexture,
    startFinishTexture,
    carbonTexture,
    distanceBoardTextures,
    headlightConeTexture,
    bindAsyncMaterialMaps,
    dispose: () => {
      disposed = true;
      for (const t of loadedDisposables) t.dispose();
      asphaltFallback.dispose();
      rockFallback.dispose();
      terrainGrassFallback.dispose();
      concreteFallback.dispose();
      barrierFallback.dispose();
      relief.normal.dispose();
      relief.roughness.dispose();
      relief.height.dispose();
      rockNormal.dispose();
      leafCluster.dispose();
      contactShadow.dispose();
      curbTexture.dispose();
      startFinishTexture.dispose();
      carbonTexture.dispose();
      headlightConeTexture.dispose();
      Object.values(distanceBoardTextures).forEach((t) => t.dispose());
    },
  };
}
