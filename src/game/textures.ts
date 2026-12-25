import * as THREE from 'three';

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeColorTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1,
  clamp = false
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  if (!clamp) {
    tex.repeat.set(repeatX, repeatY);
  }
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function finalizeDataTexture(
  canvas: HTMLCanvasElement,
  maxAnisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export interface ProceduralTextures {
  asphaltColor: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  curbColor: THREE.CanvasTexture;
  grassColor: THREE.CanvasTexture;
  concreteColor: THREE.CanvasTexture;
  startFinishLine: THREE.CanvasTexture;
  roadArrow: THREE.CanvasTexture;
  hatchedApron: THREE.CanvasTexture;
  barrierHazard: THREE.CanvasTexture;
  bannerDrift: THREE.CanvasTexture;
  bannerApex: THREE.CanvasTexture;
  smokePuff: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  crowdStand: THREE.CanvasTexture;
  garageShutter: THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  const allTextures: THREE.Texture[] = [];
  const track = <T extends THREE.Texture>(t: T): T => {
    allTextures.push(t);
    return t;
  };

  // 1. Dark racing asphalt with tire-groove wear & white lane edges
  const [ac, actx] = createCanvas(512, 512);
  actx.fillStyle = '#2c2f34';
  actx.fillRect(0, 0, 512, 512);

  // Aggregate mineral speckle
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 34 + Math.floor(Math.random() * 28);
    actx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    actx.fillRect(x, y, 2, 2);
  }
  // Subtle rubbered drifting grooves along track
  const groove = actx.createLinearGradient(0, 0, 512, 0);
  groove.addColorStop(0.0, 'rgba(18,20,23,0.45)');
  groove.addColorStop(0.18, 'rgba(20,22,25,0.22)');
  groove.addColorStop(0.32, 'rgba(12,13,15,0.34)');
  groove.addColorStop(0.5, 'rgba(42,45,50,0.06)');
  groove.addColorStop(0.68, 'rgba(12,13,15,0.34)');
  groove.addColorStop(0.82, 'rgba(20,22,25,0.22)');
  groove.addColorStop(1.0, 'rgba(18,20,23,0.45)');
  actx.fillStyle = groove;
  actx.fillRect(0, 0, 512, 512);

  // Subtle curved drift tire streaks baked softly into texture
  actx.strokeStyle = 'rgba(12,13,16,0.22)';
  actx.lineWidth = 5;
  for (let s = 0; s < 6; s++) {
    const base = 90 + s * 64 + (Math.random() - 0.5) * 18;
    actx.beginPath();
    actx.moveTo(base, 0);
    actx.bezierCurveTo(base + 14, 170, base - 14, 340, base, 512);
    actx.stroke();
  }

  // Crisp track edge white lines
  actx.fillStyle = 'rgba(238,242,246,0.88)';
  actx.fillRect(10, 0, 10, 512);
  actx.fillRect(492, 0, 10, 512);

  const asphaltColor = track(finalizeColorTexture(ac, maxAnisotropy, 1, 1));

  // Asphalt roughness data map (smoother inside rubbered grooves)
  const [ar, arctx] = createCanvas(256, 256);
  arctx.fillStyle = '#cfcfcf';
  arctx.fillRect(0, 0, 256, 256);
  const rGrad = arctx.createLinearGradient(0, 0, 256, 0);
  rGrad.addColorStop(0, 'rgba(235,235,235,0.8)');
  rGrad.addColorStop(0.3, 'rgba(165,165,165,0.75)');
  rGrad.addColorStop(0.5, 'rgba(215,215,215,0.75)');
  rGrad.addColorStop(0.7, 'rgba(165,165,165,0.75)');
  rGrad.addColorStop(1, 'rgba(235,235,235,0.8)');
  arctx.fillStyle = rGrad;
  arctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4000; i++) {
    const v = 160 + Math.floor(Math.random() * 80);
    arctx.fillStyle = `rgb(${v},${v},${v})`;
    arctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const asphaltRoughness = track(finalizeDataTexture(ar, maxAnisotropy, 1, 1));

  // 2. Red & white FIA curbs
  const [cc, cctx] = createCanvas(256, 256);
  const stripeCount = 4;
  const stripeH = 256 / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    cctx.fillStyle = i % 2 === 0 ? '#dc2626' : '#f1f5f9';
    cctx.fillRect(0, i * stripeH, 256, stripeH);
  }
  // Subtle dirt/tire scuff wear
  for (let i = 0; i < 1200; i++) {
    cctx.fillStyle = 'rgba(24,24,28,0.16)';
    cctx.fillRect(Math.random() * 256, Math.random() * 256, 4, 2);
  }
  cctx.fillStyle = 'rgba(0,0,0,0.22)';
  cctx.fillRect(0, 0, 14, 256);
  const curbColor = track(finalizeColorTexture(cc, maxAnisotropy, 1, 1));

  // 3. Natural lush circuit grass with subtle mowing variation
  const [gc, gctx] = createCanvas(512, 512);
  gctx.fillStyle = '#4e7232';
  gctx.fillRect(0, 0, 512, 512);
  // Subtle alternating mowed lawn bands
  for (let y = 0; y < 512; y += 64) {
    gctx.fillStyle = (y / 64) % 2 === 0 ? 'rgba(98,136,56,0.24)' : 'rgba(56,84,32,0.18)';
    gctx.fillRect(0, y, 512, 64);
  }
  for (let i = 0; i < 14000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 64 + Math.floor(Math.random() * 34);
    const g = 98 + Math.floor(Math.random() * 44);
    const b = 36 + Math.floor(Math.random() * 22);
    gctx.fillStyle = `rgb(${r},${g},${b})`;
    gctx.fillRect(x, y, 3, 3);
  }
  // Dry patches
  for (let i = 0; i < 18; i++) {
    const px = Math.random() * 512;
    const py = Math.random() * 512;
    const rad = 18 + Math.random() * 34;
    const pg = gctx.createRadialGradient(px, py, 2, px, py, rad);
    pg.addColorStop(0, 'rgba(130,136,68,0.22)');
    pg.addColorStop(1, 'rgba(130,136,68,0)');
    gctx.fillStyle = pg;
    gctx.beginPath();
    gctx.arc(px, py, rad, 0, Math.PI * 2);
    gctx.fill();
  }
  const grassColor = track(finalizeColorTexture(gc, maxAnisotropy, 36, 28));

  // 4. Paddock / Pit concrete
  const [cnc, cnctx] = createCanvas(256, 256);
  cnctx.fillStyle = '#5c626b';
  cnctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const v = 78 + Math.floor(Math.random() * 34);
    cnctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    cnctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  cnctx.strokeStyle = 'rgba(30,34,38,0.35)';
  cnctx.lineWidth = 2;
  cnctx.strokeRect(2, 2, 124, 124);
  cnctx.strokeRect(130, 2, 124, 124);
  cnctx.strokeRect(2, 130, 124, 124);
  cnctx.strokeRect(130, 130, 124, 124);
  const concreteColor = track(finalizeColorTexture(cnc, maxAnisotropy, 10, 6));

  // 5. Start / Finish checkered strip
  const [sfc, sfctx] = createCanvas(512, 128);
  const cols = 16;
  const rows = 4;
  const cw = 512 / cols;
  const ch = 128 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      sfctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#111317';
      sfctx.fillRect(c * cw, r * ch, cw, ch);
    }
  }
  const startFinishLine = track(finalizeColorTexture(sfc, maxAnisotropy, 1, 1, true));

  // 6. Road directional arrow decal
  const [awc, awctx] = createCanvas(256, 256);
  awctx.clearRect(0, 0, 256, 256);
  awctx.fillStyle = 'rgba(245,247,250,0.9)';
  awctx.beginPath();
  awctx.moveTo(128, 28);
  awctx.lineTo(212, 124);
  awctx.lineTo(156, 124);
  awctx.lineTo(156, 224);
  awctx.lineTo(100, 224);
  awctx.lineTo(100, 124);
  awctx.lineTo(44, 124);
  awctx.closePath();
  awctx.fill();
  const roadArrow = track(finalizeColorTexture(awc, maxAnisotropy, 1, 1, true));

  // 7. Diagonal white hatched runoff apron texture
  const [hc, hctx] = createCanvas(256, 256);
  hctx.fillStyle = '#383d44';
  hctx.fillRect(0, 0, 256, 256);
  hctx.strokeStyle = 'rgba(240,244,248,0.85)';
  hctx.lineWidth = 22;
  for (let i = -256; i < 512; i += 64) {
    hctx.beginPath();
    hctx.moveTo(i, 0);
    hctx.lineTo(i + 256, 256);
    hctx.stroke();
  }
  hctx.strokeStyle = 'rgba(25,28,33,0.22)';
  hctx.lineWidth = 4;
  hctx.strokeRect(0, 0, 256, 256);
  const hatchedApron = track(finalizeColorTexture(hc, maxAnisotropy, 3, 2));

  // 8. Yellow / Black hazard barrier stripe
  const [bhc, bhctx] = createCanvas(256, 64);
  bhctx.fillStyle = '#f59e0b';
  bhctx.fillRect(0, 0, 256, 64);
  bhctx.fillStyle = '#18181b';
  for (let i = -64; i < 320; i += 48) {
    bhctx.beginPath();
    bhctx.moveTo(i, 0);
    bhctx.lineTo(i + 24, 0);
    bhctx.lineTo(i + 48, 64);
    bhctx.lineTo(i + 24, 64);
    bhctx.closePath();
    bhctx.fill();
  }
  const barrierHazard = track(finalizeColorTexture(bhc, maxAnisotropy, 6, 1));

  // 9. Track advertising banner: DRIFT
  const [bdc, bdctx] = createCanvas(512, 128);
  bdctx.fillStyle = '#0f1218';
  bdctx.fillRect(0, 0, 512, 128);
  // Diagonal red slash accents
  bdctx.fillStyle = '#dc2626';
  bdctx.beginPath();
  bdctx.moveTo(0, 0);
  bdctx.lineTo(95, 0);
  bdctx.lineTo(40, 128);
  bdctx.lineTo(0, 128);
  bdctx.closePath();
  bdctx.fill();
  bdctx.beginPath();
  bdctx.moveTo(435, 0);
  bdctx.lineTo(512, 0);
  bdctx.lineTo(512, 128);
  bdctx.lineTo(395, 128);
  bdctx.closePath();
  bdctx.fill();
  bdctx.fillStyle = '#f8fafc';
  bdctx.fillRect(0, 0, 512, 6);
  bdctx.fillRect(0, 122, 512, 6);
  bdctx.font = 'italic 800 68px sans-serif';
  bdctx.textAlign = 'center';
  bdctx.textBaseline = 'middle';
  bdctx.fillStyle = '#ffffff';
  bdctx.fillText('DRIFT RACING', 256, 66);
  const bannerDrift = track(finalizeColorTexture(bdc, maxAnisotropy, 1, 1, true));

  // 10. Secondary banner: APEX CIRCUIT
  const [bac, bactx] = createCanvas(512, 128);
  bactx.fillStyle = '#b91c1c';
  bactx.fillRect(0, 0, 512, 128);
  bactx.fillStyle = '#111827';
  bactx.beginPath();
  bactx.moveTo(110, 0);
  bactx.lineTo(402, 0);
  bactx.lineTo(362, 128);
  bactx.lineTo(70, 128);
  bactx.closePath();
  bactx.fill();
  bactx.font = 'italic 800 54px sans-serif';
  bactx.textAlign = 'center';
  bactx.textBaseline = 'middle';
  bactx.fillStyle = '#f8fafc';
  bactx.fillText('APEX CIRCUIT', 238, 66);
  const bannerApex = track(finalizeColorTexture(bac, maxAnisotropy, 1, 1, true));

  // 11. Soft billowing tire smoke puff sprite
  const [sc, sctx] = createCanvas(128, 128);
  const sg = sctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  sg.addColorStop(0, 'rgba(244,246,250,0.92)');
  sg.addColorStop(0.45, 'rgba(232,236,242,0.58)');
  sg.addColorStop(0.78, 'rgba(218,224,232,0.18)');
  sg.addColorStop(1, 'rgba(218,224,232,0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 128, 128);
  const smokePuff = track(finalizeColorTexture(sc, maxAnisotropy, 1, 1, true));

  // 12. Soft radial vehicle contact shadow
  const [csc, csctx] = createCanvas(256, 256);
  const csg = csctx.createRadialGradient(128, 128, 22, 128, 128, 124);
  csg.addColorStop(0, 'rgba(0,0,0,0.72)');
  csg.addColorStop(0.58, 'rgba(0,0,0,0.42)');
  csg.addColorStop(0.84, 'rgba(0,0,0,0.12)');
  csg.addColorStop(1, 'rgba(0,0,0,0)');
  csctx.fillStyle = csg;
  csctx.fillRect(0, 0, 256, 256);
  const contactShadow = track(finalizeColorTexture(csc, maxAnisotropy, 1, 1, true));

  // 13. Spectator grandstand bleacher crowd texture
  const [crc, crctx] = createCanvas(512, 256);
  crctx.fillStyle = '#334155';
  crctx.fillRect(0, 0, 512, 256);
  const shirtColors = ['#ef4444', '#f8fafc', '#2563eb', '#f59e0b', '#10b981', '#e2e8f0', '#0f172a', '#fb7185'];
  for (let row = 0; row < 8; row++) {
    const y = row * 32;
    crctx.fillStyle = row % 2 === 0 ? '#475569' : '#334155';
    crctx.fillRect(0, y, 512, 32);
    crctx.fillStyle = 'rgba(0,0,0,0.28)';
    crctx.fillRect(0, y + 26, 512, 6);
    for (let seat = 6; seat < 508; seat += 12) {
      if (Math.random() > 0.16) {
        // Spectator torso
        crctx.fillStyle = shirtColors[Math.floor(Math.random() * shirtColors.length)];
        crctx.fillRect(seat, y + 10, 8, 13);
        // Head
        crctx.fillStyle = ['#f1c27d', '#e0ac69', '#8d5524', '#c68642', '#ffdbac'][Math.floor(Math.random() * 5)];
        crctx.beginPath();
        crctx.arc(seat + 4, y + 7, 3.3, 0, Math.PI * 2);
        crctx.fill();
      }
    }
  }
  const crowdStand = track(finalizeColorTexture(crc, maxAnisotropy, 2, 1));

  // 14. Garage rolling shutter door texture
  const [grc, grctx] = createCanvas(256, 256);
  grctx.fillStyle = '#374151';
  grctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    grctx.fillStyle = y % 32 === 0 ? '#4b5563' : '#3f4754';
    grctx.fillRect(0, y, 256, 13);
    grctx.fillStyle = '#1f2937';
    grctx.fillRect(0, y + 13, 256, 3);
  }
  grctx.strokeStyle = '#111827';
  grctx.lineWidth = 10;
  grctx.strokeRect(5, 5, 246, 246);
  const garageShutter = track(finalizeColorTexture(grc, maxAnisotropy, 1, 1, true));

  return {
    asphaltColor,
    asphaltRoughness,
    curbColor,
    grassColor,
    concreteColor,
    startFinishLine,
    roadArrow,
    hatchedApron,
    barrierHazard,
    bannerDrift,
    bannerApex,
    smokePuff,
    contactShadow,
    crowdStand,
    garageShutter,
    dispose: () => {
      for (const tex of allTextures) {
        tex.dispose();
      }
    },
  };
}
