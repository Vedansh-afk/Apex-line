import * as THREE from 'three';

export interface SharedCarMaps {
  carbonAlbedo: THREE.CanvasTexture;
  carbonNormal: THREE.CanvasTexture;
  carbonRoughness: THREE.CanvasTexture;
  grilleMesh: THREE.CanvasTexture;
  grilleAlpha: THREE.CanvasTexture;
  rotorAlbedo: THREE.CanvasTexture;
  rotorNormal: THREE.CanvasTexture;
  tireSidewall: THREE.CanvasTexture;
  tireTreadNormal: THREE.CanvasTexture;
  dashDisplay: THREE.CanvasTexture;
  radiatorCore: THREE.CanvasTexture;
}

let cachedMaps: SharedCarMaps | null = null;

function createCarbonMaps(): {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 128;
  const aCanvas = document.createElement('canvas');
  const nCanvas = document.createElement('canvas');
  const rCanvas = document.createElement('canvas');
  aCanvas.width = nCanvas.width = rCanvas.width = size;
  aCanvas.height = nCanvas.height = rCanvas.height = size;

  const aCtx = aCanvas.getContext('2d')!;
  const nCtx = nCanvas.getContext('2d')!;
  const rCtx = rCanvas.getContext('2d')!;

  const aImg = aCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const cell = 16; // 2x2 twill diagonal carbon weave
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      const lx = (x % cell) / cell;
      const ly = (y % cell) / cell;

      // 2x2 twill pattern: shift every row diagonally
      const phase = (gx + gy) % 4;
      const isWarp = phase < 2; // vertical vs horizontal fiber bundle

      const archX = Math.sin(lx * Math.PI);
      const archY = Math.sin(ly * Math.PI);
      const strand = isWarp ? archX * (0.78 + 0.22 * archY) : archY * (0.78 + 0.22 * archX);

      // Subtle micro-filament striping inside each tow
      const micro = isWarp
        ? 0.9 + 0.1 * Math.sin(lx * Math.PI * 10)
        : 0.9 + 0.1 * Math.sin(ly * Math.PI * 10);

      const tone = isWarp ? 26 + strand * 32 : 16 + strand * 22;
      const v = Math.max(8, Math.min(255, Math.round(tone * micro)));

      const idx = (y * size + x) * 4;
      aImg.data[idx] = v;
      aImg.data[idx + 1] = Math.round(v * 1.03);
      aImg.data[idx + 2] = Math.round(v * 1.1);
      aImg.data[idx + 3] = 255;

      // Normal perturbation along weave arch
      const nx = isWarp ? Math.cos(lx * Math.PI) * 0.45 : 0;
      const ny = isWarp ? 0 : Math.cos(ly * Math.PI) * 0.45;
      nImg.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = 240;
      nImg.data[idx + 3] = 255;

      // Clear-coated carbon roughness variation
      const rv = Math.round((isWarp ? 0.24 : 0.36) * 255 + (1 - strand) * 40);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const albedo = new THREE.CanvasTexture(aCanvas);
  const normal = new THREE.CanvasTexture(nCanvas);
  const roughness = new THREE.CanvasTexture(rCanvas);

  albedo.colorSpace = THREE.SRGBColorSpace;
  for (const t of [albedo, normal, roughness]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 6);
    t.anisotropy = 4;
    t.needsUpdate = true;
  }

  return { albedo, normal, roughness };
}

function createGrilleMaps(): { albedo: THREE.CanvasTexture; alpha: THREE.CanvasTexture } {
  const size = 128;
  const aCanvas = document.createElement('canvas');
  const alCanvas = document.createElement('canvas');
  aCanvas.width = alCanvas.width = size;
  aCanvas.height = alCanvas.height = size;
  const aCtx = aCanvas.getContext('2d')!;
  const alCtx = alCanvas.getContext('2d')!;

  aCtx.fillStyle = '#07080a';
  aCtx.fillRect(0, 0, size, size);
  alCtx.fillStyle = '#000000';
  alCtx.fillRect(0, 0, size, size);

  const r = 10;
  const dx = r * 1.732;
  const dy = r * 1.5;

  aCtx.strokeStyle = '#373c47';
  aCtx.lineWidth = 2.6;
  alCtx.strokeStyle = '#ffffff';
  alCtx.lineWidth = 3.2;

  for (let row = -1; row < size / dy + 2; row++) {
    for (let col = -1; col < size / dx + 2; col++) {
      const cx = col * dx + (row % 2 === 0 ? 0 : dx * 0.5);
      const cy = row * dy;
      for (const ctx of [aCtx, alCtx]) {
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + Math.PI / 6;
          const px = cx + Math.cos(ang) * r;
          const py = cy + Math.sin(ang) * r;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
  }

  const albedo = new THREE.CanvasTexture(aCanvas);
  const alpha = new THREE.CanvasTexture(alCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  for (const t of [albedo, alpha]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 2);
    t.needsUpdate = true;
  }
  return { albedo, alpha };
}

function createRotorMaps(): { albedo: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  const size = 256;
  const cx = size * 0.5;
  const cy = size * 0.5;

  const aCanvas = document.createElement('canvas');
  const nCanvas = document.createElement('canvas');
  aCanvas.width = nCanvas.width = size;
  aCanvas.height = nCanvas.height = size;
  const aCtx = aCanvas.getContext('2d')!;
  const nCtx = nCanvas.getContext('2d')!;

  // Carbon-ceramic brushed dark gray disc
  aCtx.fillStyle = '#363b42';
  aCtx.fillRect(0, 0, size, size);
  nCtx.fillStyle = '#8080ff';
  nCtx.fillRect(0, 0, size, size);

  // Brushed concentric scoring lines
  for (let r = 56; r < 122; r += 2) {
    const shade = 68 + Math.round(Math.sin(r * 0.7) * 18 + (r % 6 === 0 ? 12 : 0));
    aCtx.strokeStyle = `rgb(${shade},${shade + 2},${shade + 5})`;
    aCtx.lineWidth = 1.4;
    aCtx.beginPath();
    aCtx.arc(cx, cy, r, 0, Math.PI * 2);
    aCtx.stroke();

    const nVal = 120 + Math.round(Math.sin(r * 1.1) * 16);
    nCtx.strokeStyle = `rgb(${nVal},${nVal},248)`;
    nCtx.lineWidth = 1.2;
    nCtx.beginPath();
    nCtx.arc(cx, cy, r, 0, Math.PI * 2);
    nCtx.stroke();
  }

  // Dark anodized aluminum center hat
  aCtx.fillStyle = '#1b1e24';
  aCtx.beginPath();
  aCtx.arc(cx, cy, 56, 0, Math.PI * 2);
  aCtx.fill();

  // 10 floating titanium bobbins around hat perimeter
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2;
    const bx = cx + Math.cos(ang) * 56;
    const by = cy + Math.sin(ang) * 56;
    aCtx.fillStyle = '#cbd5e1';
    aCtx.beginPath();
    aCtx.arc(bx, by, 4.2, 0, Math.PI * 2);
    aCtx.fill();
    aCtx.fillStyle = '#0f172a';
    aCtx.beginPath();
    aCtx.arc(bx, by, 1.8, 0, Math.PI * 2);
    aCtx.fill();
  }

  // Cross-drilled cooling holes + radial slots in 12 groups
  for (let g = 0; g < 12; g++) {
    const baseAng = (g / 12) * Math.PI * 2;
    for (let h = 0; h < 3; h++) {
      const hr = 70 + h * 17;
      const ha = baseAng + h * 0.09;
      const hx = cx + Math.cos(ha) * hr;
      const hy = cy + Math.sin(ha) * hr;
      aCtx.fillStyle = '#0d0f12';
      aCtx.beginPath();
      aCtx.arc(hx, hy, 2.7, 0, Math.PI * 2);
      aCtx.fill();

      nCtx.fillStyle = '#5555a0';
      nCtx.beginPath();
      nCtx.arc(hx, hy, 3.0, 0, Math.PI * 2);
      nCtx.fill();
    }

    // Swept cooling slot
    const sa = baseAng + 0.25;
    aCtx.strokeStyle = '#14171c';
    aCtx.lineWidth = 2.0;
    aCtx.beginPath();
    aCtx.moveTo(cx + Math.cos(sa) * 66, cy + Math.sin(sa) * 66);
    aCtx.lineTo(cx + Math.cos(sa + 0.14) * 114, cy + Math.sin(sa + 0.14) * 114);
    aCtx.stroke();
  }

  const albedo = new THREE.CanvasTexture(aCanvas);
  const normal = new THREE.CanvasTexture(nCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = 4;
  return { albedo, normal };
}

function createTireSidewallTexture(): THREE.CanvasTexture {
  const size = 256;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#15171b';
  ctx.fillRect(0, 0, size, size);

  // Subtle ribbed rubber shoulder ring
  ctx.strokeStyle = '#1f2228';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 108, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle dark-red Pirelli-inspired motorsport stripe ring (two broken arcs)
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(cx, cy, 102, 0.25, 1.35);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 102, Math.PI + 0.25, Math.PI + 1.35);
  ctx.stroke();

  // Curved subtle tire lettering
  const drawArcText = (text: string, startAngle: number, color: string) => {
    ctx.fillStyle = color;
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const step = 0.088;
    for (let i = 0; i < text.length; i++) {
      const a = startAngle + (i - text.length * 0.5) * step;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * 104, cy + Math.sin(a) * 104);
      ctx.rotate(a + Math.PI * 0.5);
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }
  };
  drawArcText('APEX CORSA', -Math.PI * 0.5, '#d1d5db');
  drawArcText('R-ZERO GT', Math.PI * 0.5, '#e5e7eb');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createTireTreadNormal(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#8080ff';
  ctx.fillRect(0, 0, size, size);

  // Circumferential rain grooves
  ctx.fillStyle = '#6060b0';
  for (const gx of [32, 60, 68, 96]) {
    ctx.fillRect(gx, 0, 5, size);
  }
  // Angled shoulder sipes
  ctx.strokeStyle = '#5a5aa8';
  ctx.lineWidth = 3;
  for (let y = -16; y < size + 16; y += 16) {
    ctx.beginPath();
    ctx.moveTo(4, y);
    ctx.lineTo(28, y + 10);
    ctx.moveTo(124, y);
    ctx.lineTo(100, y + 10);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 5);
  return tex;
}

function createDashDisplayTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, 256, 96);

  // RPM shift bar across top
  const colors = ['#22c55e', '#22c55e', '#22c55e', '#eab308', '#eab308', '#f97316', '#ef4444', '#ef4444'];
  colors.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(14 + i * 29, 10, 22, 10);
  });

  // Telemetry readout blocks
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 42px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('4', 128, 66);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('248', 62, 58);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px monospace';
  ctx.fillText('KM/H', 62, 74);
  ctx.fillStyle = '#f59e0b';
  ctx.font = 'bold 14px monospace';
  ctx.fillText('0:54.2', 196, 56);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px monospace';
  ctx.fillText('DELTA -0.4', 196, 74);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRadiatorCoreTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#47505c';
  for (let y = 0; y < size; y += 4) {
    ctx.fillRect(0, y, size, 1.5);
  }
  ctx.fillStyle = '#0d1014';
  for (let x = 0; x < size; x += 12) {
    ctx.fillRect(x, 0, 2, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  return tex;
}

export function getSharedCarMaps(): SharedCarMaps {
  if (cachedMaps) return cachedMaps;
  const carbon = createCarbonMaps();
  const grille = createGrilleMaps();
  const rotor = createRotorMaps();
  cachedMaps = {
    carbonAlbedo: carbon.albedo,
    carbonNormal: carbon.normal,
    carbonRoughness: carbon.roughness,
    grilleMesh: grille.albedo,
    grilleAlpha: grille.alpha,
    rotorAlbedo: rotor.albedo,
    rotorNormal: rotor.normal,
    tireSidewall: createTireSidewallTexture(),
    tireTreadNormal: createTireTreadNormal(),
    dashDisplay: createDashDisplayTexture(),
    radiatorCore: createRadiatorCoreTexture(),
  };
  return cachedMaps;
}
