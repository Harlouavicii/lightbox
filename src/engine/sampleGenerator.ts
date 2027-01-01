import type { ExifData, PhotoItem, SampleFaceHint } from '../types/lightbox';
import { buildPhotoItemsFromCandidates, type RawFileCandidate } from './fileImport';

type SampleScene =
  | 'street'
  | 'portrait'
  | 'cafe'
  | 'alpine'
  | 'night'
  | 'architecture'
  | 'defect_blur'
  | 'defect_over'
  | 'defect_under';

interface SampleSpec {
  id: string;
  name: string;
  baseName: string;
  scene: SampleScene;
  sceneLabel: string;
  variant: number;
  offsetSec: number;
  exif: ExifData;
  rawExt?: string;
  pureRaw?: boolean;
  hasXmp?: boolean;
  microSoftness: number;
  evShift: number;
  eyeState?: 'open' | 'closed';
  expectedFaceStatus?: 'sharp_open' | 'soft' | 'closed_eyes';
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function addFinePhotographicTexture(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  strength: number
): void {
  const rand = seededRandom(seed);
  ctx.save();
  for (let i = 0; i < 650; i++) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const lum = rand() > 0.5 ? 255 : 0;
    ctx.fillStyle = `rgba(${lum},${lum},${lum},${(strength * (0.04 + rand() * 0.08)).toFixed(3)})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number, opacity = 0.45): void {
  const grad = ctx.createRadialGradient(
    w * 0.5,
    h * 0.48,
    w * 0.22,
    w * 0.5,
    h * 0.5,
    w * 0.72
  );
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, `rgba(4,4,8,${opacity})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

function drawStreetSunset(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number): void {
  const shift = (variant - 1.5) * 14;
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.68);
  sky.addColorStop(0, '#1e1b2e');
  sky.addColorStop(0.45, '#593342');
  sky.addColorStop(0.78, '#c86a3a');
  sky.addColorStop(1, '#f4b562');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const sun = ctx.createRadialGradient(w * 0.5 + shift * 0.2, h * 0.55, 8, w * 0.5, h * 0.55, 220);
  sun.addColorStop(0, 'rgba(255, 238, 195, 0.95)');
  sun.addColorStop(0.35, 'rgba(245, 165, 82, 0.45)');
  sun.addColorStop(1, 'rgba(245, 165, 82, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);

  const road = ctx.createLinearGradient(0, h * 0.56, 0, h);
  road.addColorStop(0, '#2a2224');
  road.addColorStop(1, '#111116');
  ctx.fillStyle = road;
  ctx.fillRect(0, h * 0.56, w, h * 0.44);

  const refl = ctx.createLinearGradient(w * 0.36, h * 0.58, w * 0.64, h);
  refl.addColorStop(0, 'rgba(246, 178, 92, 0.34)');
  refl.addColorStop(0.6, 'rgba(210, 108, 58, 0.14)');
  refl.addColorStop(1, 'rgba(18, 18, 24, 0)');
  ctx.fillStyle = refl;
  ctx.beginPath();
  ctx.moveTo(w * 0.44, h * 0.58);
  ctx.lineTo(w * 0.56, h * 0.58);
  ctx.lineTo(w * 0.72, h);
  ctx.lineTo(w * 0.28, h);
  ctx.closePath();
  ctx.fill();

  const buildings = [
    { x: 0, bw: 155, top: 40 },
    { x: 145, bw: 115, top: 115 },
    { x: 250, bw: 95, top: 185 },
    { x: w - 165, bw: 165, top: 30 },
    { x: w - 275, bw: 120, top: 100 },
    { x: w - 360, bw: 95, top: 175 },
  ];

  buildings.forEach((b, bi) => {
    ctx.fillStyle = bi % 2 === 0 ? '#14131a' : '#1b1822';
    ctx.fillRect(b.x, b.top, b.bw, h * 0.6 - b.top);
    const rand = seededRandom(100 + bi * 31);
    for (let wy = b.top + 14; wy < h * 0.56; wy += 16) {
      for (let wx = b.x + 10; wx < b.x + b.bw - 12; wx += 14) {
        const lit = rand() > 0.62;
        ctx.fillStyle = lit ? 'rgba(255, 214, 148, 0.72)' : 'rgba(255, 255, 255, 0.05)';
        ctx.fillRect(wx, wy, 7, 9);
      }
    }
  });

  ctx.fillStyle = 'rgba(235, 224, 205, 0.55)';
  for (let i = 0; i < 9; i++) {
    const x = 160 + i * 74;
    ctx.beginPath();
    ctx.moveTo(x, h * 0.76);
    ctx.lineTo(x + 40, h * 0.76);
    ctx.lineTo(x + 48, h * 0.85);
    ctx.lineTo(x - 8, h * 0.85);
    ctx.closePath();
    ctx.fill();
  }

  [280, 680].forEach((px) => {
    ctx.strokeStyle = '#18181f';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(px, h * 0.66);
    ctx.lineTo(px, h * 0.25);
    ctx.stroke();

    const lamp = ctx.createRadialGradient(px, h * 0.25, 2, px, h * 0.25, 34);
    lamp.addColorStop(0, 'rgba(255, 240, 200, 0.95)');
    lamp.addColorStop(0.35, 'rgba(245, 175, 90, 0.32)');
    lamp.addColorStop(1, 'rgba(245, 175, 90, 0)');
    ctx.fillStyle = lamp;
    ctx.beginPath();
    ctx.arc(px, h * 0.25, 34, 0, Math.PI * 2);
    ctx.fill();
  });

  const pedX = w * 0.45 + variant * 34;
  const pedY = h * 0.73;
  ctx.fillStyle = '#0d0d12';
  ctx.beginPath();
  ctx.arc(pedX, pedY - 72, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(pedX - 16, pedY - 58);
  ctx.lineTo(pedX + 16, pedY - 58);
  ctx.lineTo(pedX + 20, pedY - 12);
  ctx.lineTo(pedX - 18, pedY - 12);
  ctx.closePath();
  ctx.fill();
  const stride = variant % 2 === 0 ? 12 : -8;
  ctx.strokeStyle = '#0d0d12';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pedX - 4, pedY - 14);
  ctx.lineTo(pedX - 10 - stride, pedY + 32);
  ctx.moveTo(pedX + 4, pedY - 14);
  ctx.lineTo(pedX + 10 + stride, pedY + 32);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 206, 134, 0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(pedX, pedY - 72, 11, -0.6, 0.9);
  ctx.stroke();

  addFinePhotographicTexture(ctx, w, h, 1000 + variant * 17, 1.15);
  drawVignette(ctx, w, h, 0.42);
}

function drawWindowPortrait(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variant: number,
  eyeState: 'open' | 'closed',
  expectedStatus: 'sharp_open' | 'soft' | 'closed_eyes'
): SampleFaceHint[] {
  // Subtle camera/subject drift across burst frames
  const shiftX = (variant - 1.5) * 14;
  const shiftY = (variant % 2 === 0 ? -4 : 5);

  // Editorial dark studio interior with warm side window light
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#2c241f');
  bg.addColorStop(0.45, '#19171b');
  bg.addColorStop(1, '#0c0c10');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Soft sunlit window glow from upper-left
  const winLight = ctx.createRadialGradient(w * 0.16, h * 0.22, 24, w * 0.22, h * 0.3, w * 0.65);
  winLight.addColorStop(0, 'rgba(255, 224, 178, 0.34)');
  winLight.addColorStop(0.42, 'rgba(232, 178, 128, 0.12)');
  winLight.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = winLight;
  ctx.fillRect(0, 0, w, h);

  // Blurred architectural window mullion stripes in background
  ctx.fillStyle = 'rgba(255, 226, 186, 0.08)';
  ctx.fillRect(46, 36, 140, 210);
  ctx.fillRect(46, 266, 140, 190);
  ctx.fillStyle = 'rgba(255, 222, 178, 0.05)';
  ctx.beginPath();
  ctx.arc(w * 0.8, h * 0.24, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(w * 0.86, h * 0.38, 28, 0, Math.PI * 2);
  ctx.fill();

  const cx = w * 0.52 + shiftX;
  const cy = h * 0.42 + shiftY;

  // Back hair silhouette
  ctx.fillStyle = '#141114';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 16, 132, 164, 0, 0, Math.PI * 2);
  ctx.fill();

  // Dark wool coat / shoulders
  const coat = ctx.createLinearGradient(cx - 220, cy + 180, cx + 220, h);
  coat.addColorStop(0, '#2a2628');
  coat.addColorStop(0.55, '#19171b');
  coat.addColorStop(1, '#0e0d10');
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(cx - 235, h + 10);
  ctx.quadraticCurveTo(cx - 190, cy + 190, cx - 58, cy + 168);
  ctx.lineTo(cx + 58, cy + 168);
  ctx.quadraticCurveTo(cx + 190, cy + 190, cx + 235, h + 10);
  ctx.closePath();
  ctx.fill();

  // Subtle cream collar accent
  ctx.fillStyle = '#d7c6b4';
  ctx.beginPath();
  ctx.moveTo(cx - 52, cy + 170);
  ctx.lineTo(cx, cy + 232);
  ctx.lineTo(cx + 52, cy + 170);
  ctx.lineTo(cx + 32, cy + 164);
  ctx.lineTo(cx, cy + 205);
  ctx.lineTo(cx - 32, cy + 164);
  ctx.closePath();
  ctx.fill();

  // Neck with soft directional studio shading
  const neckGrad = ctx.createLinearGradient(cx - 42, cy + 100, cx + 42, cy + 178);
  neckGrad.addColorStop(0, '#d89d7c');
  neckGrad.addColorStop(0.55, '#bd8063');
  neckGrad.addColorStop(1, '#8c5742');
  ctx.fillStyle = neckGrad;
  ctx.beginPath();
  ctx.moveTo(cx - 36, cy + 92);
  ctx.lineTo(cx + 36, cy + 92);
  ctx.lineTo(cx + 46, cy + 178);
  ctx.lineTo(cx - 46, cy + 178);
  ctx.closePath();
  ctx.fill();

  // Chin cast shadow on neck
  ctx.fillStyle = 'rgba(56, 26, 18, 0.34)';
  ctx.beginPath();
  ctx.ellipse(cx + 4, cy + 118, 42, 20, 0, 0, Math.PI * 2);
  ctx.fill();

  // Sculpted face oval with warm window key-light (left) to soft shadow (right)
  const faceGrad = ctx.createRadialGradient(cx - 34, cy - 18, 18, cx + 10, cy + 6, 134);
  faceGrad.addColorStop(0, '#f1c2a2');
  faceGrad.addColorStop(0.5, '#df9f7c');
  faceGrad.addColorStop(0.84, '#b87659');
  faceGrad.addColorStop(1, '#8a523d');
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 94, 118, 0, 0, Math.PI * 2);
  ctx.fill();

  // Soft cheek blush & forehead specular key light
  const cheek = ctx.createRadialGradient(cx - 46, cy + 18, 4, cx - 46, cy + 18, 38);
  cheek.addColorStop(0, 'rgba(218, 112, 98, 0.22)');
  cheek.addColorStop(1, 'rgba(218, 112, 98, 0)');
  ctx.fillStyle = cheek;
  ctx.fillRect(cx - 95, cy - 25, 190, 95);

  // Subtle nose bridge highlight & shadow
  ctx.strokeStyle = 'rgba(255, 232, 212, 0.38)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 2, cy - 22);
  ctx.lineTo(cx - 4, cy + 18);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(116, 62, 46, 0.45)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(cx + 5, cy - 14);
  ctx.quadraticCurveTo(cx + 12, cy + 16, cx + 4, cy + 25);
  ctx.quadraticCurveTo(cx - 2, cy + 30, cx - 12, cy + 24);
  ctx.stroke();

  // Lips
  ctx.fillStyle = '#b45c58';
  ctx.beginPath();
  ctx.moveTo(cx - 26, cy + 54);
  ctx.quadraticCurveTo(cx - 8, cy + 45, cx, cy + 50);
  ctx.quadraticCurveTo(cx + 8, cy + 45, cx + 26, cy + 54);
  ctx.quadraticCurveTo(cx, cy + 68, cx - 26, cy + 54);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(84, 34, 34, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx - 24, cy + 54);
  ctx.quadraticCurveTo(cx, cy + 57, cx + 24, cy + 54);
  ctx.stroke();

  // Eyebrows
  const leftEyeX = cx - 35;
  const rightEyeX = cx + 35;
  const eyeY = cy - 18;

  ctx.strokeStyle = '#251a17';
  ctx.lineWidth = 4.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(leftEyeX - 24, eyeY - 22);
  ctx.quadraticCurveTo(leftEyeX - 2, eyeY - 31, leftEyeX + 20, eyeY - 21);
  ctx.moveTo(rightEyeX - 20, eyeY - 21);
  ctx.quadraticCurveTo(rightEyeX + 2, eyeY - 31, rightEyeX + 24, eyeY - 22);
  ctx.stroke();

  // Eyes: Open (crisp white sclera + chestnut iris + black pupil + twin catchlights) vs Closed (dark curved lid arcs)
  const drawEye = (ex: number, ey: number) => {
    if (eyeState === 'closed') {
      // Soft eyelid shadow
      ctx.fillStyle = 'rgba(130, 74, 56, 0.28)';
      ctx.beginPath();
      ctx.ellipse(ex, ey - 1, 21, 9, 0, 0, Math.PI * 2);
      ctx.fill();

      // Clear downward-curved closed lash arc (zero bright sclera!)
      ctx.strokeStyle = '#181110';
      ctx.lineWidth = 3.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 20, ey - 2);
      ctx.quadraticCurveTo(ex, ey + 9, ex + 20, ey - 2);
      ctx.stroke();

      // Subtle upper eyelid crease
      ctx.strokeStyle = 'rgba(98, 52, 40, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(ex - 16, ey - 8);
      ctx.quadraticCurveTo(ex, ey - 13, ex + 16, ey - 8);
      ctx.stroke();
    } else {
      // Almond sclera (bright white for crisp focus & real pixel sclera detector)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex - 21, ey + 1);
      ctx.quadraticCurveTo(ex, ey - 14, ex + 21, ey + 1);
      ctx.quadraticCurveTo(ex, ey + 12, ex - 21, ey + 1);
      ctx.closePath();
      ctx.fillStyle = '#f8f5f0';
      ctx.fill();
      ctx.clip();

      // Chestnut iris
      const irisGrad = ctx.createRadialGradient(ex - 2, ey - 2, 2, ex, ey, 11);
      irisGrad.addColorStop(0, '#6a4028');
      irisGrad.addColorStop(0.75, '#3b2116');
      irisGrad.addColorStop(1, '#1a100c');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.arc(ex, ey, 10.5, 0, Math.PI * 2);
      ctx.fill();

      // Pupil
      ctx.fillStyle = '#090708';
      ctx.beginPath();
      ctx.arc(ex, ey, 5.2, 0, Math.PI * 2);
      ctx.fill();

      // Razor-sharp window catchlight dot (primary + secondary)
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 3.6, ey - 3.2, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + 3.2, ey + 2.4, 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Upper lash line (crisp dark high-frequency edge for Focus Peaking!)
      ctx.strokeStyle = '#120d0c';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - 22, ey + 1);
      ctx.quadraticCurveTo(ex, ey - 14, ex + 22, ey + 1);
      ctx.stroke();

      // Delicate lower lid line & crease
      ctx.strokeStyle = 'rgba(72, 42, 34, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(ex - 17, ey + 4);
      ctx.quadraticCurveTo(ex, ey + 11, ex + 17, ey + 4);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(98, 52, 40, 0.45)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(ex - 18, ey - 12);
      ctx.quadraticCurveTo(ex, ey - 19, ex + 18, ey - 11);
      ctx.stroke();
    }
  };

  drawEye(leftEyeX, eyeY);
  drawEye(rightEyeX, eyeY);

  // Foreground hair strands framing temples & forehead
  ctx.fillStyle = '#171215';
  ctx.beginPath();
  ctx.moveTo(cx - 102, cy - 30);
  ctx.quadraticCurveTo(cx - 88, cy - 134, cx + 6, cy - 126);
  ctx.quadraticCurveTo(cx + 106, cy - 122, cx + 106, cy - 18);
  ctx.quadraticCurveTo(cx + 88, cy - 92, cx + 16, cy - 96);
  ctx.quadraticCurveTo(cx - 66, cy - 94, cx - 88, cy - 20);
  ctx.closePath();
  ctx.fill();

  // Warm rim-light hair highlights (great Focus Peaking detail)
  ctx.strokeStyle = 'rgba(244, 198, 152, 0.32)';
  ctx.lineWidth = 1.8;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(cx - 98 - i * 4, cy - 42 + i * 18);
    ctx.quadraticCurveTo(cx - 118, cy + 25 + i * 14, cx - 96 + i * 3, cy + 122);
    ctx.stroke();
  }

  addFinePhotographicTexture(ctx, w, h, 2400 + variant * 23, 0.9);
  drawVignette(ctx, w, h, 0.42);

  return [
    {
      label: '人像面部 #1',
      x: Math.max(0, (cx - 104) / w),
      y: Math.max(0, (cy - 122) / h),
      w: Math.min(1, 208 / w),
      h: Math.min(1, 244 / h),
      leftEye: { x: leftEyeX / w, y: eyeY / h },
      rightEye: { x: rightEyeX / w, y: eyeY / h },
      expectedStatus,
    },
  ];
}

function drawCafeStillLife(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number): void {
  const wall = ctx.createLinearGradient(0, 0, w, h * 0.52);
  wall.addColorStop(0, '#181412');
  wall.addColorStop(0.55, '#2a201a');
  wall.addColorStop(1, '#14110f');
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.fillStyle = 'rgba(255, 200, 128, 0.08)';
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    const ox = 120 + i * 165 + variant * 10;
    ctx.moveTo(ox, 0);
    ctx.lineTo(ox + 90, 0);
    ctx.lineTo(ox - 120, h);
    ctx.lineTo(ox - 210, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tableY = h * 0.48;
  const table = ctx.createLinearGradient(0, tableY, 0, h);
  table.addColorStop(0, '#3b2619');
  table.addColorStop(0.5, '#2b1b12');
  table.addColorStop(1, '#19100b');
  ctx.fillStyle = table;
  ctx.fillRect(0, tableY, w, h - tableY);

  const rand = seededRandom(3100);
  for (let i = 0; i < 85; i++) {
    const gy = tableY + rand() * (h - tableY);
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(255, 206, 154, 0.06)' : 'rgba(10, 5, 2, 0.28)';
    ctx.lineWidth = 1 + rand() * 1.5;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy + (rand() - 0.5) * 6);
    ctx.stroke();
  }

  ctx.save();
  ctx.translate(220, 420);
  ctx.rotate(-0.14);
  ctx.fillStyle = '#d8cbb8';
  ctx.fillRect(-130, -85, 260, 170);
  ctx.strokeStyle = '#8b7b66';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -85);
  ctx.lineTo(0, 85);
  ctx.stroke();
  for (let l = -62; l <= 64; l += 14) {
    ctx.strokeStyle = 'rgba(72, 60, 48, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(16, l);
    ctx.lineTo(110, l);
    ctx.stroke();
  }
  ctx.restore();

  const cx = 560 + (variant - 1) * 8;
  const cy = 415;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
  ctx.beginPath();
  ctx.ellipse(cx + 18, cy + 72, 138, 36, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#d9d4cc';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 56, 128, 34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#9c9489';
  ctx.lineWidth = 2;
  ctx.stroke();

  const cupGrad = ctx.createLinearGradient(cx - 86, cy, cx + 86, cy);
  cupGrad.addColorStop(0, '#c8c2b8');
  cupGrad.addColorStop(0.35, '#ebe6dd');
  cupGrad.addColorStop(0.85, '#9f988e');
  cupGrad.addColorStop(1, '#7a736a');
  ctx.fillStyle = cupGrad;
  ctx.beginPath();
  ctx.moveTo(cx - 86, cy - 35);
  ctx.quadraticCurveTo(cx - 82, cy + 58, cx, cy + 62);
  ctx.quadraticCurveTo(cx + 82, cy + 58, cx + 86, cy - 35);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#cfc8be';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx + 86, cy + 12, 28, -Math.PI * 0.45, Math.PI * 0.48);
  ctx.stroke();

  ctx.fillStyle = '#f2ede4';
  ctx.beginPath();
  ctx.ellipse(cx, cy - 35, 86, 28, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#6c3f21';
  ctx.beginPath();
  ctx.ellipse(cx, cy - 34, 77, 23, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ead9c2';
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.ellipse(cx - 18 + i * 12, cy - 34, 14 - i * 2, 7 - i, 0.25, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(255, 240, 220, 0.24)';
  ctx.lineWidth = 3;
  for (let s = 0; s < 3; s++) {
    const sx = cx - 24 + s * 24;
    const sway = (variant - 1) * 12;
    ctx.beginPath();
    ctx.moveTo(sx, cy - 68);
    ctx.bezierCurveTo(
      sx - 18 + sway,
      cy - 125,
      sx + 24 - sway,
      cy - 175,
      sx - 8 + sway,
      cy - 230
    );
    ctx.stroke();
  }

  addFinePhotographicTexture(ctx, w, h, 3300 + variant * 13, 1.0);
  drawVignette(ctx, w, h, 0.48);
}

function drawAlpineDawn(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number): void {
  const lakeY = h * 0.64;
  const sky = ctx.createLinearGradient(0, 0, 0, lakeY);
  sky.addColorStop(0, '#0f1c38');
  sky.addColorStop(0.45, '#2b3e6b');
  sky.addColorStop(0.8, '#8d5b72');
  sky.addColorStop(1, '#e8a88a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, lakeY);

  const peaks = [
    [0, lakeY],
    [110, 245],
    [220, 310],
    [365, 138],
    [470, 250],
    [595, 112],
    [720, 240],
    [835, 178],
    [w, 290],
    [w, lakeY],
  ];

  ctx.fillStyle = '#25324d';
  ctx.beginPath();
  peaks.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
  ctx.closePath();
  ctx.fill();

  const glowAlpha = 0.78 + variant * 0.05;
  const facets = [
    [
      [365, 138],
      [412, 232],
      [330, 270],
    ],
    [
      [595, 112],
      [675, 245],
      [555, 285],
    ],
    [
      [835, 178],
      [898, 280],
      [805, 310],
    ],
    [
      [110, 245],
      [165, 320],
      [90, 340],
    ],
  ];
  facets.forEach((poly) => {
    const fg = ctx.createLinearGradient(poly[0][0], poly[0][1], poly[2][0], poly[2][1]);
    fg.addColorStop(0, `rgba(255, 214, 188, ${glowAlpha.toFixed(2)})`);
    fg.addColorStop(0.6, `rgba(235, 152, 134, ${(glowAlpha * 0.85).toFixed(2)})`);
    fg.addColorStop(1, 'rgba(130, 108, 136, 0.35)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(poly[0][0], poly[0][1]);
    ctx.lineTo(poly[1][0], poly[1][1]);
    ctx.lineTo(poly[2][0], poly[2][1]);
    ctx.closePath();
    ctx.fill();
  });

  ctx.strokeStyle = 'rgba(255, 244, 236, 0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(365, 138);
  ctx.lineTo(412, 232);
  ctx.moveTo(595, 112);
  ctx.lineTo(675, 245);
  ctx.stroke();

  ctx.fillStyle = '#121a24';
  ctx.beginPath();
  ctx.moveTo(0, lakeY);
  for (let x = 0; x <= w; x += 14) {
    const treeH = 22 + ((x * 37) % 28);
    ctx.lineTo(x + 7, lakeY - treeH);
    ctx.lineTo(x + 14, lakeY - 8);
  }
  ctx.lineTo(w, lakeY);
  ctx.closePath();
  ctx.fill();

  const lake = ctx.createLinearGradient(0, lakeY, 0, h);
  lake.addColorStop(0, '#363b54');
  lake.addColorStop(0.5, '#1d273e');
  lake.addColorStop(1, '#0e1320');
  ctx.fillStyle = lake;
  ctx.fillRect(0, lakeY, w, h - lakeY);

  const refl = ctx.createRadialGradient(595, lakeY + 95, 10, 595, lakeY + 100, 175);
  refl.addColorStop(0, 'rgba(246, 178, 150, 0.42)');
  refl.addColorStop(1, 'rgba(246, 178, 150, 0)');
  ctx.fillStyle = refl;
  ctx.fillRect(0, lakeY, w, h - lakeY);

  const rand = seededRandom(4200 + variant * 11);
  for (let i = 0; i < 120; i++) {
    const ry = lakeY + 6 + rand() * (h - lakeY - 12);
    const rx = rand() * w;
    const rw = 20 + rand() * 80;
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(255, 224, 200, 0.16)' : 'rgba(10, 16, 28, 0.32)';
    ctx.fillRect(rx, ry, rw, 1.4);
  }

  addFinePhotographicTexture(ctx, w, h, 4400 + variant * 29, 1.1);
  drawVignette(ctx, w, h, 0.38);
}

function drawNightTrails(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.58);
  sky.addColorStop(0, '#070912');
  sky.addColorStop(0.65, '#11162a');
  sky.addColorStop(1, '#1d2238');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const rand = seededRandom(5100);
  for (let i = 0; i < 16; i++) {
    const bx = i * 64 - 10;
    const bw = 54 + (i % 3) * 18;
    const bh = 130 + ((i * 89) % 210);
    const by = h * 0.56 - bh;
    ctx.fillStyle = i % 2 === 0 ? '#0d101c' : '#131727';
    ctx.fillRect(bx, by, bw, bh + 40);

    for (let wy = by + 10; wy < h * 0.54; wy += 12) {
      for (let wx = bx + 6; wx < bx + bw - 8; wx += 10) {
        if (rand() > 0.52) {
          const cool = rand() > 0.45;
          ctx.fillStyle = cool
            ? 'rgba(147, 197, 253, 0.72)'
            : 'rgba(251, 191, 36, 0.78)';
          ctx.fillRect(wx, wy, 5, 6);
        }
      }
    }
  }

  ctx.fillStyle = '#0a0b10';
  ctx.fillRect(0, h * 0.55, w, h * 0.45);

  const curveShift = (variant - 1) * 18;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  const redLanes = [
    { x0: 470, x1: 680, x2: 910, width: 6, color: 'rgba(244, 63, 94, 0.85)' },
    { x0: 495, x1: 720, x2: 960, width: 4, color: 'rgba(251, 146, 60, 0.8)' },
    { x0: 520, x1: 760, x2: 990, width: 3, color: 'rgba(244, 63, 94, 0.65)' },
  ];
  redLanes.forEach((l) => {
    ctx.strokeStyle = l.color;
    ctx.lineWidth = l.width;
    ctx.beginPath();
    ctx.moveTo(l.x0, h * 0.56);
    ctx.quadraticCurveTo(l.x1 + curveShift, h * 0.72, l.x2, h);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 228, 200, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  });

  const whiteLanes = [
    { x0: 420, x1: 250, x2: 30, width: 5, color: 'rgba(224, 242, 254, 0.82)' },
    { x0: 395, x1: 210, x2: -20, width: 3.5, color: 'rgba(253, 224, 71, 0.7)' },
  ];
  whiteLanes.forEach((l) => {
    ctx.strokeStyle = l.color;
    ctx.lineWidth = l.width;
    ctx.beginPath();
    ctx.moveTo(l.x0, h * 0.56);
    ctx.quadraticCurveTo(l.x1 - curveShift, h * 0.72, l.x2, h);
    ctx.stroke();
  });
  ctx.restore();

  addFinePhotographicTexture(ctx, w, h, 5500 + variant * 19, 1.15);
  drawVignette(ctx, w, h, 0.36);
}

function drawMinimalArchitecture(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variant: number
): void {
  // Deep architectural cobalt sky wedge
  const sky = ctx.createLinearGradient(0, 0, w * 0.6, h * 0.45);
  sky.addColorStop(0, '#0f203d');
  sky.addColorStop(0.65, '#1d3c68');
  sky.addColorStop(1, '#315785');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const sunShift = (variant - 1) * 18;

  // Left monumental concrete facade in cool shadow
  const leftWall = ctx.createLinearGradient(0, 0, w * 0.55, h);
  leftWall.addColorStop(0, '#2c2f36');
  leftWall.addColorStop(0.6, '#1e2026');
  leftWall.addColorStop(1, '#14161b');
  ctx.fillStyle = leftWall;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.14);
  ctx.lineTo(w * 0.54, h * 0.34);
  ctx.lineTo(w * 0.54, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Right sunlit travertine / brushed concrete wing catching late afternoon sun
  const rightWall = ctx.createLinearGradient(w * 0.52, 0, w, h);
  rightWall.addColorStop(0, '#e5d4be');
  rightWall.addColorStop(0.45, '#bfa58a');
  rightWall.addColorStop(1, '#786655');
  ctx.fillStyle = rightWall;
  ctx.beginPath();
  ctx.moveTo(w * 0.54, h * 0.08);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, h);
  ctx.lineTo(w * 0.54, h);
  ctx.closePath();
  ctx.fill();

  // Crisp architectural louver shadow stripes cast across right sunlit facade
  ctx.fillStyle = 'rgba(18, 22, 30, 0.55)';
  for (let i = 0; i < 9; i++) {
    const y0 = 60 + i * 62 + sunShift * 0.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.54, y0);
    ctx.lineTo(w, y0 - 44);
    ctx.lineTo(w, y0 - 20);
    ctx.lineTo(w * 0.54, y0 + 24);
    ctx.closePath();
    ctx.fill();
  }

  // Dramatic diagonal warm light shaft cutting across left shadow wall
  const shaft = ctx.createLinearGradient(w * 0.1, h * 0.4, w * 0.54, h * 0.78);
  shaft.addColorStop(0, 'rgba(248, 220, 184, 0.52)');
  shaft.addColorStop(0.65, 'rgba(230, 188, 138, 0.32)');
  shaft.addColorStop(1, 'rgba(230, 188, 138, 0.05)');
  ctx.fillStyle = shaft;
  ctx.beginPath();
  ctx.moveTo(w * 0.54, h * 0.44 + sunShift * 0.4);
  ctx.lineTo(w * 0.08, h * 0.74 + sunShift * 0.4);
  ctx.lineTo(w * 0.08, h * 0.96 + sunShift * 0.4);
  ctx.lineTo(w * 0.54, h * 0.74 + sunShift * 0.4);
  ctx.closePath();
  ctx.fill();

  // Concrete panel seam grid lines (crisp high-frequency detail for Laplacian)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1.2;
  for (let x = 72; x < w * 0.54; x += 72) {
    ctx.beginPath();
    ctx.moveTo(x, h * 0.18 + (x / (w * 0.54)) * h * 0.16);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255, 245, 232, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.54, h * 0.08);
  ctx.lineTo(w * 0.54, h);
  ctx.stroke();

  // Minimal dark gallery bench & tiny silhouetted visitor for scale
  const figX = w * 0.38 + variant * 14;
  const figY = h * 0.94;
  ctx.fillStyle = '#0a0b0e';
  ctx.beginPath();
  ctx.arc(figX, figY - 58, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(figX - 7, figY - 49, 14, 34);
  ctx.fillRect(figX - 6, figY - 15, 4.5, 20);
  ctx.fillRect(figX + 1.5, figY - 15, 4.5, 20);

  addFinePhotographicTexture(ctx, w, h, 6600 + variant * 17, 1.05);
  drawVignette(ctx, w, h, 0.36);
}

function drawDefectBlur(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const tiny = document.createElement('canvas');
  tiny.width = 28;
  tiny.height = 19;
  const tctx = tiny.getContext('2d');
  if (tctx) {
    drawStreetSunset(tctx, 28, 19, 2);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if ('filter' in ctx) {
      ctx.filter = 'blur(8px)';
    }
    ctx.drawImage(tiny, -12, -12, w + 24, h + 24);
    if ('filter' in ctx) {
      ctx.filter = 'none';
    }
  }
}

function drawDefectOverexposed(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  drawWindowPortrait(ctx, w, h, 1, 'open', 'sharp_open');
  ctx.fillStyle = 'rgba(255, 254, 250, 0.89)';
  ctx.fillRect(0, 0, w, h);
  const hot = ctx.createRadialGradient(w * 0.45, h * 0.42, 24, w * 0.45, h * 0.45, w * 0.65);
  hot.addColorStop(0, 'rgba(255, 255, 255, 1)');
  hot.addColorStop(0.7, 'rgba(255, 255, 255, 0.94)');
  hot.addColorStop(1, 'rgba(248, 246, 242, 0.65)');
  ctx.fillStyle = hot;
  ctx.fillRect(0, 0, w, h);
}

function drawDefectUnderexposed(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  drawNightTrails(ctx, w, h, 1);
  ctx.fillStyle = 'rgba(2, 2, 4, 0.93)';
  ctx.fillRect(0, 0, w, h);
}

function applyMicroAdjustments(
  canvas: HTMLCanvasElement,
  microSoftness: number,
  evShift: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = canvas;

  if (microSoftness > 0) {
    const scale = Math.max(0.42, 1 - microSoftness * 0.42);
    const tmp = document.createElement('canvas');
    tmp.width = Math.round(w * scale);
    tmp.height = Math.round(h * scale);
    const tctx = tmp.getContext('2d');
    if (tctx) {
      tctx.drawImage(canvas, 0, 0, tmp.width, tmp.height);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(tmp, 0, 0, w, h);
    }
  }

  if (evShift > 0.01) {
    ctx.fillStyle = `rgba(255, 250, 240, ${Math.min(0.18, evShift * 0.35).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
  } else if (evShift < -0.01) {
    ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.24, Math.abs(evShift) * 0.42).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, quality = 0.88): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('生成示例图 Blob 失败'));
      },
      'image/jpeg',
      quality
    );
  });
}

function buildSampleSpecs(baseTimeMs: number): SampleSpec[] {
  const list: SampleSpec[] = [
    // Group 1: 城市黄昏街拍 (4 shots)
    {
      id: 'sample-01',
      name: 'DSCF1021.JPG',
      baseName: 'DSCF1021',
      scene: 'street',
      sceneLabel: '城市黄昏街拍',
      variant: 0,
      offsetSec: 0,
      exif: { camera: 'FUJIFILM X-T5', aperture: 'f/1.4', shutter: '1/640s', iso: 400, focalLength: '35mm', width: 960, height: 640 },
      rawExt: 'raf',
      microSoftness: 0.45,
      evShift: -0.1,
    },
    {
      id: 'sample-02',
      name: 'DSCF1022.JPG',
      baseName: 'DSCF1022',
      scene: 'street',
      sceneLabel: '城市黄昏街拍',
      variant: 1,
      offsetSec: 2,
      exif: { camera: 'FUJIFILM X-T5', aperture: 'f/1.4', shutter: '1/640s', iso: 400, focalLength: '35mm', width: 960, height: 640 },
      rawExt: 'raf',
      microSoftness: 0,
      evShift: 0.04,
    },
    {
      id: 'sample-03',
      name: 'DSCF1023.JPG',
      baseName: 'DSCF1023',
      scene: 'street',
      sceneLabel: '城市黄昏街拍',
      variant: 2,
      offsetSec: 4,
      exif: { camera: 'FUJIFILM X-T5', aperture: 'f/1.4', shutter: '1/500s', iso: 400, focalLength: '35mm', width: 960, height: 640 },
      rawExt: 'raf',
      microSoftness: 0.2,
      evShift: 0.12,
    },
    {
      id: 'sample-04',
      name: 'DSCF1024.JPG',
      baseName: 'DSCF1024',
      scene: 'street',
      sceneLabel: '城市黄昏街拍',
      variant: 3,
      offsetSec: 7,
      exif: { camera: 'FUJIFILM X-T5', aperture: 'f/1.4', shutter: '1/500s', iso: 400, focalLength: '35mm', width: 960, height: 640 },
      rawExt: 'raf',
      microSoftness: 0.55,
      evShift: -0.16,
    },

    // Defect 1: 明显模糊 / 虚焦
    {
      id: 'sample-05',
      name: 'DSCF1029_BLUR.JPG',
      baseName: 'DSCF1029_BLUR',
      scene: 'defect_blur',
      sceneLabel: '虚焦废片示例',
      variant: 0,
      offsetSec: 420,
      exif: { camera: 'FUJIFILM X-T5', aperture: 'f/1.4', shutter: '1/15s', iso: 800, focalLength: '35mm', width: 960, height: 640 },
      rawExt: 'raf',
      microSoftness: 0,
      evShift: 0,
    },

    // Group 2: 室内窗光人像 (4 shots: soft focus, closed-eye blink, razor-sharp open eyes, closed-eye blink)
    {
      id: 'sample-06',
      name: 'DSC04501.JPG',
      baseName: 'DSC04501',
      scene: 'portrait',
      sceneLabel: '室内窗光人像',
      variant: 0,
      offsetSec: 1200,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/1.4', shutter: '1/250s', iso: 400, focalLength: '85mm', width: 960, height: 640 },
      rawExt: 'arw',
      microSoftness: 0.62,
      evShift: -0.06,
      eyeState: 'open',
      expectedFaceStatus: 'soft',
    },
    {
      id: 'sample-07',
      name: 'DSC04502.JPG',
      baseName: 'DSC04502',
      scene: 'portrait',
      sceneLabel: '室内窗光人像',
      variant: 1,
      offsetSec: 1202,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/1.4', shutter: '1/250s', iso: 400, focalLength: '85mm', width: 960, height: 640 },
      rawExt: 'arw',
      microSoftness: 0.12,
      evShift: 0.02,
      eyeState: 'closed',
      expectedFaceStatus: 'closed_eyes',
    },
    {
      id: 'sample-08',
      name: 'DSC04503.JPG',
      baseName: 'DSC04503',
      scene: 'portrait',
      sceneLabel: '室内窗光人像',
      variant: 2,
      offsetSec: 1204,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/1.4', shutter: '1/320s', iso: 400, focalLength: '85mm', width: 960, height: 640 },
      rawExt: 'arw',
      microSoftness: 0,
      evShift: 0.04,
      eyeState: 'open',
      expectedFaceStatus: 'sharp_open',
    },
    {
      id: 'sample-09',
      name: 'DSC04504.JPG',
      baseName: 'DSC04504',
      scene: 'portrait',
      sceneLabel: '室内窗光人像',
      variant: 3,
      offsetSec: 1206,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/1.4', shutter: '1/250s', iso: 400, focalLength: '85mm', width: 960, height: 640 },
      rawExt: 'arw',
      microSoftness: 0.25,
      evShift: -0.1,
      eyeState: 'closed',
      expectedFaceStatus: 'closed_eyes',
    },

    // Defect 2: 严重过曝
    {
      id: 'sample-10',
      name: 'DSC04510_OVER.JPG',
      baseName: 'DSC04510_OVER',
      scene: 'defect_over',
      sceneLabel: '过曝废片示例',
      variant: 0,
      offsetSec: 1680,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/1.8', shutter: '1/30s', iso: 3200, focalLength: '85mm', width: 960, height: 640 },
      rawExt: 'arw',
      microSoftness: 0,
      evShift: 0,
    },

    // Group 3: 咖啡馆静物 (3 shots)
    {
      id: 'sample-11',
      name: 'L1002311.JPG',
      baseName: 'L1002311',
      scene: 'cafe',
      sceneLabel: '咖啡馆静物',
      variant: 0,
      offsetSec: 2600,
      exif: { camera: 'LEICA Q3', aperture: 'f/2.0', shutter: '1/160s', iso: 800, focalLength: '28mm', width: 960, height: 640 },
      microSoftness: 0.3,
      evShift: -0.1,
    },
    {
      id: 'sample-12',
      name: 'L1002312.JPG',
      baseName: 'L1002312',
      scene: 'cafe',
      sceneLabel: '咖啡馆静物',
      variant: 1,
      offsetSec: 2604,
      exif: { camera: 'LEICA Q3', aperture: 'f/2.0', shutter: '1/125s', iso: 800, focalLength: '28mm', width: 960, height: 640 },
      microSoftness: 0,
      evShift: 0.05,
    },
    {
      id: 'sample-13',
      name: 'L1002313.JPG',
      baseName: 'L1002313',
      scene: 'cafe',
      sceneLabel: '咖啡馆静物',
      variant: 2,
      offsetSec: 2608,
      exif: { camera: 'LEICA Q3', aperture: 'f/2.0', shutter: '1/125s', iso: 800, focalLength: '28mm', width: 960, height: 640 },
      microSoftness: 0.45,
      evShift: 0.14,
    },

      // Group 4: 雪山晨光 (3 JPG+NEF + 1 纯 RAW NEF)
    {
      id: 'sample-14',
      name: 'Z8_0771.JPG',
      baseName: 'Z8_0771',
      scene: 'alpine',
      sceneLabel: '雪山晨光',
      variant: 0,
      offsetSec: 4200,
      exif: { camera: 'NIKON Z 8', aperture: 'f/5.6', shutter: '1/400s', iso: 100, focalLength: '70mm', width: 960, height: 640 },
      rawExt: 'nef',
      microSoftness: 0.4,
      evShift: -0.14,
    },
    {
      id: 'sample-15',
      name: 'Z8_0772.JPG',
      baseName: 'Z8_0772',
      scene: 'alpine',
      sceneLabel: '雪山晨光',
      variant: 1,
      offsetSec: 4204,
      exif: { camera: 'NIKON Z 8', aperture: 'f/5.6', shutter: '1/320s', iso: 100, focalLength: '70mm', width: 960, height: 640 },
      rawExt: 'nef',
      microSoftness: 0.18,
      evShift: -0.02,
    },
    {
      id: 'sample-16',
      name: 'Z8_0773.JPG',
      baseName: 'Z8_0773',
      scene: 'alpine',
      sceneLabel: '雪山晨光',
      variant: 2,
      offsetSec: 4208,
      exif: { camera: 'NIKON Z 8', aperture: 'f/5.6', shutter: '1/320s', iso: 100, focalLength: '70mm', width: 960, height: 640 },
      rawExt: 'nef',
      microSoftness: 0,
      evShift: 0.04,
    },
    {
      id: 'sample-17',
      name: 'Z8_0774.NEF',
      baseName: 'Z8_0774',
      scene: 'alpine',
      sceneLabel: '雪山晨光',
      variant: 3,
      offsetSec: 4212,
      exif: { camera: 'NIKON Z 8', aperture: 'f/5.6', shutter: '1/250s', iso: 100, focalLength: '70mm', width: 960, height: 640 },
      rawExt: 'nef',
      pureRaw: true,
      microSoftness: 0.2,
      evShift: 0.1,
    },

    // Group 5: 夜景霓虹车轨 (3 JPG+ARW+XMP)
    {
      id: 'sample-18',
      name: 'DSC09011.JPG',
      baseName: 'DSC09011',
      scene: 'night',
      sceneLabel: '夜景霓虹车轨',
      variant: 0,
      offsetSec: 5900,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/2.8', shutter: '1.6s', iso: 1600, focalLength: '24mm', width: 960, height: 640 },
      rawExt: 'arw',
      hasXmp: true,
      microSoftness: 0.35,
      evShift: -0.06,
    },
    {
      id: 'sample-19',
      name: 'DSC09012.JPG',
      baseName: 'DSC09012',
      scene: 'night',
      sceneLabel: '夜景霓虹车轨',
      variant: 1,
      offsetSec: 5903,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/2.8', shutter: '2.0s', iso: 1600, focalLength: '24mm', width: 960, height: 640 },
      rawExt: 'arw',
      hasXmp: true,
      microSoftness: 0,
      evShift: 0.04,
    },
    {
      id: 'sample-20',
      name: 'DSC09013.JPG',
      baseName: 'DSC09013',
      scene: 'night',
      sceneLabel: '夜景霓虹车轨',
      variant: 2,
      offsetSec: 5906,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/2.8', shutter: '2.0s', iso: 1600, focalLength: '24mm', width: 960, height: 640 },
      rawExt: 'arw',
      hasXmp: true,
      microSoftness: 0.25,
      evShift: -0.12,
    },

    // Defect 3: 严重欠曝 (纯 JPG)
    {
      id: 'sample-21',
      name: 'DSC09018_UNDER.JPG',
      baseName: 'DSC09018_UNDER',
      scene: 'defect_under',
      sceneLabel: '欠曝废片示例',
      variant: 0,
      offsetSec: 6500,
      exif: { camera: 'SONY ILCE-7M4', aperture: 'f/8.0', shutter: '1/4000s', iso: 100, focalLength: '24mm', width: 960, height: 640 },
      microSoftness: 0,
      evShift: 0,
    },

    // Group 6: 极简建筑光影 (1 JPG+DNG + 2 纯 RAW: Canon CR3 & Fujifilm RAF)
    {
      id: 'sample-22',
      name: 'X2D_0301.JPG',
      baseName: 'X2D_0301',
      scene: 'architecture',
      sceneLabel: '极简建筑光影',
      variant: 0,
      offsetSec: 7600,
      exif: { camera: 'HASSELBLAD X2D 100C', aperture: 'f/4.0', shutter: '1/800s', iso: 100, focalLength: '55mm', width: 960, height: 640 },
      rawExt: 'dng',
      microSoftness: 0.14,
      evShift: -0.04,
    },
    {
      id: 'sample-23',
      name: 'EOSR5_0302.CR3',
      baseName: 'EOSR5_0302',
      scene: 'architecture',
      sceneLabel: '极简建筑光影',
      variant: 1,
      offsetSec: 7603,
      exif: { camera: 'Canon EOS R5', aperture: 'f/4.0', shutter: '1/800s', iso: 100, focalLength: '50mm', width: 960, height: 640 },
      rawExt: 'cr3',
      pureRaw: true,
      hasXmp: true,
      microSoftness: 0,
      evShift: 0.04,
    },
    {
      id: 'sample-24',
      name: 'DSCF0303.RAF',
      baseName: 'DSCF0303',
      scene: 'architecture',
      sceneLabel: '极简建筑光影',
      variant: 2,
      offsetSec: 7606,
      exif: { camera: 'FUJIFILM X-T5', aperture: 'f/4.0', shutter: '1/640s', iso: 125, focalLength: '35mm', width: 960, height: 640 },
      rawExt: 'raf',
      pureRaw: true,
      microSoftness: 0.18,
      evShift: 0.1,
    },
  ];

  return list.map((spec) => ({
    ...spec,
    exif: {
      ...spec.exif,
      dateTimeOriginal: baseTimeMs + spec.offsetSec * 1000,
    },
  }));
}

function writeAscii(target: Uint8Array, offset: number, text: string) {
  for (let i = 0; i < text.length && offset + i < target.length; i++) {
    target[offset + i] = text.charCodeAt(i) & 0xff;
  }
}

/**
 * Builds a compact, valid Fujifilm .RAF binary file containing a real embedded JPEG
 * indexed at header offsets 0x54 (offset) and 0x58 (length).
 */
function buildSyntheticRafBytes(jpegBytes: Uint8Array): Uint8Array {
  const headerLen = 160;
  const trailerLen = 128;
  const out = new Uint8Array(headerLen + jpegBytes.length + trailerLen);
  writeAscii(out, 0, 'FUJIFILMCCD-RAW ');
  writeAscii(out, 16, '0201');
  writeAscii(out, 28, 'X-T5            ');
  const view = new DataView(out.buffer);
  view.setUint32(0x54, headerLen, false);
  view.setUint32(0x58, jpegBytes.length, false);
  out.set(jpegBytes, headerLen);
  return out;
}

/**
 * Builds a compact, valid Canon .CR3 ISO-BMFF container with ftyp + moov/uuid/PRVW
 * holding the real embedded JPEG preview.
 */
function buildSyntheticCr3Bytes(jpegBytes: Uint8Array, width: number, height: number): Uint8Array {
  // ftyp box (24 bytes)
  const ftyp = new Uint8Array(24);
  new DataView(ftyp.buffer).setUint32(0, 24, false);
  writeAscii(ftyp, 4, 'ftyp');
  writeAscii(ftyp, 8, 'crx ');
  new DataView(ftyp.buffer).setUint32(12, 1, false);
  writeAscii(ftyp, 16, 'crx ');
  writeAscii(ftyp, 20, 'isom');

  // PRVW box: 8-byte header + 16-byte Canon PRVW metadata + JPEG bytes
  const prvwSize = 8 + 16 + jpegBytes.length;
  const prvw = new Uint8Array(prvwSize);
  const prvwView = new DataView(prvw.buffer);
  prvwView.setUint32(0, prvwSize, false);
  writeAscii(prvw, 4, 'PRVW');
  prvwView.setUint16(14, width, false);
  prvwView.setUint16(16, height, false);
  prvwView.setUint32(20, jpegBytes.length, false);
  prvw.set(jpegBytes, 24);

  // Canon UUID container box: 8-byte header + 16-byte UUID + PRVW
  const uuidSize = 8 + 16 + prvwSize;
  const uuid = new Uint8Array(uuidSize);
  const uuidView = new DataView(uuid.buffer);
  uuidView.setUint32(0, uuidSize, false);
  writeAscii(uuid, 4, 'uuid');
  // Canon metadata UUID bytes
  const canonUuid = [
    0x85, 0xc0, 0xb6, 0x87, 0x82, 0x0f, 0x11, 0xe0,
    0x81, 0x11, 0xf4, 0xce, 0x46, 0x2b, 0x6a, 0x48,
  ];
  uuid.set(canonUuid, 8);
  uuid.set(prvw, 24);

  // moov box wrapping uuid
  const moovSize = 8 + uuidSize;
  const moov = new Uint8Array(moovSize);
  new DataView(moov.buffer).setUint32(0, moovSize, false);
  writeAscii(moov, 4, 'moov');
  moov.set(uuid, 8);

  const out = new Uint8Array(ftyp.length + moov.length);
  out.set(ftyp, 0);
  out.set(moov, ftyp.length);
  return out;
}

/**
 * Builds a compact TIFF-based RAW container (.ARW/.NEF/.DNG) carrying a valid embedded JPEG.
 */
function buildSyntheticTiffRawBytes(jpegBytes: Uint8Array, tag: string): Uint8Array {
  const headerLen = 128;
  const out = new Uint8Array(headerLen + jpegBytes.length + 64);
  // Little-endian TIFF magic: II 0x002A
  out[0] = 0x49;
  out[1] = 0x49;
  out[2] = 0x2a;
  out[3] = 0x00;
  new DataView(out.buffer).setUint32(4, 8, true);
  writeAscii(out, 16, `LIGHTBOX_${tag.toUpperCase()}_RAW`);
  out.set(jpegBytes, headerLen);
  return out;
}

function buildSyntheticRawFile(
  rawName: string,
  ext: string,
  jpegBytes: Uint8Array,
  ts: number,
  width: number,
  height: number
): File {
  const lower = ext.toLowerCase();
  let bytes: Uint8Array;
  if (lower === 'raf') {
    bytes = buildSyntheticRafBytes(jpegBytes);
  } else if (lower === 'cr3') {
    bytes = buildSyntheticCr3Bytes(jpegBytes, width, height);
  } else {
    bytes = buildSyntheticTiffRawBytes(jpegBytes, lower);
  }
  const safeBuf = bytes.slice().buffer as ArrayBuffer;
  return new File([safeBuf], rawName, {
    type: 'application/octet-stream',
    lastModified: ts,
  });
}

function buildSyntheticXmpFile(baseName: string, ts: number): File {
  const content = `<?xml version="1.0" encoding="UTF-8"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">\n  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n    <rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="0" xmp:CreatorTool="Lightbox Sample"/>\n  </rdf:RDF>\n</x:xmpmeta>\n`;
  return new File([content], `${baseName}.xmp`, {
    type: 'application/rdf+xml',
    lastModified: ts,
  });
}

/**
 * Generates a realistic 24-moment mixed RawFileCandidate[] asset pool locally via Canvas:
 * - 17 JPG+RAW pairs (.RAF / .ARW / .NEF / .DNG + .XMP sidecars)
 * - 4 Pure JPG files
 * - 3 Pure RAW files (.NEF / .CR3 / .RAF) with genuine embedded JPEG previews
 * All generated RAW files are valid binary containers that decode cleanly on-demand
 * and support instant 4-way FormatMode hot-switching inside Stage 2!
 */
export async function generateSampleAssetPool(): Promise<RawFileCandidate[]> {
  const baseTime = new Date(2026, 9, 18, 17, 15, 0).getTime();
  const specs = buildSampleSpecs(baseTime);
  const w = 960;
  const h = 640;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('浏览器 Canvas 不可用，无法生成示例图库');
  }

  const candidates: RawFileCandidate[] = [];

  for (let idx = 0; idx < specs.length; idx++) {
    const spec = specs[idx];
    ctx.clearRect(0, 0, w, h);
    let sampleFaceHints: SampleFaceHint[] | undefined;

    switch (spec.scene) {
      case 'street':
        drawStreetSunset(ctx, w, h, spec.variant);
        break;
      case 'portrait':
        sampleFaceHints = drawWindowPortrait(
          ctx,
          w,
          h,
          spec.variant,
          spec.eyeState ?? 'open',
          spec.expectedFaceStatus ?? 'sharp_open'
        );
        break;
      case 'cafe':
        drawCafeStillLife(ctx, w, h, spec.variant);
        break;
      case 'alpine':
        drawAlpineDawn(ctx, w, h, spec.variant);
        break;
      case 'night':
        drawNightTrails(ctx, w, h, spec.variant);
        break;
      case 'architecture':
        drawMinimalArchitecture(ctx, w, h, spec.variant);
        break;
      case 'defect_blur':
        drawDefectBlur(ctx, w, h);
        break;
      case 'defect_over':
        drawDefectOverexposed(ctx, w, h);
        break;
      case 'defect_under':
        drawDefectUnderexposed(ctx, w, h);
        break;
    }

    if (spec.microSoftness > 0 || spec.evShift !== 0) {
      applyMicroAdjustments(canvas, spec.microSoftness, spec.evShift);
    }

    const blob = await canvasToBlob(canvas, 0.88);
    const jpegBytes = new Uint8Array(await blob.arrayBuffer());
    const ts = spec.exif.dateTimeOriginal ?? baseTime + spec.offsetSec * 1000;
    const rawDisplayBytes = 36_400_000 + Math.round(((idx % 5) + 1) * 2_180_000);

    // Visual JPG candidate (unless spec is marked pureRaw)
    if (!spec.pureRaw) {
      const jpgName = `${spec.baseName}.JPG`;
      const jpgFile = new File([blob], jpgName, {
        type: 'image/jpeg',
        lastModified: ts,
      });
      candidates.push({
        file: jpgFile,
        relativePath: jpgName,
        sampleMeta: {
          exif: spec.exif,
          timestamp: ts,
          sceneLabel: spec.sceneLabel,
          faceHints: sampleFaceHints,
          displaySize: 4_850_000 + (idx % 4) * 620_000,
          isSample: true,
        },
      });
    }

    // Companion or standalone RAW candidate with genuine embedded JPEG preview
    if (spec.rawExt) {
      const rawName = `${spec.baseName}.${spec.rawExt.toUpperCase()}`;
      const rawFile = buildSyntheticRawFile(
        rawName,
        spec.rawExt,
        jpegBytes,
        ts,
        w,
        h
      );
      candidates.push({
        file: rawFile,
        relativePath: rawName,
        sampleMeta: {
          exif: spec.exif,
          timestamp: ts,
          sceneLabel: spec.sceneLabel,
          faceHints: sampleFaceHints,
          displaySize: rawDisplayBytes,
          isSample: true,
        },
      });
    }

    // Companion XMP sidecar candidate
    if (spec.hasXmp) {
      const xmpFile = buildSyntheticXmpFile(spec.baseName, ts);
      candidates.push({
        file: xmpFile,
        relativePath: xmpFile.name,
        sampleMeta: {
          timestamp: ts,
          displaySize: 4280,
          isSample: true,
        },
      });
    }

    if ((idx + 1) % 4 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return candidates;
}

/**
 * Backward-compatible helper returning bundled PhotoItem[] directly.
 */
export async function generateSamplePhotoLibrary(): Promise<PhotoItem[]> {
  const pool = await generateSampleAssetPool();
  return buildPhotoItemsFromCandidates(pool, { formatMode: 'bundle', crossSubdirPairing: false });
}
