import * as THREE from 'three';
import { hash2 } from '../math/terrain.js';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finalizeTexture(canvas, repeatX = 1, repeatY = 1, isSRGB = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createProceduralTextures(maxAnisotropy = 4) {
  // 1. Glossy Dark Bay / Rich Chestnut Horse Coat + Bump + Sweaty Flank Roughness
  const coatC = makeCanvas(256, 256);
  const coatCtx = coatC.getContext('2d');
  const coatGrad = coatCtx.createLinearGradient(0, 0, 0, 256);
  coatGrad.addColorStop(0.0, '#3a1509');
  coatGrad.addColorStop(0.35, '#682a13');
  coatGrad.addColorStop(0.75, '#54200e');
  coatGrad.addColorStop(1.0, '#240e07');
  coatCtx.fillStyle = coatGrad;
  coatCtx.fillRect(0, 0, 256, 256);

  const bumpC = makeCanvas(256, 256);
  const bumpCtx = bumpC.getContext('2d');
  bumpCtx.fillStyle = '#808080';
  bumpCtx.fillRect(0, 0, 256, 256);

  const roughC = makeCanvas(256, 256);
  const roughCtx = roughC.getContext('2d');
  const rGrad = roughCtx.createLinearGradient(0, 0, 0, 256);
  rGrad.addColorStop(0.0, 'rgb(96,96,96)');
  rGrad.addColorStop(0.38, 'rgb(52,52,52)');
  rGrad.addColorStop(0.68, 'rgb(62,62,62)');
  rGrad.addColorStop(1.0, 'rgb(112,112,112)');
  roughCtx.fillStyle = rGrad;
  roughCtx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 3200; i++) {
    const x = hash2(i, 1.3) * 256;
    const y = hash2(i, 7.9) * 256;
    const len = 5 + hash2(i, 3.1) * 11;
    const bright = hash2(i, 5.4) > 0.5;
    coatCtx.strokeStyle = bright ? 'rgba(138, 62, 28, 0.14)' : 'rgba(28, 9, 4, 0.16)';
    coatCtx.lineWidth = 1;
    coatCtx.beginPath();
    coatCtx.moveTo(x, y);
    coatCtx.lineTo(x + len, y + 1.5);
    coatCtx.stroke();

    const bVal = bright ? 158 : 102;
    bumpCtx.strokeStyle = `rgba(${bVal},${bVal},${bVal},0.28)`;
    bumpCtx.beginPath();
    bumpCtx.moveTo(x, y);
    bumpCtx.lineTo(x + len, y + 1.5);
    bumpCtx.stroke();
  }

  for (let i = 0; i < 45; i++) {
    const x = hash2(i, 19.1) * 256;
    const y = 60 + hash2(i, 23.7) * 120;
    const r = 10 + hash2(i, 31.3) * 20;
    const g = roughCtx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, 'rgba(38, 38, 38, 0.32)');
    g.addColorStop(1, 'rgba(58, 58, 58, 0)');
    roughCtx.fillStyle = g;
    roughCtx.beginPath();
    roughCtx.arc(x, y, r, 0, Math.PI * 2);
    roughCtx.fill();
  }

  // 2. Matte Oiled Leather Texture (Saddle, Bridle, Boots)
  const leatherC = makeCanvas(128, 128);
  const lCtx = leatherC.getContext('2d');
  lCtx.fillStyle = '#2d1a0f';
  lCtx.fillRect(0, 0, 128, 128);
  const leatherBumpC = makeCanvas(128, 128);
  const lbCtx = leatherBumpC.getContext('2d');
  lbCtx.fillStyle = '#808080';
  lbCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1400; i++) {
    const x = hash2(i, 2.2) * 128;
    const y = hash2(i, 8.4) * 128;
    lCtx.fillStyle = hash2(i, 4.1) > 0.5 ? 'rgba(66,39,23,0.22)' : 'rgba(18,10,5,0.25)';
    lCtx.fillRect(x, y, 2, 2);
    const v = Math.floor(100 + hash2(i, 9.7) * 55);
    lbCtx.fillStyle = `rgb(${v},${v},${v})`;
    lbCtx.fillRect(x, y, 2, 2);
  }

  // 3. Norway Spruce Bark
  const spruceBarkC = makeCanvas(256, 256);
  const sbCtx = spruceBarkC.getContext('2d');
  sbCtx.fillStyle = '#271e1a';
  sbCtx.fillRect(0, 0, 256, 256);
  const spruceBumpC = makeCanvas(256, 256);
  const sbbCtx = spruceBumpC.getContext('2d');
  sbbCtx.fillStyle = '#707070';
  sbbCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 520; i++) {
    const x = hash2(i, 1.7) * 256;
    const y = hash2(i, 4.9) * 256;
    const rx = 5 + hash2(i, 6.2) * 9;
    const ry = 9 + hash2(i, 8.8) * 16;
    sbCtx.fillStyle = hash2(i, 3.3) > 0.35 ? '#362923' : '#1b1411';
    sbCtx.beginPath();
    sbCtx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    sbCtx.fill();
    sbCtx.strokeStyle = 'rgba(14, 10, 8, 0.65)';
    sbCtx.lineWidth = 1.3;
    sbCtx.stroke();

    const bv = Math.floor(105 + hash2(i, 2.5) * 70);
    sbbCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    sbbCtx.beginPath();
    sbbCtx.ellipse(x, y, rx * 0.9, ry * 0.9, 0, 0, Math.PI * 2);
    sbbCtx.fill();
  }
  for (let i = 0; i < 85; i++) {
    sbCtx.fillStyle = 'rgba(116, 132, 104, 0.32)';
    sbCtx.beginPath();
    sbCtx.arc(hash2(i, 14.2) * 256, hash2(i, 18.6) * 256, 2 + hash2(i, 5.1) * 4, 0, Math.PI * 2);
    sbCtx.fill();
  }

  // 4. Scots Pine Bark
  const pineBarkC = makeCanvas(256, 256);
  const pbCtx = pineBarkC.getContext('2d');
  const pbGrad = pbCtx.createLinearGradient(0, 256, 0, 0);
  pbGrad.addColorStop(0.0, '#30231d');
  pbGrad.addColorStop(0.38, '#543224');
  pbGrad.addColorStop(0.65, '#9d4c2a');
  pbGrad.addColorStop(1.0, '#b85f36');
  pbCtx.fillStyle = pbGrad;
  pbCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const x = hash2(i, 2.9) * 256;
    const y = hash2(i, 5.7) * 256;
    const w = 6 + hash2(i, 9.1) * 12;
    const h = 14 + hash2(i, 11.4) * 26;
    const isUpper = y < 145;
    pbCtx.fillStyle = isUpper
      ? (hash2(i, 7.2) > 0.4 ? 'rgba(202, 106, 58, 0.35)' : 'rgba(118, 52, 28, 0.3)')
      : 'rgba(24, 16, 13, 0.45)';
    pbCtx.fillRect(x, y, w, h);
  }

  // 5. Silver Birch Bark
  const birchBarkC = makeCanvas(256, 256);
  const bbCtx = birchBarkC.getContext('2d');
  bbCtx.fillStyle = '#e3dfd7';
  bbCtx.fillRect(0, 0, 256, 256);
  const birchBaseG = bbCtx.createLinearGradient(0, 256, 0, 195);
  birchBaseG.addColorStop(0, '#232220');
  birchBaseG.addColorStop(0.6, 'rgba(42, 40, 38, 0.55)');
  birchBaseG.addColorStop(1, 'rgba(227, 223, 215, 0)');
  bbCtx.fillStyle = birchBaseG;
  bbCtx.fillRect(0, 190, 256, 66);
  for (let i = 0; i < 95; i++) {
    const x = hash2(i, 6.4) * 256;
    const y = hash2(i, 3.8) * 220;
    bbCtx.fillStyle = hash2(i, 8.2) > 0.5 ? 'rgba(205, 194, 178, 0.45)' : 'rgba(248, 246, 242, 0.5)';
    bbCtx.fillRect(x, y, 18 + hash2(i, 1.9) * 36, 4 + hash2(i, 4.4) * 9);
  }
  for (let i = 0; i < 340; i++) {
    const x = hash2(i, 12.1) * 256;
    const y = hash2(i, 15.7) * 245;
    const w = 8 + hash2(i, 21.3) * 26;
    const h = 1.2 + hash2(i, 2.7) * 2.4;
    bbCtx.fillStyle = hash2(i, 9.9) > 0.15 ? 'rgba(34, 33, 36, 0.78)' : 'rgba(58, 52, 46, 0.9)';
    bbCtx.fillRect(x, y, w, h);
  }

  // 6. Lichen-Speckled Norwegian Granite & Slate
  const graniteC = makeCanvas(256, 256);
  const grCtx = graniteC.getContext('2d');
  grCtx.fillStyle = '#62676b';
  grCtx.fillRect(0, 0, 256, 256);
  const graniteBumpC = makeCanvas(256, 256);
  const grbCtx = graniteBumpC.getContext('2d');
  grbCtx.fillStyle = '#808080';
  grbCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2200; i++) {
    const x = hash2(i, 3.5) * 256;
    const y = hash2(i, 6.7) * 256;
    const sz = 1.5 + hash2(i, 9.2) * 4.5;
    const r = hash2(i, 4.8);
    grCtx.fillStyle =
      r < 0.35
        ? 'rgba(42, 46, 51, 0.42)'
        : r < 0.78
          ? 'rgba(128, 134, 138, 0.34)'
          : 'rgba(162, 174, 118, 0.46)';
    grCtx.fillRect(x, y, sz, sz);
    const bv = Math.floor(85 + r * 95);
    grbCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    grbCtx.fillRect(x, y, sz, sz);
  }

  const textures = {
    coatMap: finalizeTexture(coatC, 1, 1, true),
    coatBump: finalizeTexture(bumpC, 2, 2, false),
    coatRough: finalizeTexture(roughC, 1, 1, false),
    leatherMap: finalizeTexture(leatherC, 2, 2, true),
    leatherBump: finalizeTexture(leatherBumpC, 3, 3, false),
    spruceBark: finalizeTexture(spruceBarkC, 1, 3, true),
    spruceBump: finalizeTexture(spruceBumpC, 1, 3, false),
    pineBark: finalizeTexture(pineBarkC, 1, 1, true),
    birchBark: finalizeTexture(birchBarkC, 1, 2.5, true),
    graniteMap: finalizeTexture(graniteC, 2, 2, true),
    graniteBump: finalizeTexture(graniteBumpC, 2, 2, false)
  };

  Object.values(textures).forEach((t) => {
    t.anisotropy = Math.min(8, maxAnisotropy);
  });
  return textures;
}
