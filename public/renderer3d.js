/**
 * GRAND THEFT BICYCLE - 3D Renderer (Three.js)
 * Third-person GTA-style chase camera & low-poly 3D world
 * Designed for 60fps performance: shared geometries/materials, blob shadows, fog culling.
 */

(function () {
  class Renderer3D {
    constructor(canvas) {
      this.canvas = canvas;
      this.initialized = false;

      // Camera orbit state (radians)
      this.camYawOffset = 0;      // offset from player's back
      this.camPitch = 0.34;       // vertical angle (rad)
      this.camDistance = 125;     // zoom distance
      this.isDragging = false;
      this.lastMouseX = 0;
      this.lastMouseY = 0;
      this.currentCamPos = new THREE.Vector3();
      this.currentLookAt = new THREE.Vector3();
      this.camReady = false;

      // Entity mesh maps (WeakMap-like via Map for easy cleanup)
      this.bikeMeshes = new Map();
      this.pedMeshes = new Map();
      this.policeMeshes = new Map();
      this.remotePlayerMeshes = new Map();
      this.particleMeshes = [];
      this.chopShopBeacon = null;
      this.chopShopRing = null;
      this.playerMesh = null;
      this.pedalPhase = 0;
      this.prevPlayerAngle = null;
      this.bikeLean = 0;

      // Shared geometries & materials cache
      this.geo = {};
      this.matCache = new Map();
    }

    init(worldWidth, worldHeight) {
      if (this.initialized) return;

      this.worldWidth = worldWidth;
      this.worldHeight = worldHeight;

      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance'
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.renderer.outputEncoding = THREE.sRGBEncoding;

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x0b101b);
      this.scene.fog = new THREE.Fog(0x0b101b, 450, 2200);

      this.camera = new THREE.PerspectiveCamera(
        60,
        window.innerWidth / window.innerHeight,
        1,
        2600
      );

      // Lighting (lightweight hemisphere + directional, no heavy shadow maps)
      const hemi = new THREE.HemisphereLight(0x9ec5ff, 0x1b2230, 0.85);
      this.scene.add(hemi);

      const dir = new THREE.DirectionalLight(0xfff1d6, 0.9);
      dir.position.set(800, 1400, 600);
      this.scene.add(dir);

      const rim = new THREE.DirectionalLight(0x4fc3f7, 0.35);
      rim.position.set(-700, 500, -800);
      this.scene.add(rim);

      this.initSharedAssets();
      this.initPlayerMesh();
      this.initMouseControls();

      this.initialized = true;
    }

    initSharedAssets() {
      this.geo.wheel = new THREE.CylinderGeometry(7, 7, 2.5, 12);
      this.geo.wheel.rotateX(Math.PI / 2);
      this.geo.spoke = new THREE.BoxGeometry(11.5, 1.4, 2.8);

      this.geo.bikeFrame = new THREE.BoxGeometry(22, 3, 2.5);
      this.geo.bikeSeatPost = new THREE.BoxGeometry(2.5, 9, 2.5);
      this.geo.bikeHandlebar = new THREE.BoxGeometry(2.5, 2.5, 13);
      this.geo.bikeStem = new THREE.BoxGeometry(2.5, 10, 2.5);
      this.geo.deliveryBox = new THREE.BoxGeometry(10, 10, 12);
      this.geo.lockRing = new THREE.TorusGeometry(13, 1.2, 6, 18);
      this.geo.lockRing.rotateX(Math.PI / 2);

      this.geo.blobShadow = new THREE.CircleGeometry(13, 14);
      this.geo.blobShadow.rotateX(-Math.PI / 2);

      this.geo.head = new THREE.BoxGeometry(7, 7, 7);
      this.geo.torso = new THREE.BoxGeometry(7, 10, 10);
      this.geo.limb = new THREE.BoxGeometry(3.2, 9, 3.2);

      this.geo.carBody = new THREE.BoxGeometry(44, 10, 22);
      this.geo.carCabin = new THREE.BoxGeometry(22, 8, 19);
      this.geo.carWheel = new THREE.CylinderGeometry(5, 5, 3, 10);
      this.geo.carWheel.rotateX(Math.PI / 2);
      this.geo.lightBar = new THREE.BoxGeometry(4, 2.5, 8);

      this.geo.particle = new THREE.BoxGeometry(3.5, 3.5, 3.5);
    }

    getMat(color, opts = {}) {
      const key = `${color}_${opts.emissive || 0}_${opts.opacity ?? 1}_${opts.basic ? 1 : 0}`;
      if (this.matCache.has(key)) return this.matCache.get(key);

      let mat;
      if (opts.basic) {
        mat = new THREE.MeshBasicMaterial({
          color,
          transparent: opts.opacity !== undefined && opts.opacity < 1,
          opacity: opts.opacity ?? 1,
          side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide
        });
      } else {
        mat = new THREE.MeshLambertMaterial({
          color,
          emissive: opts.emissive || 0x000000,
          transparent: opts.opacity !== undefined && opts.opacity < 1,
          opacity: opts.opacity ?? 1
        });
      }
      this.matCache.set(key, mat);
      return mat;
    }

    initMouseControls() {
      this.canvas.addEventListener('mousedown', (e) => {
        this.isDragging = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      });

      window.addEventListener('mouseup', () => {
        this.isDragging = false;
      });

      window.addEventListener('mousemove', (e) => {
        if (!this.isDragging) return;
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;

        this.camYawOffset -= dx * 0.0065;
        this.camPitch = Math.max(0.12, Math.min(1.05, this.camPitch + dy * 0.005));
      });

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.camDistance = Math.max(55, Math.min(260, this.camDistance + e.deltaY * 0.12));
      }, { passive: false });
    }

    resize(w, h) {
      if (!this.initialized) return;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h, false);
    }

    createTextSprite(text, bgColor = 'rgba(10, 15, 28, 0.82)', textColor = '#ffffff') {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 96;
      const g = c.getContext('2d');
      g.fillStyle = bgColor;
      g.fillRect(8, 12, 496, 72);
      g.strokeStyle = '#00e5ff';
      g.lineWidth = 4;
      g.strokeRect(8, 12, 496, 72);

      g.fillStyle = textColor;
      g.font = 'bold 28px "Noto Sans KR", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 256, 48);

      const tex = new THREE.CanvasTexture(c);
      tex.encoding = THREE.sRGBEncoding;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(170, 32, 1);
      return sprite;
    }

    buildWorld(state, fixedSpawns) {
      if (!this.initialized) return;

      // Clear previous static world group if re-initialized
      if (this.worldGroup) {
        this.scene.remove(this.worldGroup);
      }
      this.worldGroup = new THREE.Group();
      this.scene.add(this.worldGroup);

      // 1. Ground plane
      const groundGeo = new THREE.PlaneGeometry(this.worldWidth, this.worldHeight);
      groundGeo.rotateX(-Math.PI / 2);
      const ground = new THREE.Mesh(groundGeo, this.getMat(0x161b24));
      ground.position.set(this.worldWidth / 2, -0.5, this.worldHeight / 2);
      this.worldGroup.add(ground);

      // Subtle city grid lines on ground
      const grid = new THREE.GridHelper(this.worldWidth, 60, 0x222c3c, 0x1c2432);
      grid.position.set(this.worldWidth / 2, -0.2, this.worldHeight / 2);
      this.worldGroup.add(grid);

      // 2. Roads
      const roadMat = this.getMat(0x10141c);
      const lineMat = this.getMat(0xffeb3b, { basic: true });
      state.roads.forEach(r => {
        const geo = new THREE.PlaneGeometry(r.w, r.h);
        geo.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geo, roadMat);
        mesh.position.set(r.x + r.w / 2, 0.1, r.y + r.h / 2);
        this.worldGroup.add(mesh);

        // Dashed yellow centerlines
        const length = r.isVertical ? r.h : r.w;
        const step = 64;
        for (let d = 20; d < length; d += step) {
          const dashGeo = new THREE.PlaneGeometry(r.isVertical ? 3 : 28, r.isVertical ? 28 : 3);
          dashGeo.rotateX(-Math.PI / 2);
          const dash = new THREE.Mesh(dashGeo, lineMat);
          if (r.isVertical) {
            dash.position.set(r.x + r.w / 2, 0.25, r.y + d);
          } else {
            dash.position.set(r.x + d, 0.25, r.y + r.h / 2);
          }
          this.worldGroup.add(dash);
        }
      });

      // 3. Narrow Alleys (Bike-only escape routes)
      const alleyMat = this.getMat(0x22333b);
      const alleyBorderMat = this.getMat(0x00e5ff, { basic: true, opacity: 0.65 });
      state.alleys.forEach(a => {
        const geo = new THREE.PlaneGeometry(a.w, a.h);
        geo.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geo, alleyMat);
        mesh.position.set(a.x + a.w / 2, 0.2, a.y + a.h / 2);
        this.worldGroup.add(mesh);

        // Glowing cyan edge strips so player spots bike alleys easily in 3D
        const isHoriz = a.w > a.h;
        const stripGeo = new THREE.PlaneGeometry(isHoriz ? a.w : 3, isHoriz ? 3 : a.h);
        stripGeo.rotateX(-Math.PI / 2);
        const s1 = new THREE.Mesh(stripGeo, alleyBorderMat);
        const s2 = new THREE.Mesh(stripGeo, alleyBorderMat);
        if (isHoriz) {
          s1.position.set(a.x + a.w / 2, 0.35, a.y + 2);
          s2.position.set(a.x + a.w / 2, 0.35, a.y + a.h - 2);
        } else {
          s1.position.set(a.x + 2, 0.35, a.y + a.h / 2);
          s2.position.set(a.x + a.w - 2, 0.35, a.y + a.h / 2);
        }
        this.worldGroup.add(s1, s2);
      });

      // 4. Buildings & Parks
      state.buildings.forEach(b => {
        if (b.type === 'park') {
          const parkGeo = new THREE.PlaneGeometry(b.w, b.h);
          parkGeo.rotateX(-Math.PI / 2);
          const park = new THREE.Mesh(parkGeo, this.getMat(0x1b5e20));
          park.position.set(b.x + b.w / 2, 0.25, b.y + b.h / 2);
          this.worldGroup.add(park);

          // Bike expressway
          const pathGeo = new THREE.PlaneGeometry(b.w, 38);
          pathGeo.rotateX(-Math.PI / 2);
          const path = new THREE.Mesh(pathGeo, this.getMat(0x2e7d32));
          path.position.set(b.x + b.w / 2, 0.4, b.y + b.h / 2);
          this.worldGroup.add(path);

          // Simple low-poly trees along park
          const trunkGeo = new THREE.CylinderGeometry(3, 4, 18, 6);
          const crownGeo = new THREE.ConeGeometry(16, 36, 7);
          const trunkMat = this.getMat(0x4e342e);
          const crownMat = this.getMat(0x388e3c);
          for (let tx = b.x + 80; tx < b.x + b.w - 80; tx += 220) {
            for (const tz of [b.y + 70, b.y + b.h - 70]) {
              const trunk = new THREE.Mesh(trunkGeo, trunkMat);
              trunk.position.set(tx, 9, tz);
              const crown = new THREE.Mesh(crownGeo, crownMat);
              crown.position.set(tx, 30, tz);
              this.worldGroup.add(trunk, crown);
            }
          }

          const label = this.createTextSprite(b.label, 'rgba(20, 60, 25, 0.85)', '#b9f6ca');
          label.position.set(b.x + b.w / 2, 65, b.y + b.h / 2);
          this.worldGroup.add(label);
        } else {
          let height = 95;
          if (b.type === 'luxury' || b.type === 'commercial') height = 165;
          else if (b.type === 'police') height = 120;
          else if (b.type === 'station') height = 85;
          else if (b.type === 'safehouse') height = 65;
          else if (b.type === 'industrial') height = 70;

          const bGeo = new THREE.BoxGeometry(b.w, height, b.h);
          const bMesh = new THREE.Mesh(bGeo, this.getMat(b.color));
          bMesh.position.set(b.x + b.w / 2, height / 2, b.y + b.h / 2);
          this.worldGroup.add(bMesh);

          // Rooftop rim / neon accent
          const rimGeo = new THREE.BoxGeometry(b.w + 6, 4, b.h + 6);
          const rimColor = b.type === 'police' ? 0x2979ff : (b.type === 'safehouse' ? 0x00e676 : 0x101419);
          const rimMesh = new THREE.Mesh(rimGeo, this.getMat(rimColor, { emissive: b.type === 'police' ? 0x0d47a1 : 0x000000 }));
          rimMesh.position.set(b.x + b.w / 2, height + 2, b.y + b.h / 2);
          this.worldGroup.add(rimMesh);

          // Landmark floating sign
          const label = this.createTextSprite(b.label);
          label.position.set(b.x + b.w / 2, height + 36, b.y + b.h / 2);
          this.worldGroup.add(label);
        }
      });

      // 5. Chop Shop Zone (6200, 1100)
      const cs = fixedSpawns.CHOP_SHOP;
      const csFloorGeo = new THREE.PlaneGeometry(cs.w, cs.h);
      csFloorGeo.rotateX(-Math.PI / 2);
      const csFloor = new THREE.Mesh(csFloorGeo, this.getMat(0x263238));
      csFloor.position.set(cs.x + cs.w / 2, 0.35, cs.y + cs.h / 2);
      this.worldGroup.add(csFloor);

      const ringGeo = new THREE.RingGeometry(85, 100, 28);
      ringGeo.rotateX(-Math.PI / 2);
      this.chopShopRing = new THREE.Mesh(ringGeo, this.getMat(0x00e5ff, { basic: true, doubleSide: true }));
      this.chopShopRing.position.set(cs.x + cs.w / 2, 0.6, cs.y + cs.h / 2);
      this.worldGroup.add(this.chopShopRing);

      const csLabel = this.createTextSprite('🏴‍☠️ 장물아비 CHOP SHOP (매각)', 'rgba(25, 10, 35, 0.9)', '#ffea00');
      csLabel.position.set(cs.x + cs.w / 2, 70, cs.y + cs.h / 2);
      this.worldGroup.add(csLabel);

      // 6. World boundary walls (visual cue at 0 & 7200)
      const wallMat = this.getMat(0x0f172a);
      const wallH = 40;
      const borders = [
        { x: this.worldWidth / 2, z: -10, w: this.worldWidth, d: 20 },
        { x: this.worldWidth / 2, z: this.worldHeight + 10, w: this.worldWidth, d: 20 },
        { x: -10, z: this.worldHeight / 2, w: 20, d: this.worldHeight },
        { x: this.worldWidth + 10, z: this.worldHeight / 2, w: 20, d: this.worldHeight }
      ];
      borders.forEach(w => {
        const wg = new THREE.BoxGeometry(w.w, wallH, w.d);
        const wm = new THREE.Mesh(wg, wallMat);
        wm.position.set(w.x, wallH / 2, w.z);
        this.worldGroup.add(wm);
      });
    }

    createBikeMesh(stats, isLocked = false) {
      const group = new THREE.Group();

      const wheelMat = this.getMat(0x111111);
      const spokeMat = this.getMat(0xd1d5db);

      const backWheel = new THREE.Mesh(this.geo.wheel, wheelMat);
      backWheel.position.set(-11, 7, 0);
      backWheel.add(new THREE.Mesh(this.geo.spoke, spokeMat));

      const handleGroup = new THREE.Group();
      handleGroup.position.set(10, 0, 0);

      const frontWheel = new THREE.Mesh(this.geo.wheel, wheelMat);
      frontWheel.position.set(1, 7, 0);
      frontWheel.add(new THREE.Mesh(this.geo.spoke, spokeMat));

      const frameMat = this.getMat(stats.color);
      const frame = new THREE.Mesh(this.geo.bikeFrame, frameMat);
      frame.position.set(0, 12, 0);

      const seatPost = new THREE.Mesh(this.geo.bikeSeatPost, frameMat);
      seatPost.position.set(-6, 15, 0);

      const accentMat = this.getMat(stats.accentColor);
      const stem = new THREE.Mesh(this.geo.bikeStem, accentMat);
      stem.position.set(-1, 16, 0);
      const handlebar = new THREE.Mesh(this.geo.bikeHandlebar, accentMat);
      handlebar.position.set(-1, 21, 0);

      handleGroup.add(frontWheel, stem, handlebar);
      group.add(backWheel, frame, seatPost, handleGroup);
      group.userData.wheels = [backWheel, frontWheel];
      group.userData.handleGroup = handleGroup;

      if (stats.hasDeliveryBox) {
        const box = new THREE.Mesh(this.geo.deliveryBox, this.getMat(0x26c6da));
        box.position.set(-13, 19, 0);
        group.add(box);
      }

      if (isLocked) {
        const ring = new THREE.Mesh(this.geo.lockRing, this.getMat(0xff3d00, { basic: true }));
        ring.position.set(0, 1.0, 0);
        group.add(ring);
        group.userData.lockRing = ring;
      }

      const shadow = new THREE.Mesh(this.geo.blobShadow, this.getMat(0x000000, { basic: true, opacity: 0.4 }));
      shadow.position.set(0, 0.45, 0);
      group.add(shadow);

      return group;
    }

    initPlayerMesh() {
      const group = new THREE.Group();

      const skinMat = this.getMat(0xffccbc);
      const hoodieMat = this.getMat(0xff3d00);
      const pantsMat = this.getMat(0x263238);

      const head = new THREE.Mesh(this.geo.head, skinMat);
      head.position.set(0, 26, 0);

      const torso = new THREE.Mesh(this.geo.torso, hoodieMat);
      torso.position.set(0, 17, 0);

      const leftArm = new THREE.Mesh(this.geo.limb, hoodieMat);
      leftArm.position.set(0, 16, -6.5);
      const rightArm = new THREE.Mesh(this.geo.limb, hoodieMat);
      rightArm.position.set(0, 16, 6.5);

      const leftLeg = new THREE.Mesh(this.geo.limb, pantsMat);
      leftLeg.position.set(0, 7, -2.5);
      const rightLeg = new THREE.Mesh(this.geo.limb, pantsMat);
      rightLeg.position.set(0, 7, 2.5);

      const shadow = new THREE.Mesh(this.geo.blobShadow, this.getMat(0x000000, { basic: true, opacity: 0.45 }));
      shadow.position.set(0, 0.5, 0);

      group.add(head, torso, leftArm, rightArm, leftLeg, rightLeg, shadow);
      group.userData = {
        head, torso, leftArm, rightArm, leftLeg, rightLeg,
        mountedBikeGroup: null,
        mountedBikeType: null
      };

      this.playerMesh = group;
      this.scene.add(group);
    }

    createPedMesh(ped) {
      const group = new THREE.Group();
      const shirtColor = ped.isOwner ? 0xff7043 : (ped.color || 0x90a4ae);

      const head = new THREE.Mesh(this.geo.head, this.getMat(0xffccbc));
      head.position.set(0, 24, 0);

      const torso = new THREE.Mesh(this.geo.torso, this.getMat(shirtColor));
      torso.position.set(0, 15, 0);

      const leftLeg = new THREE.Mesh(this.geo.limb, this.getMat(0x37474f));
      leftLeg.position.set(0, 6, -2.2);
      const rightLeg = new THREE.Mesh(this.geo.limb, this.getMat(0x37474f));
      rightLeg.position.set(0, 6, 2.2);

      const shadow = new THREE.Mesh(this.geo.blobShadow, this.getMat(0x000000, { basic: true, opacity: 0.35 }));
      shadow.position.set(0, 0.4, 0);

      group.add(head, torso, leftLeg, rightLeg, shadow);
      group.userData = { leftLeg, rightLeg, torso };
      return group;
    }

    createPoliceMesh() {
      const group = new THREE.Group();

      // Car sub-group
      const carGroup = new THREE.Group();
      const body = new THREE.Mesh(this.geo.carBody, this.getMat(0x111827));
      body.position.set(0, 8, 0);
      const cabin = new THREE.Mesh(this.geo.carCabin, this.getMat(0xf8fafc));
      cabin.position.set(-2, 16, 0);

      const lightRed = new THREE.Mesh(this.geo.lightBar, this.getMat(0xff1744, { basic: true }));
      lightRed.position.set(-2, 21.5, -4);
      const lightBlue = new THREE.Mesh(this.geo.lightBar, this.getMat(0x2979ff, { basic: true }));
      lightBlue.position.set(-2, 21.5, 4);

      const wPos = [[-14, 5, -11], [-14, 5, 11], [14, 5, -11], [14, 5, 11]];
      wPos.forEach(([wx, wy, wz]) => {
        const w = new THREE.Mesh(this.geo.carWheel, this.getMat(0x111111));
        w.position.set(wx, wy, wz);
        carGroup.add(w);
      });
      carGroup.add(body, cabin, lightRed, lightBlue);

      // Foot/Bike cop sub-group
      const copGroup = new THREE.Group();
      const head = new THREE.Mesh(this.geo.head, this.getMat(0xffccbc));
      head.position.set(0, 25, 0);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(8, 3, 8), this.getMat(0x1565c0));
      cap.position.set(0, 29.5, 0);
      const torso = new THREE.Mesh(this.geo.torso, this.getMat(0x1565c0));
      torso.position.set(0, 16, 0);
      const leftLeg = new THREE.Mesh(this.geo.limb, this.getMat(0x0d47a1));
      leftLeg.position.set(0, 6.5, -2.2);
      const rightLeg = new THREE.Mesh(this.geo.limb, this.getMat(0x0d47a1));
      rightLeg.position.set(0, 6.5, 2.2);
      copGroup.add(head, cap, torso, leftLeg, rightLeg);

      const shadow = new THREE.Mesh(this.geo.blobShadow, this.getMat(0x000000, { basic: true, opacity: 0.45 }));
      shadow.position.set(0, 0.45, 0);

      group.add(copGroup, shadow);
      this.scene.add(carGroup);
      group.userData = { carGroup, copGroup, lightRed, lightBlue, leftLeg, rightLeg };
      return group;
    }

    syncBikes(state) {
      const activeSet = new Set();
      for (const b of state.bikes) {
        if (state.player && b === state.player.currentBike) continue;
        activeSet.add(b);
        let mesh = this.bikeMeshes.get(b);
        if (!mesh) {
          mesh = this.createBikeMesh(b.stats, b.isLocked);
          this.bikeMeshes.set(b, mesh);
          this.scene.add(mesh);
        }
        mesh.position.set(b.x, 0, b.y);
        mesh.rotation.y = -b.angle;
        if (mesh.userData.lockRing) {
          mesh.userData.lockRing.visible = b.isLocked;
        }
      }

      for (const [b, mesh] of this.bikeMeshes.entries()) {
        if (!activeSet.has(b)) {
          this.scene.remove(mesh);
          this.bikeMeshes.delete(b);
        }
      }
    }

    syncPedestrians(state, nowSec) {
      const activeSet = new Set();
      for (const ped of state.pedestrians) {
        activeSet.add(ped);
        let mesh = this.pedMeshes.get(ped);
        if (!mesh) {
          mesh = this.createPedMesh(ped);
          this.pedMeshes.set(ped, mesh);
          this.scene.add(mesh);
        }
        mesh.position.set(ped.x, 0, ped.y);
        mesh.rotation.y = -ped.angle;

        // Simple walk swing
        const swing = Math.sin(nowSec * 10 + ped.x * 0.1) * 0.45;
        mesh.userData.leftLeg.rotation.z = swing;
        mesh.userData.rightLeg.rotation.z = -swing;

        // Angry owner highlight
        if (ped.state === 'angry') {
          mesh.userData.torso.material = this.getMat(0xd50000, { emissive: 0x550000 });
        }
      }

      for (const [ped, mesh] of this.pedMeshes.entries()) {
        if (!activeSet.has(ped)) {
          this.scene.remove(mesh);
          this.pedMeshes.delete(ped);
        }
      }
    }

    syncPolice(state, nowSec) {
      const activeSet = new Set();
      const flash = Math.floor(nowSec * 8) % 2 === 0;

      for (const cop of state.policeList) {
        activeSet.add(cop);
        let mesh = this.policeMeshes.get(cop);
        if (!mesh) {
          mesh = this.createPoliceMesh();
          this.policeMeshes.set(cop, mesh);
          this.scene.add(mesh);
        }

        mesh.position.set(cop.x, 0, cop.y);
        mesh.rotation.y = -cop.angle;

        const isCarMode = cop.isCar && !cop.onFoot;
        const carGroup = mesh.userData.carGroup;

        if (isCarMode) {
          carGroup.visible = true;
          carGroup.position.set(cop.x, 0, cop.y);
          carGroup.rotation.y = -cop.angle;
          mesh.userData.copGroup.visible = false;
          mesh.userData.lightRed.visible = state.wantedLevel > 0 ? flash : true;
          mesh.userData.lightBlue.visible = state.wantedLevel > 0 ? !flash : true;
        } else {
          // If dismounted from car, keep the parked patrol car visible at dismount spot
          if (cop.onFoot && cop.parkedVehicle && cop.parkedVehicle.isCar) {
            carGroup.visible = true;
            carGroup.position.set(cop.parkedVehicle.x, 0, cop.parkedVehicle.y);
            carGroup.rotation.y = -cop.parkedVehicle.angle;
            mesh.userData.lightRed.visible = flash;
            mesh.userData.lightBlue.visible = !flash;
          } else {
            carGroup.visible = false;
          }

          mesh.userData.copGroup.visible = true;
          const swing = Math.sin(nowSec * 12) * 0.5;
          mesh.userData.leftLeg.rotation.z = swing;
          mesh.userData.rightLeg.rotation.z = -swing;
        }
      }

      for (const [cop, mesh] of this.policeMeshes.entries()) {
        if (!activeSet.has(cop)) {
          this.scene.remove(mesh);
          if (mesh.userData.carGroup) this.scene.remove(mesh.userData.carGroup);
          this.policeMeshes.delete(cop);
        }
      }
    }

    syncPlayer(player, nowSec) {
      if (!player || !this.playerMesh) return;

      // Compute turn rate for bike lean & handlebar steering
      let angleDelta = 0;
      if (this.prevPlayerAngle !== null) {
        angleDelta = player.angle - this.prevPlayerAngle;
        while (angleDelta > Math.PI) angleDelta -= Math.PI * 2;
        while (angleDelta < -Math.PI) angleDelta += Math.PI * 2;
      }
      this.prevPlayerAngle = player.angle;

      this.playerMesh.rotation.order = 'YXZ';
      this.playerMesh.position.set(player.x, 0, player.y);
      this.playerMesh.rotation.y = -player.angle;

      const ud = this.playerMesh.userData;
      const bike = player.currentBike;

      if (bike) {
        if (ud.mountedBikeType !== bike.typeKey || !ud.mountedBikeGroup) {
          if (ud.mountedBikeGroup) this.playerMesh.remove(ud.mountedBikeGroup);
          ud.mountedBikeGroup = this.createBikeMesh(bike.stats, false);
          ud.mountedBikeType = bike.typeKey;
          this.playerMesh.add(ud.mountedBikeGroup);
        }

        // Advance pedal phase smoothly when moving (avoid aliasing/strobing at high speed)
        const speedAbs = Math.abs(player.speed);
        if (speedAbs > 0.08) {
          this.pedalPhase += Math.max(-0.2, Math.min(0.2, player.speed * 0.032));
        }

        // Smoothly lean bike & rider into turns (no oscillating sway)
        const targetLean = Math.max(-0.28, Math.min(0.28, angleDelta * 3.5));
        this.bikeLean += (targetLean - this.bikeLean) * 0.14;
        this.playerMesh.rotation.x = this.bikeLean;

        // Smoothly steer front handlebar & front wheel
        if (ud.mountedBikeGroup.userData.handleGroup) {
          const targetSteer = Math.max(-0.4, Math.min(0.4, -angleDelta * 4.5));
          ud.mountedBikeGroup.userData.handleGroup.rotation.y +=
            (targetSteer - ud.mountedBikeGroup.userData.handleGroup.rotation.y) * 0.25;
        }

        // Rider crouched forward posture (steady, no jitter)
        ud.head.position.set(3.2, 29.5, 0);
        ud.torso.position.set(1.2, 21, 0);
        ud.torso.rotation.z = -0.36;

        ud.leftArm.position.set(5.5, 21.5, -5.5);
        ud.rightArm.position.set(5.5, 21.5, 5.5);
        ud.leftArm.rotation.z = -1.05;
        ud.rightArm.rotation.z = -1.05;

        // Fixed riding leg pose (no leg movement)
        ud.leftLeg.position.set(0, 12.5, -3.2);
        ud.rightLeg.position.set(0, 12.5, 3.2);
        ud.leftLeg.rotation.z = -0.25;
        ud.rightLeg.rotation.z = -0.25;

        // Spin wheels (visible via spoke bars)
        if (ud.mountedBikeGroup.userData.wheels) {
          ud.mountedBikeGroup.userData.wheels.forEach(w => {
            w.rotation.z -= Math.max(-0.35, Math.min(0.35, player.speed * 0.05));
          });
        }
      } else {
        if (ud.mountedBikeGroup) {
          this.playerMesh.remove(ud.mountedBikeGroup);
          ud.mountedBikeGroup = null;
          ud.mountedBikeType = null;
        }
        this.bikeLean *= 0.8;
        this.playerMesh.rotation.x = 0;

        ud.head.position.set(0, 26, 0);
        ud.torso.position.set(0, 17, 0);
        ud.torso.rotation.z = 0;
        ud.leftArm.position.set(0, 16, -6.5);
        ud.rightArm.position.set(0, 16, 6.5);

        const moving = Math.abs(player.speed) > 0.15;
        const swing = moving ? Math.sin(nowSec * 12) * 0.6 : 0;
        ud.leftArm.rotation.z = -swing * 0.7;
        ud.rightArm.rotation.z = swing * 0.7;
        ud.leftLeg.position.set(0, 7, -2.5);
        ud.rightLeg.position.set(0, 7, 2.5);
        ud.leftLeg.rotation.z = swing;
        ud.rightLeg.rotation.z = -swing;
      }
    }

    syncParticles(state) {
      // Update & draw lightweight 3D particles from state.particles
      while (this.particleMeshes.length < state.particles.length) {
        const m = new THREE.Mesh(this.geo.particle, this.getMat(0xffea00, { basic: true }));
        this.particleMeshes.push(m);
        this.scene.add(m);
      }

      for (let i = state.particles.length - 1; i >= 0; i--) {
        const p = state.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life--;
        if (p.life <= 0) {
          state.particles.splice(i, 1);
        }
      }

      for (let i = 0; i < this.particleMeshes.length; i++) {
        const m = this.particleMeshes[i];
        if (i < state.particles.length) {
          const p = state.particles[i];
          const s = Math.max(0.2, p.life / p.maxLife);
          m.visible = true;
          m.position.set(p.x, 10 + (1 - s) * 14, p.y);
          m.scale.setScalar(s);
        } else {
          m.visible = false;
        }
      }
    }

    updateCamera(player) {
      if (!player) return;

      // Smoothly return camYawOffset toward 0 when player is moving & not dragging mouse
      if (!this.isDragging && Math.abs(player.speed) > 0.4) {
        this.camYawOffset *= 0.94;
      }

      const targetYaw = player.angle + this.camYawOffset;
      const dist = player.currentBike ? this.camDistance * 1.15 : this.camDistance;
      const horizDist = Math.cos(this.camPitch) * dist;
      const height = Math.sin(this.camPitch) * dist + 24;

      const desiredX = player.x - Math.cos(targetYaw) * horizDist;
      const desiredZ = player.y - Math.sin(targetYaw) * horizDist;
      const desiredY = Math.max(18, height);

      const desiredLookX = player.x + Math.cos(player.angle) * 20;
      const desiredLookZ = player.y + Math.sin(player.angle) * 20;
      const desiredLookY = 20;

      if (!this.camReady) {
        this.currentCamPos.set(desiredX, desiredY, desiredZ);
        this.currentLookAt.set(desiredLookX, desiredLookY, desiredLookZ);
        this.camReady = true;
      } else {
        this.currentCamPos.x += (desiredX - this.currentCamPos.x) * 0.22;
        this.currentCamPos.y += (desiredY - this.currentCamPos.y) * 0.22;
        this.currentCamPos.z += (desiredZ - this.currentCamPos.z) * 0.22;

        this.currentLookAt.x += (desiredLookX - this.currentLookAt.x) * 0.35;
        this.currentLookAt.y += (desiredLookY - this.currentLookAt.y) * 0.35;
        this.currentLookAt.z += (desiredLookZ - this.currentLookAt.z) * 0.35;
      }

      this.camera.position.copy(this.currentCamPos);
      this.camera.lookAt(this.currentLookAt);
    }

    createRemotePlayerMesh(rp) {
      const group = new THREE.Group();

      const skinMat = this.getMat(0xffccbc);
      const hoodieMat = this.getMat(0x00e5ff);
      const pantsMat = this.getMat(0x263238);

      const head = new THREE.Mesh(this.geo.head, skinMat);
      head.position.set(0, 26, 0);

      const torso = new THREE.Mesh(this.geo.torso, hoodieMat);
      torso.position.set(0, 17, 0);

      const leftArm = new THREE.Mesh(this.geo.limb, hoodieMat);
      leftArm.position.set(0, 16, -6.5);
      const rightArm = new THREE.Mesh(this.geo.limb, hoodieMat);
      rightArm.position.set(0, 16, 6.5);

      const leftLeg = new THREE.Mesh(this.geo.limb, pantsMat);
      leftLeg.position.set(0, 7, -2.5);
      const rightLeg = new THREE.Mesh(this.geo.limb, pantsMat);
      rightLeg.position.set(0, 7, 2.5);

      const shadow = new THREE.Mesh(this.geo.blobShadow, this.getMat(0x000000, { basic: true, opacity: 0.4 }));
      shadow.position.set(0, 0.45, 0);

      const nameSprite = this.createTextSprite(rp.name || '유저', 'rgba(0, 30, 50, 0.8)', '#00e5ff');
      nameSprite.scale.set(70, 14, 1);
      nameSprite.position.set(0, 44, 0);

      group.add(head, torso, leftArm, rightArm, leftLeg, rightLeg, shadow, nameSprite);
      group.userData = {
        head, torso, leftArm, rightArm, leftLeg, rightLeg, nameSprite,
        lastName: rp.name,
        mountedBikeGroup: null,
        mountedBikeKey: null
      };
      return group;
    }

    syncRemotePlayers(state, nowSec) {
      if (!state.remotePlayers) return;
      const activeIds = new Set();

      for (const [id, rp] of state.remotePlayers.entries()) {
        activeIds.add(id);

        // Smooth interpolation toward latest server position
        if (rp.targetX !== undefined) {
          rp.x += (rp.targetX - rp.x) * 0.25;
          rp.y += (rp.targetY - rp.y) * 0.25;
          let diff = rp.targetAngle - rp.angle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          rp.angle += diff * 0.25;
        }

        let mesh = this.remotePlayerMeshes.get(id);
        if (!mesh) {
          mesh = this.createRemotePlayerMesh(rp);
          this.remotePlayerMeshes.set(id, mesh);
          this.scene.add(mesh);
        }

        mesh.position.set(rp.x, 0, rp.y);
        mesh.rotation.y = -rp.angle;

        const ud = mesh.userData;
        const bikeKey = rp.bikeType ? `${rp.bikeType}_${rp.bikeColor || ''}` : null;

        if (rp.bikeType && typeof BIKE_TYPES !== 'undefined' && BIKE_TYPES[rp.bikeType]) {
          if (ud.mountedBikeKey !== bikeKey || !ud.mountedBikeGroup) {
            if (ud.mountedBikeGroup) mesh.remove(ud.mountedBikeGroup);
            const stats = { ...BIKE_TYPES[rp.bikeType], color: rp.bikeColor || BIKE_TYPES[rp.bikeType].color };
            ud.mountedBikeGroup = this.createBikeMesh(stats, false);
            ud.mountedBikeKey = bikeKey;
            mesh.add(ud.mountedBikeGroup);
          }

          ud.head.position.set(3.2, 29.5, 0);
          ud.torso.position.set(1.2, 21, 0);
          ud.torso.rotation.z = -0.36;
          ud.leftArm.position.set(5.5, 21.5, -5.5);
          ud.rightArm.position.set(5.5, 21.5, 5.5);
          ud.leftArm.rotation.z = -1.05;
          ud.rightArm.rotation.z = -1.05;
          ud.leftLeg.position.set(0, 12.5, -3.2);
          ud.rightLeg.position.set(0, 12.5, 3.2);
          ud.leftLeg.rotation.z = -0.25;
          ud.rightLeg.rotation.z = -0.25;

          if (ud.mountedBikeGroup.userData.wheels) {
            ud.mountedBikeGroup.userData.wheels.forEach(w => {
              w.rotation.z -= Math.max(-0.35, Math.min(0.35, (rp.speed || 0) * 0.05));
            });
          }
        } else {
          if (ud.mountedBikeGroup) {
            mesh.remove(ud.mountedBikeGroup);
            ud.mountedBikeGroup = null;
            ud.mountedBikeKey = null;
          }
          ud.head.position.set(0, 26, 0);
          ud.torso.position.set(0, 17, 0);
          ud.torso.rotation.z = 0;
          ud.leftArm.position.set(0, 16, -6.5);
          ud.rightArm.position.set(0, 16, 6.5);

          const moving = Math.abs(rp.speed || 0) > 0.15;
          const swing = moving ? Math.sin(nowSec * 12) * 0.6 : 0;
          ud.leftArm.rotation.z = -swing * 0.7;
          ud.rightArm.rotation.z = swing * 0.7;
          ud.leftLeg.position.set(0, 7, -2.5);
          ud.rightLeg.position.set(0, 7, 2.5);
          ud.leftLeg.rotation.z = swing;
          ud.rightLeg.rotation.z = -swing;
        }
      }

      for (const [id, mesh] of this.remotePlayerMeshes.entries()) {
        if (!activeIds.has(id)) {
          this.scene.remove(mesh);
          this.remotePlayerMeshes.delete(id);
        }
      }
    }

    render(state) {
      if (!this.initialized || !state.player) return;

      const nowSec = performance.now() * 0.001;

      if (this.chopShopRing) {
        this.chopShopRing.scale.setScalar(1 + Math.sin(nowSec * 4) * 0.08);
      }

      this.syncBikes(state);
      this.syncPedestrians(state, nowSec);
      this.syncPolice(state, nowSec);
      this.syncRemotePlayers(state, nowSec);
      this.syncPlayer(state.player, nowSec);
      this.syncParticles(state);
      this.updateCamera(state.player);

      this.renderer.render(this.scene, this.camera);
    }
  }

  window.Renderer3D = Renderer3D;
})();
