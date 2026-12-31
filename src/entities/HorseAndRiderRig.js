import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../math/terrain.js';
import { buildLoftGeometry } from '../geometry/loft.js';

// Local Coordinate Space: -Z = Forward (Head), +Z = Rear (Tail), +Y = Up, +X = Right
export class HorseAndRiderRig {
  constructor(scene, textures) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);

    this.postureGroup = new THREE.Group();
    this.root.add(this.postureGroup);

    this.pelvisGroup = new THREE.Group();
    this.pelvisGroup.position.set(0, 1.13, 0);
    this.postureGroup.add(this.pelvisGroup);

    this._createMaterials(textures);
    this._buildHorseBody();
    this._buildNeckAndHead();
    this._buildFlowingTail();
    this._buildFourArticulatedLegs();
    this._buildSaddleAndBrassLantern();
    this._buildArticulatedRider();
    this._buildDynamicReins();

    this.root.traverse((obj) => {
      if (obj.isMesh && !obj.userData.noShadow) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    this.stridePhase = 0;
    this.prevPhase = 0;
    this._hoofWorldTmp = new THREE.Vector3();
    this.lanternWorldPos = new THREE.Vector3();

    // Fatal boulder/crag crash state: horse buckles at rock base while rider is thrown in a parabolic arc
    this.crashState = {
      active: false,
      crushProgress: 0,
      rollSide: 1,
      riderPos: new THREE.Vector3(),
      riderVel: new THREE.Vector3(),
      riderYaw: 0,
      riderPitch: 0,
      riderRoll: 0,
      pitchSpin: 0,
      rollSpin: 0,
      bounced: false,
      grounded: false,
      justHitGround: false
    };
  }

  triggerRockCrushAndEject({ heading = 0, preSpeed = 16, rollSide = 1 } = {}) {
    if (this.crashState.active) return;

    this.root.updateMatrixWorld(true);
    this.riderHipPivot.getWorldPosition(this.crashState.riderPos);

    // Detach rider from saddle onto scene root so rider flies forward independently of the crushed horse!
    this.scene.add(this.riderHipPivot);
    this.riderHipPivot.position.copy(this.crashState.riderPos);
    this.riderHipPivot.rotation.set(-0.28, heading, 0, 'YXZ');

    for (let s = 0; s < this.reins.length; s++) {
      this.reins[s].line.visible = false;
    }

    const launchSpeed = clamp(preSpeed * 0.72 + 4.5, 6.8, 16.5);
    const sideSign = rollSide >= 0 ? 1 : -1;
    const fwdX = -Math.sin(heading);
    const fwdZ = -Math.cos(heading);
    const rightX = Math.cos(heading);
    const rightZ = -Math.sin(heading);

    const cs = this.crashState;
    cs.active = true;
    cs.crushProgress = 0;
    cs.rollSide = sideSign;
    cs.riderVel.set(
      fwdX * launchSpeed + rightX * (sideSign * 1.35),
      5.2 + clamp(preSpeed * 0.14, 0, 3.4),
      fwdZ * launchSpeed + rightZ * (sideSign * 1.35)
    );
    cs.riderYaw = heading;
    cs.riderPitch = -0.32;
    cs.riderRoll = 0;
    cs.pitchSpin = -6.8;
    cs.rollSpin = sideSign * 3.4;
    cs.bounced = false;
    cs.grounded = false;
    cs.justHitGround = false;
  }

  resetCrashState() {
    if (this.riderHipPivot.parent !== this.saddleGroup) {
      this.saddleGroup.add(this.riderHipPivot);
    }
    this.riderHipPivot.position.set(0, 0.05, 0.04);
    this.riderHipPivot.rotation.set(0, 0, 0);
    this.riderTorso.rotation.set(0, 0, 0);
    this.riderHead.rotation.set(0, 0, 0);
    for (const arm of this.riderArms) {
      arm.shoulder.rotation.set(0, 0, 0);
      arm.elbow.rotation.set(0, 0, 0);
    }

    this.postureGroup.rotation.set(0, 0, 0);
    this.pelvisGroup.position.set(0, 1.13, 0);
    this.neckPivot.rotation.set(0, 0, 0);
    this.headPivot.rotation.set(0, 0, 0);

    for (let s = 0; s < this.reins.length; s++) {
      this.reins[s].line.visible = true;
    }

    this.crashState.active = false;
    this.crashState.crushProgress = 0;
    this.crashState.bounced = false;
    this.crashState.grounded = false;
    this.crashState.justHitGround = false;
  }

  _createMaterials(textures) {
    this.mats = {
      coat: new THREE.MeshStandardMaterial({
        map: textures.coatMap,
        bumpMap: textures.coatBump,
        bumpScale: 0.014,
        roughnessMap: textures.coatRough,
        roughness: 0.85,
        metalness: 0.04
      }),
      darkPoints: new THREE.MeshStandardMaterial({
        color: 0x1d0d07,
        bumpMap: textures.coatBump,
        bumpScale: 0.01,
        roughness: 0.36
      }),
      hoof: new THREE.MeshStandardMaterial({
        color: 0x151312,
        roughness: 0.32,
        metalness: 0.08
      }),
      hair: new THREE.MeshStandardMaterial({
        color: 0x110b08,
        roughness: 0.44,
        metalness: 0.05
      }),
      eye: new THREE.MeshStandardMaterial({
        color: 0x090707,
        roughness: 0.08,
        metalness: 0.1
      }),
      leather: new THREE.MeshStandardMaterial({
        map: textures.leatherMap,
        bumpMap: textures.leatherBump,
        bumpScale: 0.02,
        roughness: 0.76,
        metalness: 0.04
      }),
      saddleBlanket: new THREE.MeshStandardMaterial({
        color: 0x6e261c,
        roughness: 0.92
      }),
      brass: new THREE.MeshStandardMaterial({
        color: 0xd9a84e,
        roughness: 0.24,
        metalness: 0.88
      }),
      iron: new THREE.MeshStandardMaterial({
        color: 0x4d5359,
        roughness: 0.42,
        metalness: 0.82
      }),
      lanternGlass: new THREE.MeshStandardMaterial({
        color: 0xffcf82,
        emissive: new THREE.Color(0xff9b2e),
        emissiveIntensity: 0.08,
        roughness: 0.15,
        transparent: true,
        opacity: 0.92
      }),
      riderCloak: new THREE.MeshStandardMaterial({
        color: 0x222c35,
        roughness: 0.91
      }),
      riderFur: new THREE.MeshStandardMaterial({
        color: 0x4a3d33,
        bumpMap: textures.coatBump,
        bumpScale: 0.03,
        roughness: 0.94
      }),
      riderSkin: new THREE.MeshStandardMaterial({
        color: 0xd6a98c,
        roughness: 0.65
      }),
      riderTrousers: new THREE.MeshStandardMaterial({
        color: 0x2e2822,
        roughness: 0.88
      })
    };
  }

  _buildHorseBody() {
    this.rearSpinePivot = new THREE.Group();
    this.pelvisGroup.add(this.rearSpinePivot);

    const rearTorsoGeo = buildLoftGeometry([
      { pos: [0, 0.04, 0.88], rx: 0.17, ry: 0.18 },
      { pos: [0, 0.11, 0.70], rx: 0.30, ry: 0.30, offY: 0.03 },
      { pos: [0, 0.07, 0.42], rx: 0.31, ry: 0.31 },
      { pos: [0, 0.03, 0.12], rx: 0.33, ry: 0.34, offY: -0.03 },
      { pos: [0, 0.04, -0.10], rx: 0.30, ry: 0.32 }
    ], 20, 16, true);
    this.rearSpinePivot.add(new THREE.Mesh(rearTorsoGeo, this.mats.coat));

    this.frontSpinePivot = new THREE.Group();
    this.frontSpinePivot.position.set(0, 0.03, -0.05);
    this.pelvisGroup.add(this.frontSpinePivot);

    const frontTorsoGeo = buildLoftGeometry([
      { pos: [0, 0.01, 0.10], rx: 0.30, ry: 0.31 },
      { pos: [0, 0.03, -0.22], rx: 0.31, ry: 0.34, offY: 0.05 },
      { pos: [0, 0.02, -0.46], rx: 0.29, ry: 0.35, offY: 0.04 },
      { pos: [0, -0.02, -0.68], rx: 0.23, ry: 0.27 }
    ], 20, 14, true);
    this.frontSpinePivot.add(new THREE.Mesh(frontTorsoGeo, this.mats.coat));
  }

  _buildNeckAndHead() {
    this.neckPivot = new THREE.Group();
    this.neckPivot.position.set(0, 0.15, -0.55);
    this.frontSpinePivot.add(this.neckPivot);

    const neckGeo = buildLoftGeometry([
      { pos: [0, -0.06, 0.06], rx: 0.19, ry: 0.27 },
      { pos: [0, 0.15, -0.14], rx: 0.155, ry: 0.23, offY: 0.03 },
      { pos: [0, 0.38, -0.32], rx: 0.125, ry: 0.185, offY: 0.02 },
      { pos: [0, 0.56, -0.45], rx: 0.10, ry: 0.145 }
    ], 16, 14, true);
    this.neckPivot.add(new THREE.Mesh(neckGeo, this.mats.coat));

    this.maneTufts = [];
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const tuftPivot = new THREE.Group();
      tuftPivot.position.set(
        0,
        lerp(0.08, 0.58, t) + Math.sin(t * Math.PI) * 0.05,
        lerp(-0.02, -0.42, t) + 0.08
      );
      const len = lerp(0.32, 0.22, t);
      const tuftGeo = buildLoftGeometry([
        { pos: [0, 0, 0], rx: 0.022, ry: 0.055 },
        { pos: [0.04, -len * 0.45, 0.08], rx: 0.018, ry: 0.048 },
        { pos: [0.07, -len, 0.16], rx: 0.005, ry: 0.015 }
      ], 7, 7, true);
      tuftPivot.add(new THREE.Mesh(tuftGeo, this.mats.hair));
      this.neckPivot.add(tuftPivot);
      this.maneTufts.push(tuftPivot);
    }

    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.55, -0.44);
    this.neckPivot.add(this.headPivot);

    const skullGeo = buildLoftGeometry([
      { pos: [0, 0.05, 0.04], rx: 0.105, ry: 0.12 },
      { pos: [0, -0.02, -0.10], rx: 0.118, ry: 0.145, offY: -0.03 },
      { pos: [0, -0.12, -0.25], rx: 0.082, ry: 0.10 },
      { pos: [0, -0.21, -0.39], rx: 0.072, ry: 0.082 },
      { pos: [0, -0.24, -0.44], rx: 0.054, ry: 0.058 }
    ], 16, 14, true);
    this.headPivot.add(new THREE.Mesh(skullGeo, this.mats.coat));

    const muzzleGeo = new THREE.SphereGeometry(0.064, 12, 10);
    muzzleGeo.scale(0.95, 0.92, 1.15);
    const muzzleMesh = new THREE.Mesh(muzzleGeo, this.mats.darkPoints);
    muzzleMesh.position.set(0, -0.225, -0.415);
    this.headPivot.add(muzzleMesh);

    const forelockGeo = buildLoftGeometry([
      { pos: [0, 0.09, -0.02], rx: 0.026, ry: 0.02 },
      { pos: [0, 0.03, -0.13], rx: 0.022, ry: 0.014 },
      { pos: [0.01, -0.05, -0.21], rx: 0.006, ry: 0.006 }
    ], 6, 6, true);
    this.headPivot.add(new THREE.Mesh(forelockGeo, this.mats.hair));

    this.ears = [];
    const earGeo = buildLoftGeometry([
      { pos: [0, 0, 0], rx: 0.026, ry: 0.022 },
      { pos: [0, 0.085, -0.01], rx: 0.03, ry: 0.018 },
      { pos: [0, 0.165, -0.02], rx: 0.007, ry: 0.006 }
    ], 8, 7, true);
    for (const side of [-1, 1]) {
      const earPivot = new THREE.Group();
      earPivot.position.set(side * 0.072, 0.075, 0.01);
      earPivot.rotation.set(0.22, 0, -side * 0.24);
      earPivot.add(new THREE.Mesh(earGeo, this.mats.darkPoints));
      this.headPivot.add(earPivot);
      this.ears.push({ pivot: earPivot, side });

      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), this.mats.eye);
      eye.position.set(side * 0.102, 0.005, -0.125);
      this.headPivot.add(eye);
    }

    const noseband = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.011, 7, 16), this.mats.leather);
    noseband.position.set(0, -0.165, -0.32);
    noseband.rotation.x = 0.55;
    this.headPivot.add(noseband);

    const browband = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.01, 7, 16), this.mats.leather);
    browband.position.set(0, 0.03, -0.06);
    browband.rotation.x = 0.45;
    this.headPivot.add(browband);

    this.bitAnchors = [];
    for (const side of [-1, 1]) {
      const cheekStrap = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.24, 4, 6), this.mats.leather);
      cheekStrap.position.set(side * 0.095, -0.07, -0.20);
      cheekStrap.rotation.x = -0.82;
      this.headPivot.add(cheekStrap);

      const bitRing = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.005, 6, 12), this.mats.brass);
      bitRing.position.set(side * 0.078, -0.21, -0.365);
      bitRing.rotation.y = Math.PI * 0.5;
      this.headPivot.add(bitRing);
      this.bitAnchors.push(bitRing);
    }
  }

  _buildFlowingTail() {
    this.tailPivot = new THREE.Group();
    this.tailPivot.position.set(0, 0.14, 0.86);
    this.rearSpinePivot.add(this.tailPivot);

    this.tailStrands = [];
    for (let i = 0; i < 7; i++) {
      const spread = (i - 3) * 0.028;
      const strandPivot = new THREE.Group();
      const strandGeo = buildLoftGeometry([
        { pos: [0, 0, 0], rx: 0.042, ry: 0.042 },
        { pos: [spread * 0.6, -0.22, 0.20], rx: 0.056, ry: 0.048 },
        { pos: [spread * 1.1, -0.52, 0.34], rx: 0.045, ry: 0.038 },
        { pos: [spread * 1.4, -0.80, 0.44], rx: 0.014, ry: 0.014 }
      ], 8, 10, true);
      strandPivot.add(new THREE.Mesh(strandGeo, this.mats.hair));
      this.tailPivot.add(strandPivot);
      this.tailStrands.push({ pivot: strandPivot, idx: i });
    }
  }

  _buildFourArticulatedLegs() {
    const foreUpperGeo = buildLoftGeometry([
      { pos: [0, 0.04, 0], rx: 0.105, ry: 0.125 },
      { pos: [0, -0.22, 0], rx: 0.076, ry: 0.088 },
      { pos: [0, -0.45, 0], rx: 0.056, ry: 0.062 }
    ], 12, 10, true);

    const foreLowerGeo = buildLoftGeometry([
      { pos: [0, 0.02, 0], rx: 0.052, ry: 0.055 },
      { pos: [0, -0.19, 0], rx: 0.040, ry: 0.044 },
      { pos: [0, -0.37, 0], rx: 0.044, ry: 0.048 }
    ], 10, 8, true);

    const hindThighGeo = buildLoftGeometry([
      { pos: [0, 0.06, 0], rx: 0.135, ry: 0.175 },
      { pos: [0, -0.22, 0.05], rx: 0.10, ry: 0.13 },
      { pos: [0, -0.48, 0.11], rx: 0.058, ry: 0.072 }
    ], 12, 10, true);

    const hindCannonGeo = buildLoftGeometry([
      { pos: [0, 0.02, 0], rx: 0.054, ry: 0.062 },
      { pos: [0, -0.20, -0.04], rx: 0.042, ry: 0.046 },
      { pos: [0, -0.39, -0.07], rx: 0.045, ry: 0.05 }
    ], 10, 8, true);

    const pasternGeo = buildLoftGeometry([
      { pos: [0, 0.01, 0], rx: 0.042, ry: 0.044 },
      { pos: [0, -0.10, -0.035], rx: 0.038, ry: 0.04 }
    ], 9, 5, true);

    const hoofPts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.066, 0.0),
      new THREE.Vector2(0.060, 0.035),
      new THREE.Vector2(0.048, 0.088),
      new THREE.Vector2(0.001, 0.092)
    ];
    const hoofGeo = new THREE.LatheGeometry(hoofPts, 14);
    hoofGeo.translate(0, -0.185, -0.052);

    this.legs = {};

    for (const [key, side] of [['FL', -1], ['FR', 1]]) {
      const upper = new THREE.Group();
      upper.position.set(side * 0.195, -0.12, -0.49);
      upper.add(new THREE.Mesh(foreUpperGeo, this.mats.coat));

      const lower = new THREE.Group();
      lower.position.set(0, -0.45, 0);
      lower.add(new THREE.Mesh(foreLowerGeo, this.mats.darkPoints));
      upper.add(lower);

      const hoof = new THREE.Group();
      hoof.position.set(0, -0.37, 0);
      hoof.add(new THREE.Mesh(pasternGeo, this.mats.darkPoints));
      hoof.add(new THREE.Mesh(hoofGeo, this.mats.hoof));

      const contactMarker = new THREE.Object3D();
      contactMarker.position.set(0, -0.185, -0.05);
      hoof.add(contactMarker);

      lower.add(hoof);
      this.frontSpinePivot.add(upper);
      this.legs[key] = { isFore: true, side, upper, lower, hoof, contactMarker };
    }

    for (const [key, side] of [['HL', -1], ['HR', 1]]) {
      const upper = new THREE.Group();
      upper.position.set(side * 0.205, -0.07, 0.66);
      upper.add(new THREE.Mesh(hindThighGeo, this.mats.coat));

      const lower = new THREE.Group();
      lower.position.set(0, -0.48, 0.11);
      lower.add(new THREE.Mesh(hindCannonGeo, this.mats.darkPoints));
      upper.add(lower);

      const hoof = new THREE.Group();
      hoof.position.set(0, -0.39, -0.07);
      hoof.add(new THREE.Mesh(pasternGeo, this.mats.darkPoints));
      hoof.add(new THREE.Mesh(hoofGeo, this.mats.hoof));

      const contactMarker = new THREE.Object3D();
      contactMarker.position.set(0, -0.185, -0.05);
      hoof.add(contactMarker);

      lower.add(hoof);
      this.rearSpinePivot.add(upper);
      this.legs[key] = { isFore: false, side, upper, lower, hoof, contactMarker };
    }
  }

  _buildSaddleAndBrassLantern() {
    this.saddleGroup = new THREE.Group();
    this.saddleGroup.position.set(0, 0.27, -0.06);
    this.frontSpinePivot.add(this.saddleGroup);

    const blanketGeo = buildLoftGeometry([
      { pos: [0, -0.04, 0.34], rx: 0.335, ry: 0.13 },
      { pos: [0, -0.05, 0.04], rx: 0.35, ry: 0.15 },
      { pos: [0, -0.03, -0.26], rx: 0.325, ry: 0.13 }
    ], 14, 10, true);
    this.saddleGroup.add(new THREE.Mesh(blanketGeo, this.mats.saddleBlanket));

    const seatGeo = buildLoftGeometry([
      { pos: [0, 0.09, 0.28], rx: 0.20, ry: 0.065 },
      { pos: [0, 0.02, 0.06], rx: 0.22, ry: 0.055 },
      { pos: [0, 0.085, -0.20], rx: 0.16, ry: 0.075 }
    ], 14, 12, true);
    this.saddleGroup.add(new THREE.Mesh(seatGeo, this.mats.leather));

    const girth = new THREE.Mesh(new THREE.TorusGeometry(0.335, 0.024, 8, 22), this.mats.leather);
    girth.position.set(0, -0.25, -0.06);
    this.saddleGroup.add(girth);

    for (const side of [-1, 1]) {
      const flapGeo = buildLoftGeometry([
        { pos: [side * 0.23, 0.0, -0.02], rx: 0.025, ry: 0.14 },
        { pos: [side * 0.32, -0.24, -0.04], rx: 0.02, ry: 0.13 }
      ], 8, 6, true);
      this.saddleGroup.add(new THREE.Mesh(flapGeo, this.mats.leather));

      const strap = new THREE.Mesh(new THREE.CapsuleGeometry(0.01, 0.42, 4, 6), this.mats.leather);
      strap.position.set(side * 0.33, -0.26, -0.05);
      this.saddleGroup.add(strap);

      const stirrup = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.008, 6, 12), this.mats.iron);
      stirrup.position.set(side * 0.34, -0.49, -0.05);
      stirrup.rotation.y = Math.PI * 0.5;
      this.saddleGroup.add(stirrup);
    }

    const bracketGeo = buildLoftGeometry([
      { pos: [0.14, 0.08, -0.19], rx: 0.012, ry: 0.012 },
      { pos: [0.25, 0.17, -0.27], rx: 0.011, ry: 0.011 },
      { pos: [0.28, 0.15, -0.30], rx: 0.009, ry: 0.009 }
    ], 7, 8, true);
    this.saddleGroup.add(new THREE.Mesh(bracketGeo, this.mats.brass));

    this.lanternPivot = new THREE.Group();
    this.lanternPivot.position.set(0.28, 0.145, -0.30);
    this.saddleGroup.add(this.lanternPivot);

    const brassTopPts = [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.022, -0.012),
      new THREE.Vector2(0.052, -0.036),
      new THREE.Vector2(0.042, -0.048)
    ];
    this.lanternPivot.add(new THREE.Mesh(new THREE.LatheGeometry(brassTopPts, 14), this.mats.brass));

    const glassPts = [
      new THREE.Vector2(0.038, -0.046),
      new THREE.Vector2(0.045, -0.095),
      new THREE.Vector2(0.036, -0.145)
    ];
    this.lanternGlassMesh = new THREE.Mesh(new THREE.LatheGeometry(glassPts, 14), this.mats.lanternGlass);
    this.lanternGlassMesh.userData.noShadow = true;
    this.lanternPivot.add(this.lanternGlassMesh);

    const brassBasePts = [
      new THREE.Vector2(0.038, -0.144),
      new THREE.Vector2(0.046, -0.165),
      new THREE.Vector2(0.025, -0.182),
      new THREE.Vector2(0.001, -0.185)
    ];
    this.lanternPivot.add(new THREE.Mesh(new THREE.LatheGeometry(brassBasePts, 14), this.mats.brass));

    this.lanternLight = new THREE.PointLight(0xff9f38, 0.0, 28.0, 1.55);
    this.lanternLight.position.set(0.08, -0.09, -0.10);
    this.lanternPivot.add(this.lanternLight);
  }

  _buildArticulatedRider() {
    this.riderHipPivot = new THREE.Group();
    this.riderHipPivot.position.set(0, 0.05, 0.04);
    this.saddleGroup.add(this.riderHipPivot);

    const coatSkirtPts = [
      new THREE.Vector2(0.14, 0.06),
      new THREE.Vector2(0.22, -0.08),
      new THREE.Vector2(0.29, -0.26)
    ];
    const skirtGeo = new THREE.LatheGeometry(coatSkirtPts, 16);
    skirtGeo.scale(1.12, 1.0, 1.28);
    const skirtMesh = new THREE.Mesh(skirtGeo, this.mats.riderCloak);
    skirtMesh.position.set(0, 0.02, 0.05);
    this.riderHipPivot.add(skirtMesh);

    for (const side of [-1, 1]) {
      const thighGeo = buildLoftGeometry([
        { pos: [side * 0.13, 0.02, 0.02], rx: 0.078, ry: 0.085 },
        { pos: [side * 0.29, -0.17, -0.16], rx: 0.064, ry: 0.068 }
      ], 10, 7, true);
      this.riderHipPivot.add(new THREE.Mesh(thighGeo, this.mats.riderTrousers));

      const bootGeo = buildLoftGeometry([
        { pos: [side * 0.29, -0.18, -0.16], rx: 0.062, ry: 0.064 },
        { pos: [side * 0.33, -0.46, -0.05], rx: 0.048, ry: 0.052 },
        { pos: [side * 0.34, -0.52, -0.14], rx: 0.042, ry: 0.036 }
      ], 10, 8, true);
      this.riderHipPivot.add(new THREE.Mesh(bootGeo, this.mats.leather));
    }

    this.riderTorso = new THREE.Group();
    this.riderTorso.position.set(0, 0.06, 0.0);
    this.riderHipPivot.add(this.riderTorso);

    const torsoGeo = buildLoftGeometry([
      { pos: [0, 0.0, 0.02], rx: 0.145, ry: 0.12 },
      { pos: [0, 0.24, 0.0], rx: 0.175, ry: 0.135 },
      { pos: [0, 0.46, -0.02], rx: 0.20, ry: 0.13 }
    ], 14, 10, true);
    this.riderTorso.add(new THREE.Mesh(torsoGeo, this.mats.riderCloak));

    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.02, 7, 16), this.mats.leather);
    belt.position.set(0, 0.05, 0.02);
    belt.rotation.x = Math.PI * 0.5;
    this.riderTorso.add(belt);

    const mantleGeo = buildLoftGeometry([
      { pos: [0, 0.40, 0.05], rx: 0.235, ry: 0.165 },
      { pos: [0, 0.49, -0.02], rx: 0.165, ry: 0.135 }
    ], 14, 6, true);
    this.riderTorso.add(new THREE.Mesh(mantleGeo, this.mats.riderFur));

    this.riderHead = new THREE.Group();
    this.riderHead.position.set(0, 0.51, -0.03);
    this.riderTorso.add(this.riderHead);

    const faceMesh = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 12), this.mats.riderSkin);
    faceMesh.position.set(0, 0.08, -0.02);
    this.riderHead.add(faceMesh);

    const hoodGeo = buildLoftGeometry([
      { pos: [0, 0.08, -0.07], rx: 0.115, ry: 0.125 },
      { pos: [0, 0.10, 0.03], rx: 0.122, ry: 0.132 },
      { pos: [0, 0.05, 0.16], rx: 0.075, ry: 0.08 },
      { pos: [0, -0.02, 0.26], rx: 0.022, ry: 0.024 }
    ], 12, 9, true);
    this.riderHead.add(new THREE.Mesh(hoodGeo, this.mats.riderCloak));

    this.riderHands = [];
    this.riderArms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.195, 0.43, -0.02);
      this.riderTorso.add(shoulder);

      const upperArmGeo = buildLoftGeometry([
        { pos: [0, 0, 0], rx: 0.056, ry: 0.056 },
        { pos: [side * 0.02, -0.22, -0.10], rx: 0.046, ry: 0.046 }
      ], 9, 6, true);
      shoulder.add(new THREE.Mesh(upperArmGeo, this.mats.riderCloak));

      const elbow = new THREE.Group();
      elbow.position.set(side * 0.02, -0.22, -0.10);
      shoulder.add(elbow);

      const forearmGeo = buildLoftGeometry([
        { pos: [0, 0, 0], rx: 0.045, ry: 0.045 },
        { pos: [-side * 0.08, -0.05, -0.22], rx: 0.036, ry: 0.036 }
      ], 9, 6, true);
      elbow.add(new THREE.Mesh(forearmGeo, this.mats.riderCloak));

      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 8), this.mats.leather);
      glove.position.set(-side * 0.085, -0.055, -0.23);
      elbow.add(glove);

      this.riderArms.push({ shoulder, elbow, side });
      this.riderHands.push(glove);
    }
  }

  _buildDynamicReins() {
    this.reins = [];
    for (let s = 0; s < 2; s++) {
      const segs = 10;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((segs + 1) * 3), 3));
      const mat = new THREE.LineBasicMaterial({ color: 0x22140c });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.root.add(line);
      this.reins.push({ line, geo, segs });
    }
    this._pBit = new THREE.Vector3();
    this._pHand = new THREE.Vector3();
    this._offsets = { HL: 0, HR: 0, FL: 0, FR: 0 };
    this._legKeys = ['HL', 'HR', 'FL', 'FR'];
    this._contactsOut = [];
    this._contactPool = [
      { key: 'HL', isLead: false, worldPos: new THREE.Vector3() },
      { key: 'HR', isLead: false, worldPos: new THREE.Vector3() },
      { key: 'FL', isLead: false, worldPos: new THREE.Vector3() },
      { key: 'FR', isLead: true, worldPos: new THREE.Vector3() }
    ];
  }

  _updateReins(elapsed, speedRatio) {
    for (let s = 0; s < 2; s++) {
      this.bitAnchors[s].getWorldPosition(this._pBit);
      this.riderHands[s].getWorldPosition(this._pHand);
      this.root.worldToLocal(this._pBit);
      this.root.worldToLocal(this._pHand);

      const pos = this.reins[s].geo.attributes.position;
      const segs = this.reins[s].segs;
      const sag = 0.07 + 0.04 * Math.sin(elapsed * 14.0 + s) * speedRatio;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const x = lerp(this._pBit.x, this._pHand.x, t);
        const y = lerp(this._pBit.y, this._pHand.y, t) - Math.sin(t * Math.PI) * sag;
        const z = lerp(this._pBit.z, this._pHand.z, t);
        pos.setXYZ(i, x, y, z);
      }
      pos.needsUpdate = true;
    }
  }

  update(dt, elapsed, state, nightLightFactor) {
    const {
      x, y, z, heading, speed, maxSprintSpeed,
      turnRate, isAirborne, airVelY, terrainPitch, stumbleShock, isSprinting,
      crosswind = 0
    } = state;

    this.root.position.set(x, y, z);
    this.root.rotation.y = heading;

    const hoofContacts = this._contactsOut;
    hoofContacts.length = 0;

    // Fatal Rock Crush & Rider Thrown-Off Ragdoll Simulation
    if (this.crashState.active) {
      const cs = this.crashState;
      cs.justHitGround = false;
      cs.crushProgress = Math.min(1.0, cs.crushProgress + dt * 4.4);
      const cp = smoothstep(0, 1, cs.crushProgress);

      // 1. Horse crumples down onto its knees & flank at the base of the boulder
      this.pelvisGroup.position.y = lerp(1.12, 0.44, cp);
      this.postureGroup.rotation.z = lerp(this.postureGroup.rotation.z, cs.rollSide * 1.18, Math.min(1, dt * 10));
      this.postureGroup.rotation.x = lerp(this.postureGroup.rotation.x, terrainPitch - 0.42 * cp, Math.min(1, dt * 12));
      this.rearSpinePivot.rotation.x = 0.16 * cp;
      this.frontSpinePivot.rotation.x = -0.24 * cp;
      this.neckPivot.rotation.x = lerp(this.neckPivot.rotation.x, 0.34, Math.min(1, dt * 9));
      this.neckPivot.rotation.z = lerp(this.neckPivot.rotation.z, cs.rollSide * 0.32, Math.min(1, dt * 9));

      for (let kIdx = 0; kIdx < 4; kIdx++) {
        const leg = this.legs[this._legKeys[kIdx]];
        if (leg.isFore) {
          leg.upper.rotation.x = lerp(leg.upper.rotation.x, 1.12, cp);
          leg.lower.rotation.x = lerp(leg.lower.rotation.x, -1.85, cp);
          leg.hoof.rotation.x = -0.45 * cp;
        } else {
          leg.upper.rotation.x = lerp(leg.upper.rotation.x, -0.78, cp);
          leg.lower.rotation.x = lerp(leg.lower.rotation.x, 1.32, cp);
          leg.hoof.rotation.x = -0.35 * cp;
        }
      }

      // 2. Thrown rider flies forward in a ballistic parabolic arc, tumbles, bounces once, and skids to rest
      if (!cs.grounded) {
        cs.riderVel.y -= 19.6 * dt;
        cs.riderPos.addScaledVector(cs.riderVel, dt);

        const groundAtRider =
          (typeof state.getGroundY === 'function' ? state.getGroundY(cs.riderPos.x, cs.riderPos.z) : y) + 0.25;

        if (cs.riderPos.y <= groundAtRider) {
          cs.riderPos.y = groundAtRider;
          if (!cs.bounced) {
            cs.bounced = true;
            cs.justHitGround = true;
            cs.riderVel.y = Math.min(2.7, Math.abs(cs.riderVel.y) * 0.28);
            cs.riderVel.x *= 0.46;
            cs.riderVel.z *= 0.46;
            cs.pitchSpin *= 0.35;
            cs.rollSpin *= 0.4;
          } else {
            cs.riderVel.y = 0;
            const skidDecay = Math.max(0, 1.0 - dt * 6.8);
            cs.riderVel.x *= skidDecay;
            cs.riderVel.z *= skidDecay;
            cs.pitchSpin *= Math.max(0, 1.0 - dt * 9.0);
            cs.rollSpin *= Math.max(0, 1.0 - dt * 9.0);
            cs.riderPitch = lerp(cs.riderPitch, -Math.PI * 0.47, Math.min(1, dt * 6.5));
            if (cs.riderVel.x * cs.riderVel.x + cs.riderVel.z * cs.riderVel.z < 0.015) {
              cs.grounded = true;
            }
          }
        }

        cs.riderPitch += cs.pitchSpin * dt;
        cs.riderRoll += cs.rollSpin * dt;
      }

      this.riderHipPivot.position.copy(cs.riderPos);
      this.riderHipPivot.rotation.set(cs.riderPitch, cs.riderYaw, cs.riderRoll, 'YXZ');

      const flail = cs.bounced ? 0.35 : 1.0;
      this.riderTorso.rotation.x = -0.25 * flail;
      for (const arm of this.riderArms) {
        arm.shoulder.rotation.x = lerp(arm.shoulder.rotation.x, -1.25 * flail, Math.min(1, dt * 12));
        arm.shoulder.rotation.z = lerp(arm.shoulder.rotation.z, arm.side * 0.82 * flail, Math.min(1, dt * 12));
        arm.elbow.rotation.x = -0.35 * flail;
      }

      const flicker = 0.86 + 0.10 * Math.sin(elapsed * 17.3) + 0.06 * Math.sin(elapsed * 31.7 + 1.4);
      const lanternPower = nightLightFactor * flicker;
      this.lanternLight.intensity = lanternPower * 4.8;
      this.mats.lanternGlass.emissiveIntensity = 0.06 + lanternPower * 4.2;
      this.root.updateMatrixWorld(true);
      this.lanternGlassMesh.getWorldPosition(this.lanternWorldPos);

      return hoofContacts;
    }

    const speedNorm = clamp(speed / 21.0, 0, 1.35);
    const gaitWeight = smoothstep(0.4, 3.2, speed);

    const strideFreq = speed < 0.4 ? 0 : 1.15 + Math.pow(speed / maxSprintSpeed, 0.72) * 2.05;
    this.prevPhase = this.stridePhase;
    if (!isAirborne) {
      this.stridePhase = (this.stridePhase + dt * strideFreq) % 1.0;
    }

    const gallopBlend = smoothstep(7.5, 13.5, speed);
    const offsets = this._offsets;
    offsets.HL = lerp(0.00, 0.04, gallopBlend);
    offsets.HR = lerp(0.50, 0.19, gallopBlend);
    offsets.FL = lerp(0.52, 0.41, gallopBlend);
    offsets.FR = lerp(0.02, 0.55, gallopBlend);

    const p = this.stridePhase;
    const twoPi = Math.PI * 2.0;

    const gallopWave = Math.sin((p - 0.25) * twoPi);
    const trotWave = Math.sin(p * twoPi * 2.0);
    const vertBounce = isAirborne
      ? 0.04
      : gaitWeight * lerp(trotWave * 0.038, gallopWave * 0.075, gallopBlend);

    const bodyPitchOsc = isAirborne
      ? clamp(airVelY * 0.042, -0.26, 0.32)
      : gaitWeight * lerp(0, Math.cos((p - 0.18) * twoPi) * 0.085, gallopBlend);

    const targetRoll = clamp(turnRate * speed * 0.017, -0.29, 0.29);
    this.postureGroup.rotation.z = lerp(this.postureGroup.rotation.z, -targetRoll, Math.min(1, dt * 8.5));
    this.postureGroup.rotation.x = lerp(
      this.postureGroup.rotation.x,
      terrainPitch + bodyPitchOsc - stumbleShock * 0.22,
      Math.min(1, dt * 11.0)
    );

    this.pelvisGroup.position.y = 1.12 + vertBounce;

    const spineFlex = isAirborne
      ? clamp(-airVelY * 0.02, -0.1, 0.12)
      : gaitWeight * Math.sin((p - 0.08) * twoPi) * (0.03 + 0.065 * gallopBlend);
    this.rearSpinePivot.rotation.x = -spineFlex * 0.55;
    this.frontSpinePivot.rotation.x = spineFlex * 0.75;

    const baseNeckPitch = lerp(0.12, 0.42, clamp(speedNorm, 0, 1.15));
    const neckBob = isAirborne
      ? -0.12
      : gaitWeight * Math.sin((p - 0.36) * twoPi) * (0.04 + 0.11 * gallopBlend) + Math.sin(elapsed * 1.9) * 0.02;
    this.neckPivot.rotation.x = -(baseNeckPitch * 0.55) + neckBob;
    this.neckPivot.rotation.y = clamp(turnRate * 0.18, -0.28, 0.28);

    this.headPivot.rotation.x = baseNeckPitch * 0.36 - neckBob * 0.65;
    this.headPivot.rotation.y = clamp(turnRate * 0.14, -0.22, 0.22);

    const earPin = isSprinting ? -0.38 : lerp(0.18, -0.12, clamp(speedNorm, 0, 1));
    for (const ear of this.ears) {
      ear.pivot.rotation.x = earPin + Math.sin(elapsed * 3.1 + ear.side) * 0.05;
    }

    for (let i = 0; i < this.maneTufts.length; i++) {
      const tuft = this.maneTufts[i];
      const wave = Math.sin(elapsed * (6.0 + speed * 0.55) - i * 0.65);
      tuft.rotation.z =
        0.25 +
        clamp(speedNorm, 0, 1.2) * 0.55 +
        wave * (0.06 + speedNorm * 0.18) +
        targetRoll * 0.6 +
        crosswind * 0.36;
      tuft.rotation.x = clamp(speedNorm, 0, 1.2) * 0.32 + wave * 0.09;
    }

    const tailLift = lerp(0.22, 1.18, clamp(speedNorm, 0, 1.15)) + Math.max(0, vertBounce) * 1.4;
    this.tailPivot.rotation.x = -tailLift;
    this.tailPivot.rotation.y = -clamp(turnRate * 0.25, -0.35, 0.35) + crosswind * 0.28;
    for (const st of this.tailStrands) {
      const w = Math.sin(elapsed * (5.5 + speed * 0.65) - st.idx * 0.55);
      st.pivot.rotation.x = w * (0.04 + speedNorm * 0.14);
      st.pivot.rotation.z = Math.cos(elapsed * (4.8 + speed * 0.5) + st.idx * 0.9) * (0.03 + speedNorm * 0.11);
    }

    const swingAmp = lerp(0.28, 0.82, clamp(speedNorm, 0, 1.25)) * gaitWeight;

    for (let kIdx = 0; kIdx < 4; kIdx++) {
      const key = this._legKeys[kIdx];
      const leg = this.legs[key];
      const off = offsets[key];
      const localP = ((p - off) % 1.0 + 1.0) % 1.0;

      if (isAirborne) {
        const jumpPhase = clamp(airVelY * 0.12, -1, 1);
        if (leg.isFore) {
          leg.upper.rotation.x = 0.68 + jumpPhase * 0.25;
          leg.lower.rotation.x = -1.25 - Math.max(0, jumpPhase) * 0.35;
          leg.hoof.rotation.x = -0.45;
        } else {
          leg.upper.rotation.x = -0.52 + jumpPhase * 0.28;
          leg.lower.rotation.x = 0.72 * (1 - Math.max(0, jumpPhase));
          leg.hoof.rotation.x = -0.35;
        }
        continue;
      }

      const stanceEnd = lerp(0.46, 0.34, gallopBlend);
      let hipAngle = 0;
      let jointFlex = 0;
      let hoofAngle = 0;

      if (gaitWeight < 0.03) {
        hipAngle = leg.isFore ? 0.02 : -0.03;
      } else if (localP < stanceEnd) {
        const u = localP / stanceEnd;
        hipAngle = lerp(0.85, -0.95, u) * swingAmp;
        const load = Math.sin(u * Math.PI);
        jointFlex = load * 0.08;
        hoofAngle = load * 0.24 * gaitWeight;
      } else {
        const u = (localP - stanceEnd) / (1.0 - stanceEnd);
        const s = 0.5 - 0.5 * Math.cos(u * Math.PI);
        hipAngle = lerp(-0.95, 0.85, s) * swingAmp;
        jointFlex = Math.pow(Math.sin(u * Math.PI), 0.85) * (0.65 + 0.72 * clamp(speedNorm, 0, 1.2)) * gaitWeight;
        hoofAngle = -jointFlex * 0.45;
      }

      if (leg.isFore) {
        leg.upper.rotation.x = hipAngle;
        leg.lower.rotation.x = -jointFlex;
        leg.hoof.rotation.x = hoofAngle;
      } else {
        leg.upper.rotation.x = hipAngle * 0.92;
        leg.lower.rotation.x = jointFlex * 0.88;
        leg.hoof.rotation.x = -jointFlex * 0.55 + hoofAngle * 0.5;
      }

      if (speed > 0.8 && strideFreq > 0) {
        const prevLocal = ((this.prevPhase - off) % 1.0 + 1.0) % 1.0;
        const strikePoint = 0.03;
        const crossed = prevLocal <= localP
          ? prevLocal < strikePoint && localP >= strikePoint
          : prevLocal < strikePoint || localP >= strikePoint;

        if (crossed) {
          this.root.updateMatrixWorld(true);
          const slotContact = this._contactPool[kIdx];
          leg.contactMarker.getWorldPosition(slotContact.worldPos);
          hoofContacts.push(slotContact);
        }
      }
    }

    const forwardCrouch = lerp(0.08, 0.46, clamp(speedNorm, 0, 1.2)) + (isAirborne ? 0.24 : 0);
    const seatRise = lerp(0.0, 0.09, gallopBlend) + (isAirborne ? 0.07 : 0) - vertBounce * 0.35;
    this.riderHipPivot.position.y = 0.05 + seatRise;
    this.riderTorso.rotation.x = -forwardCrouch - bodyPitchOsc * 0.35;
    this.riderTorso.rotation.z = targetRoll * 0.32;
    this.riderTorso.rotation.y = clamp(turnRate * 0.16, -0.24, 0.24);
    this.riderHead.rotation.x = forwardCrouch * 0.72;
    this.riderHead.rotation.y = clamp(turnRate * 0.22, -0.3, 0.3);

    for (const arm of this.riderArms) {
      arm.shoulder.rotation.x = forwardCrouch * 0.55 + neckBob * 0.35;
      arm.elbow.rotation.x = 0.12 - neckBob * 0.25;
    }

    const swingX = Math.sin(elapsed * 9.5) * 0.05 * speedNorm - bodyPitchOsc * 0.6;
    const swingZ =
      clamp(turnRate * speed * 0.025 + crosswind * 0.26, -0.44, 0.44) +
      Math.cos(elapsed * 7.3) * 0.04 * speedNorm;
    this.lanternPivot.rotation.x = lerp(this.lanternPivot.rotation.x, swingX, Math.min(1, dt * 10));
    this.lanternPivot.rotation.z = lerp(this.lanternPivot.rotation.z, swingZ, Math.min(1, dt * 10));

    const flicker = 0.86 + 0.10 * Math.sin(elapsed * 17.3) + 0.06 * Math.sin(elapsed * 31.7 + 1.4);
    const lanternPower = nightLightFactor * flicker;
    this.lanternLight.intensity = lanternPower * 4.8;
    this.mats.lanternGlass.emissiveIntensity = 0.06 + lanternPower * 4.2;

    this.root.updateMatrixWorld(true);
    this.lanternGlassMesh.getWorldPosition(this.lanternWorldPos);
    this._updateReins(elapsed, clamp(speedNorm, 0, 1));

    return hoofContacts;
  }
}
