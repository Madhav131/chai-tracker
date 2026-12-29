import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

function canvasTexture(draw, srgb = false) {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  draw(c.getContext("2d"));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const woodTexture = () =>
  canvasTexture((g) => {
    g.fillStyle = "#6b3f22";
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 420; i++) {
      const y = Math.random() * 512;
      g.strokeStyle = `rgba(${Math.random() > 0.3 ? "35,16,6" : "170,110,60"},${0.08 + Math.random() * 0.25})`;
      g.lineWidth = 0.5 + Math.random() * 2;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(150, y + Math.random() * 14 - 7, 360, y + Math.random() * 14 - 7, 512, y);
      g.stroke();
    }
  }, true);

// hammered brass dents, used as a bump map
const hammerTexture = () =>
  canvasTexture((g) => {
    g.fillStyle = "#808080";
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 700; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = 8 + Math.random() * 14;
      const d = g.createRadialGradient(x, y, 0, x, y, r);
      d.addColorStop(0, "rgba(40,40,40,0.7)");
      d.addColorStop(1, "rgba(128,128,128,0)");
      g.fillStyle = d;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });

const lathe = (points, material) =>
  new THREE.Mesh(new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 72), material);

function makeKettle(brass, grip) {
  const kettle = new THREE.Group();
  const ring = (r, y, t) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, t, 12, 72), brass);
    m.rotation.x = Math.PI / 2;
    m.position.y = y;
    return m;
  };
  const hold = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.32, 24), grip);
  hold.rotation.z = Math.PI / 2;
  hold.position.y = 1.1;
  kettle.add(ring(0.29, 0.79, 0.022), ring(0.5, 0.05, 0.018), ring(0.598, 0.36, 0.008), hold);
  kettle.add(
    lathe([[0, 0], [0.42, 0], [0.56, 0.12], [0.6, 0.36], [0.5, 0.62], [0.3, 0.76], [0.27, 0.8], [0, 0.8]], brass),
    lathe([[0.29, 0.79], [0.25, 0.85], [0.1, 0.9], [0.04, 0.91], [0.08, 0.98], [0, 1.01]], brass)
  );
  const spoutPath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.5, 0.25, 0),
    new THREE.Vector3(0.78, 0.4, 0),
    new THREE.Vector3(0.86, 0.66, 0),
    new THREE.Vector3(1.02, 0.8, 0)
  ]);
  kettle.add(new THREE.Mesh(new THREE.TubeGeometry(spoutPath, 40, 0.065, 20), brass));
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.035, 16, 60, Math.PI), brass);
  handle.position.y = 0.7;
  kettle.add(handle);
  return kettle;
}

// ribbed "cutting chai" glass
function makeGlass(glass, chai, foam) {
  const group = new THREE.Group();
  const shell = lathe([[0, 0.02], [0.18, 0.02], [0.2, 0.05], [0.27, 0.56], [0.285, 0.6]], glass);
  const pos = shell.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const k = pos.getY(i) < 0.5 ? 1 + 0.035 * Math.cos(Math.atan2(z, x) * 16) : 1;
    pos.setXYZ(i, x * k, pos.getY(i), z * k);
  }
  shell.geometry.computeVertexNormals();
  const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.175, 0.42, 48), chai);
  liquid.position.y = 0.27;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.284, 0.009, 10, 72), glass);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.6;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.18, 0.05, 48), glass);
  base.position.y = 0.025;
  const froth = new THREE.Mesh(new THREE.CircleGeometry(0.234, 48), foam);
  froth.rotation.x = -Math.PI / 2;
  froth.position.y = 0.482;
  group.add(liquid, shell, rim, base, froth);
  return group;
}

/** Brass kettle + cutting chai glasses. Drag to rotate. `cups` sets glasses shown (1 to 4). */
export default function ChaiModel3D({ cups = 1, height = 380 }) {
  const mountRef = useRef(null);
  const glassesRef = useRef([]);
  const cupsRef = useRef(cups);
  cupsRef.current = cups;

  useEffect(() => {
    glassesRef.current.forEach((g, i) => (g.visible = i < Math.max(1, cups)));
  }, [cups]);

  useEffect(() => {
    const mount = mountRef.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      mount.textContent = "3D view is not supported on this device.";
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#2a1a10");
    scene.fog = new THREE.Fog("#2a1a10", 5.5, 9);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = env.texture;

    const sun = new THREE.DirectionalLight("#ffd29a", 2.4);
    sun.position.set(2.5, 4, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const rim = new THREE.DirectionalLight("#8fb4ff", 1.2);
    rim.position.set(-3, 2, -3);
    scene.add(rim);

    const wood = woodTexture();
    const dents = hammerTexture();
    dents.repeat.set(3, 2);
    const brass = new THREE.MeshStandardMaterial({
      color: "#c9973f", metalness: 1, roughness: 0.55, roughnessMap: dents, bumpMap: dents, bumpScale: 1.5, side: THREE.DoubleSide
    });
    const glass = new THREE.MeshPhysicalMaterial({
      color: "#ffffff", roughness: 0.05, transmission: 1, thickness: 0.08, ior: 1.5, side: THREE.DoubleSide
    });
    const chai = new THREE.MeshStandardMaterial({ color: "#b26a2e", roughness: 0.35 });
    const timber = new THREE.MeshStandardMaterial({ map: wood, bumpMap: wood, bumpScale: 1, roughness: 0.6 });

    brass.map = canvasTexture((g) => {
      const v = g.createLinearGradient(0, 0, 0, 512);
      v.addColorStop(0, "#ffffff");
      v.addColorStop(0.65, "#e8d9bd");
      v.addColorStop(1, "#4a3a2a");
      g.fillStyle = v;
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 1200; i++) {
        g.fillStyle = `rgba(70,45,20,${Math.random() * 0.18})`;
        g.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 5, 1 + Math.random() * 3);
      }
    }, true);

    const froth = canvasTexture((g) => {
      g.fillStyle = "#b9743a";
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 900; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = 250 - Math.pow(Math.random(), 3) * 200;
        g.fillStyle = `rgba(245,220,180,${0.2 + Math.random() * 0.5})`;
        g.beginPath();
        g.arc(256 + Math.cos(a) * d, 256 + Math.sin(a) * d, 2 + Math.random() * 7, 0, Math.PI * 2);
        g.fill();
      }
    }, true);
    const foam = new THREE.MeshStandardMaterial({ map: froth, roughness: 0.3 });

    // blurred evening stall lights behind the table
    const bokeh = canvasTexture((g) => {
      g.fillStyle = "#1d120b";
      g.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 70; i++) {
        const x = Math.random() * 512;
        const y = 80 + Math.random() * 300;
        const r = 8 + Math.random() * 34;
        const d = g.createRadialGradient(x, y, 0, x, y, r);
        const c = Math.random() > 0.25 ? "255,170,70" : "120,170,220";
        d.addColorStop(0, `rgba(${c},0.45)`);
        d.addColorStop(0.7, `rgba(${c},0.25)`);
        d.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = d;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }, true);
    scene.background = bokeh;

    const table = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.14, 72), timber);
    table.position.y = -0.07;
    table.receiveShadow = true;

    const kettle = makeKettle(brass, new THREE.MeshStandardMaterial({ map: wood, roughness: 0.5 }));
    kettle.position.set(-0.6, 0, -0.2);
    kettle.traverse((o) => (o.castShadow = true));
    scene.add(table, kettle);

    glassesRef.current = [[0.55, 0.35], [1.1, -0.1], [0.05, 0.75], [0.8, -0.7]].map(([x, z], i) => {
      const g = makeGlass(glass, chai, foam);
      g.position.set(x, 0, z);
      g.children[0].castShadow = true;
      g.visible = i < Math.max(1, cupsRef.current);
      scene.add(g);
      return g;
    });

    // steel saucer with two biscuits
    const steel = new THREE.MeshStandardMaterial({ color: "#d8d8d8", metalness: 1, roughness: 0.25, side: THREE.DoubleSide });
    const biscuit = new THREE.MeshStandardMaterial({ color: "#c98b45", roughness: 0.9, bumpMap: dents, bumpScale: 3 });
    const saucer = lathe([[0, 0.02], [0.3, 0.02], [0.38, 0.07]], steel);
    saucer.position.set(-0.3, 0, 0.9);
    saucer.receiveShadow = true;
    scene.add(saucer);
    [0, 1].forEach((i) => {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.045, 40), biscuit);
      b.position.set(-0.34 + i * 0.09, 0.05 + i * 0.045, 0.9);
      b.castShadow = b.receiveShadow = true;
      scene.add(b);
    });

    // soft steam rising from each glass
    const puff = canvasTexture((g) => {
      const d = g.createRadialGradient(256, 256, 0, 256, 256, 256);
      d.addColorStop(0, "rgba(255,245,230,0.6)");
      d.addColorStop(1, "rgba(255,245,230,0)");
      g.fillStyle = d;
      g.fillRect(0, 0, 512, 512);
    }, true);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const steam = glassesRef.current.flatMap((g) =>
      Array.from({ length: 6 }, (_, i) => {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, transparent: true, depthWrite: false }));
        g.add(sprite);
        return { sprite, phase: i / 6 };
      })
    );
    const moveSteam = (time) =>
      steam.forEach(({ sprite, phase }) => {
        const t = (phase + (reduced ? 0 : time / 4000)) % 1;
        sprite.position.set(Math.sin(t * 7 + phase * 9) * 0.06 * t, 0.56 + t * 0.6, 0);
        sprite.scale.setScalar(0.1 + t * 0.25);
        sprite.material.opacity = Math.sin(t * Math.PI) * 0.35;
      });

    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 30);
    camera.position.set(0, 1.85, 3.9);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.35, 0);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.maxPolarAngle = Math.PI * 0.45;
    controls.autoRotate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    controls.autoRotateSpeed = 0.8;

    const resize = () => {
      const w = mount.clientWidth || 360;
      renderer.setSize(w, height);
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    resize();

    renderer.setAnimationLoop((time) => {
      moveSteam(time);
      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      steam.forEach(({ sprite }) => sprite.material.dispose());
      scene.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        o.material.dispose();
      });
      [brass, glass, chai, timber, steel, biscuit, puff, foam, froth, bokeh, brass.map, wood, dents, env, pmrem].forEach((r) => r.dispose());
      renderer.dispose();
      renderer.domElement.remove();
      glassesRef.current = [];
    };
  }, [height]);

  return <div ref={mountRef} className="w-full overflow-hidden rounded-3xl text-amber-100" style={{ height }} />;
}