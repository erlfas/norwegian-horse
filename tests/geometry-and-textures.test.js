import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildLoftGeometry } from '../src/geometry/loft.js';
import { createProceduralTextures } from '../src/materials/textures.js';

// Lightweight 2D Canvas mock so procedural CanvasTexture generators can be unit-tested in Node.js
function installMockDocumentCanvas() {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') throw new Error(`Unexpected tag ${tag}`);
      const noop = () => {};
      const makeGrad = () => ({ addColorStop: noop });
      return {
        width: 256,
        height: 256,
        getContext(type) {
          assert.equal(type, '2d');
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            createLinearGradient: makeGrad,
            createRadialGradient: makeGrad,
            fillRect: noop,
            beginPath: noop,
            moveTo: noop,
            lineTo: noop,
            stroke: noop,
            arc: noop,
            ellipse: noop,
            fill: noop
          };
        }
      };
    }
  };
  return () => {
    globalThis.document = prevDoc;
  };
}

describe('Organic Catmull-Rom Loft Geometry Engine', () => {
  it('generates smooth outward-facing normals and welds UV seam normals across horizontal, vertical, and arched splines', () => {
    const testSplines = [
      // Horizontal horse torso spline (-Z forward)
      [
        { pos: [0, 0, 0.8], rx: 0.25, ry: 0.28 },
        { pos: [0, 0.05, 0.0], rx: 0.32, ry: 0.34, offY: 0.03 },
        { pos: [0, 0, -0.7], rx: 0.24, ry: 0.27 }
      ],
      // Pure vertical leg spline (-Y downward — tests gimbal-free parallel transport!)
      [
        { pos: [0, 0, 0], rx: 0.10, ry: 0.12 },
        { pos: [0, -0.25, 0], rx: 0.07, ry: 0.08 },
        { pos: [0, -0.48, 0], rx: 0.05, ry: 0.055 }
      ],
      // Arched equine neck spline (+Y, -Z)
      [
        { pos: [0, 0, 0], rx: 0.18, ry: 0.26 },
        { pos: [0, 0.28, -0.22], rx: 0.14, ry: 0.20 },
        { pos: [0, 0.55, -0.44], rx: 0.10, ry: 0.14 }
      ]
    ];

    const radialSegs = 14;
    const tubularSegs = 12;

    for (const slices of testSplines) {
      const geo = buildLoftGeometry(slices, radialSegs, tubularSegs, true);
      const pos = geo.attributes.position;
      const norm = geo.attributes.normal;
      const uv = geo.attributes.uv;
      const index = geo.index;

      assert.ok(pos && norm && uv && index);
      assert.ok(index.count > 0 && index.count % 3 === 0);

      // Verify zero NaNs and normalized normals
      for (let i = 0; i < pos.count; i++) {
        assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)));
        const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
        assert.ok(Math.abs(nLen - 1.0) < 1e-3, `Normal at vertex ${i} not unit length: ${nLen}`);
        const u = uv.getX(i);
        const v = uv.getY(i);
        assert.ok(u >= -1e-5 && u <= 1.00001 && v >= -1e-5 && v <= 1.00001);
      }

      // Verify welded seam normals (j=0 and j=radialSegs must match identically)
      const stride = radialSegs + 1;
      const ringCount = pos.count / stride;
      for (let r = 0; r < ringCount; r++) {
        const i0 = r * stride;
        const i1 = i0 + radialSegs;
        assert.ok(Math.abs(norm.getX(i0) - norm.getX(i1)) < 1e-5);
        assert.ok(Math.abs(norm.getY(i0) - norm.getY(i1)) < 1e-5);
        assert.ok(Math.abs(norm.getZ(i0) - norm.getZ(i1)) < 1e-5);
      }

      // Verify outward-facing winding on mid-ring: radial vector from ring centroid dots positively with vertex normal
      const midRing = Math.floor(ringCount / 2);
      let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < radialSegs; j++) {
        const vi = midRing * stride + j;
        cx += pos.getX(vi);
        cy += pos.getY(vi);
        cz += pos.getZ(vi);
      }
      cx /= radialSegs;
      cy /= radialSegs;
      cz /= radialSegs;

      for (let j = 0; j < radialSegs; j++) {
        const vi = midRing * stride + j;
        const rx = pos.getX(vi) - cx;
        const ry = pos.getY(vi) - cy;
        const rz = pos.getZ(vi) - cz;
        const dotOut = rx * norm.getX(vi) + ry * norm.getY(vi) + rz * norm.getZ(vi);
        assert.ok(dotOut > 0, `Loft normal must point outward, got radial dot=${dotOut}`);
      }
    }
  });
});

describe('Procedural Nordic PBR Canvas Textures', () => {
  let restoreDoc;
  before(() => {
    restoreDoc = installMockDocumentCanvas();
  });
  after(() => {
    restoreDoc();
  });

  it('generates all 11 Nordic coat, leather, bark, and granite PBR textures with proper color spaces and wrapping', () => {
    const tex = createProceduralTextures(16);
    const expectedKeys = [
      'coatMap', 'coatBump', 'coatRough',
      'leatherMap', 'leatherBump',
      'spruceBark', 'spruceBump',
      'pineBark', 'birchBark',
      'graniteMap', 'graniteBump'
    ];

    for (const k of expectedKeys) {
      assert.ok(tex[k] instanceof THREE.CanvasTexture, `Missing CanvasTexture ${k}`);
      assert.equal(tex[k].wrapS, THREE.RepeatWrapping);
      assert.equal(tex[k].wrapT, THREE.RepeatWrapping);
      assert.equal(tex[k].anisotropy, 8, 'Anisotropy should clamp cleanly to max 8');
    }

    // Albedo maps must use SRGBColorSpace; scalar bump/roughness maps must stay linear (NoColorSpace)
    for (const srgbKey of ['coatMap', 'leatherMap', 'spruceBark', 'pineBark', 'birchBark', 'graniteMap']) {
      assert.equal(tex[srgbKey].colorSpace, THREE.SRGBColorSpace, `${srgbKey} must be SRGBColorSpace`);
    }
    for (const linearKey of ['coatBump', 'coatRough', 'leatherBump', 'spruceBump', 'graniteBump']) {
      assert.notEqual(tex[linearKey].colorSpace, THREE.SRGBColorSpace, `${linearKey} must stay linear`);
    }
  });
});
