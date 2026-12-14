import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Coffee, RotateCw, Sparkles } from "lucide-react";

/**
 * Generates procedural PBR canvas textures for wood coaster, ceramic glaze, and masala chai surface.
 */
function createWoodTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#5c3419";
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 90; i++) {
    const y = (i / 90) * 256;
    const alpha = 0.06 + Math.random() * 0.12;
    ctx.strokeStyle = i % 2 === 0 ? `rgba(34, 16, 6, ${alpha})` : `rgba(146, 86, 42, ${alpha})`;
    ctx.lineWidth = 1 + Math.random() * 2.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(
      85,
      y + (Math.random() - 0.5) * 10,
      170,
      y + (Math.random() - 0.5) * 10,
      256,
      y
    );
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCeramicSpeckleTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#fff8ed");
  grad.addColorStop(0.75, "#f7e8d0");
  grad.addColorStop(1, "#d99b66");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 450; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = Math.random() * 1.3;
    ctx.fillStyle = `rgba(120, 72, 36, ${0.06 + Math.random() * 0.12})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createChaiLiquidTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");

  const rad = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  rad.addColorStop(0, "#d98a45");
  rad.addColorStop(0.55, "#b86b2b");
  rad.addColorStop(0.88, "#8f4917");
  rad.addColorStop(1, "#6b330c");
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle creamy foam swirl
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2;
    const dist = 20 + Math.random() * 75;
    const x = 128 + Math.cos(angle) * dist;
    const y = 128 + Math.sin(angle) * dist;
    ctx.fillStyle = `rgba(255, 232, 198, ${0.08 + Math.random() * 0.12})`;
    ctx.beginPath();
    ctx.arc(x, y, 4 + Math.random() * 10, 0, Math.PI * 2);
    ctx.fill();
  }

  // Tiny masala spice specks
  for (let i = 0; i < 45; i++) {
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.random() * 100;
    ctx.fillStyle = "rgba(62, 27, 8, 0.45)";
    ctx.beginPath();
    ctx.arc(128 + Math.cos(angle) * dist, 128 + Math.sin(angle) * dist, 0.8 + Math.random(), 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSteamSpriteTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  grad.addColorStop(0, "rgba(255, 250, 240, 0.55)");
  grad.addColorStop(0.45, "rgba(255, 244, 224, 0.2)");
  grad.addColorStop(1, "rgba(255, 244, 224, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  return new THREE.CanvasTexture(canvas);
}

function isWebGLAvailable() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext("webgl") || canvas.getContext("experimental-webgl"))
    );
  } catch {
    return false;
  }
}

export default function ChaiScene3D({
  todayMorning = 0,
  todayAfternoon = 0,
  monthCups = 0,
  lang = "en",
  onQuickAddMorning,
  onQuickAddAfternoon,
  canEdit = true
}) {
  const mountRef = useRef(null);
  const pulseRef = useRef(0);
  const [webglSupported] = useState(() => isWebGLAvailable());
  const [isInteracting, setIsInteracting] = useState(false);

  const todayTotal = todayMorning + todayAfternoon;

  // Trigger a celebratory cup bounce + steam burst when todayTotal changes
  useEffect(() => {
    if (todayTotal > 0) {
      pulseRef.current = 1.0;
    }
  }, [todayTotal]);

  useEffect(() => {
    if (!webglSupported) return;
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const width = container.clientWidth || 360;
    const height = container.clientHeight || 260;

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    camera.position.set(0, 2.35, 5.1);
    camera.lookAt(0, 0.35, 0);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance"
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    container.appendChild(renderer.domElement);

    // soft studio reflections → glossy glaze, brass & steel look real instead of flat
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    if ("environmentIntensity" in scene) scene.environmentIntensity = 0.6;

    // Track resources for clean disposal
    const geometries = [];
    const materials = [];
    const textures = [];

    const woodTex = createWoodTexture();
    const ceramicTex = createCeramicSpeckleTexture();
    const chaiTex = createChaiLiquidTexture();
    const steamTex = createSteamSpriteTexture();
    textures.push(woodTex, ceramicTex, chaiTex, steamTex);

    // Lighting: Warm Morning Sun + Soft Afternoon Sky Fill + Rim Light
    const ambientLight = new THREE.AmbientLight(0xfff1dc, 0.75);
    scene.add(ambientLight);

    const sunLight = new THREE.DirectionalLight(0xffcf87, 2.2);
    sunLight.position.set(3.5, 5.5, 3.8);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 1024;
    sunLight.shadow.mapSize.height = 1024;
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 15;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const skyFill = new THREE.DirectionalLight(0x93c5fd, 0.7);
    skyFill.position.set(-4, 3, -2);
    scene.add(skyFill);

    const warmRim = new THREE.PointLight(0xf59e0b, 1.4, 10);
    warmRim.position.set(-2.2, 1.8, -2.5);
    scene.add(warmRim);

    // Soft Shadow Catcher Plane
    const shadowPlaneGeo = new THREE.CircleGeometry(3.2, 48);
    const shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.24 });
    geometries.push(shadowPlaneGeo);
    materials.push(shadowPlaneMat);
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.02;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    // Main Hero Group (rotatable by user)
    const heroGroup = new THREE.Group();
    scene.add(heroGroup);

    // 1. Wooden Coaster
    const coasterGeo = new THREE.CylinderGeometry(1.42, 1.48, 0.11, 48);
    const coasterMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.65,
      metalness: 0.05
    });
    geometries.push(coasterGeo);
    materials.push(coasterMat);
    const coaster = new THREE.Mesh(coasterGeo, coasterMat);
    coaster.position.y = 0.055;
    coaster.castShadow = true;
    coaster.receiveShadow = true;
    heroGroup.add(coaster);

    // Brass coaster inlay ring
    const inlayGeo = new THREE.TorusGeometry(1.32, 0.015, 12, 64);
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd99b38,
      roughness: 0.3,
      metalness: 0.85
    });
    geometries.push(inlayGeo);
    materials.push(brassMat);
    const inlay = new THREE.Mesh(inlayGeo, brassMat);
    inlay.rotation.x = Math.PI / 2;
    inlay.position.y = 0.112;
    heroGroup.add(inlay);

    // 2. Ceramic Saucer (LatheGeometry)
    const saucerPoints = [
      new THREE.Vector2(0.0, 0.11),
      new THREE.Vector2(0.58, 0.11),
      new THREE.Vector2(0.68, 0.15),
      new THREE.Vector2(1.12, 0.27),
      new THREE.Vector2(1.16, 0.30),
      new THREE.Vector2(1.14, 0.32),
      new THREE.Vector2(0.66, 0.19),
      new THREE.Vector2(0.54, 0.15),
      new THREE.Vector2(0.0, 0.15)
    ];
    const saucerGeo = new THREE.LatheGeometry(saucerPoints, 56);
    const ceramicMat = new THREE.MeshPhysicalMaterial({
      map: ceramicTex,
      roughness: 0.22,
      metalness: 0.02,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12
    });
    geometries.push(saucerGeo);
    materials.push(ceramicMat);
    const saucer = new THREE.Mesh(saucerGeo, ceramicMat);
    saucer.castShadow = true;
    saucer.receiveShadow = true;
    heroGroup.add(saucer);

    // 3. Chai Cup Group
    const cupGroup = new THREE.Group();
    heroGroup.add(cupGroup);

    const cupPoints = [
      new THREE.Vector2(0.0, 0.16),
      new THREE.Vector2(0.46, 0.16),
      new THREE.Vector2(0.55, 0.28),
      new THREE.Vector2(0.67, 0.68),
      new THREE.Vector2(0.73, 1.08),
      new THREE.Vector2(0.75, 1.15),
      new THREE.Vector2(0.70, 1.16),
      new THREE.Vector2(0.66, 1.06),
      new THREE.Vector2(0.60, 0.66),
      new THREE.Vector2(0.48, 0.28),
      new THREE.Vector2(0.40, 0.22),
      new THREE.Vector2(0.0, 0.22)
    ];
    const cupGeo = new THREE.LatheGeometry(cupPoints, 56);
    geometries.push(cupGeo);
    const cupMesh = new THREE.Mesh(cupGeo, ceramicMat);
    cupMesh.castShadow = true;
    cupMesh.receiveShadow = true;
    cupGroup.add(cupMesh);

    // Terracotta / Gold Rim Accent Ring
    const rimGeo = new THREE.TorusGeometry(0.725, 0.022, 16, 56);
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0xc26d2d,
      roughness: 0.28,
      metalness: 0.35
    });
    geometries.push(rimGeo);
    materials.push(rimMat);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 1.15;
    cupGroup.add(rim);

    // Cup Handle (TubeGeometry)
    const handleCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.68, 0.96, 0),
      new THREE.Vector3(1.02, 0.94, 0),
      new THREE.Vector3(1.05, 0.65, 0),
      new THREE.Vector3(0.88, 0.42, 0),
      new THREE.Vector3(0.57, 0.36, 0)
    ]);
    const handleGeo = new THREE.TubeGeometry(handleCurve, 28, 0.055, 14, false);
    geometries.push(handleGeo);
    const handleMesh = new THREE.Mesh(handleGeo, ceramicMat);
    handleMesh.castShadow = true;
    cupGroup.add(handleMesh);

    // 4. Hot Masala Chai Liquid Surface
    const liquidGeo = new THREE.CircleGeometry(0.65, 48);
    const liquidMat = new THREE.MeshPhysicalMaterial({
      map: chaiTex,
      roughness: 0.14,
      metalness: 0.02,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08
    });
    geometries.push(liquidGeo);
    materials.push(liquidMat);
    const liquidMesh = new THREE.Mesh(liquidGeo, liquidMat);
    liquidMesh.rotation.x = -Math.PI / 2;
    liquidMesh.position.y = 0.99;
    cupGroup.add(liquidMesh);

    // 5. Stainless Steel Teaspoon resting on Saucer
    const spoonGroup = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.18,
      metalness: 0.92
    });
    materials.push(steelMat);

    const spoonHandleGeo = new THREE.CylinderGeometry(0.018, 0.028, 1.05, 12);
    const spoonBowlGeo = new THREE.SphereGeometry(0.11, 18, 12);
    geometries.push(spoonHandleGeo, spoonBowlGeo);

    const spoonHandle = new THREE.Mesh(spoonHandleGeo, steelMat);
    spoonHandle.rotation.z = Math.PI / 2;
    spoonHandle.position.set(0.38, 0.24, 0.85);
    spoonHandle.rotation.y = -0.32;
    spoonHandle.castShadow = true;

    const spoonBowl = new THREE.Mesh(spoonBowlGeo, steelMat);
    spoonBowl.scale.set(1.3, 0.28, 0.85);
    spoonBowl.position.set(-0.18, 0.22, 1.03);
    spoonBowl.rotation.y = -0.32;
    spoonBowl.castShadow = true;

    spoonGroup.add(spoonHandle, spoonBowl);
    heroGroup.add(spoonGroup);

    // 6. Cardamom / Cinnamon garnish on saucer
    const podGeo = new THREE.SphereGeometry(0.055, 12, 10);
    const podMat = new THREE.MeshStandardMaterial({
      color: 0x657c3a,
      roughness: 0.75
    });
    geometries.push(podGeo);
    materials.push(podMat);

    const pod1 = new THREE.Mesh(podGeo, podMat);
    pod1.scale.set(1.4, 0.8, 0.85);
    pod1.position.set(-0.82, 0.26, 0.42);
    pod1.rotation.y = 0.6;
    pod1.castShadow = true;

    const pod2 = new THREE.Mesh(podGeo, podMat);
    pod2.scale.set(1.2, 0.75, 0.8);
    pod2.position.set(-0.72, 0.25, 0.56);
    pod2.rotation.y = -0.4;
    pod2.castShadow = true;
    heroGroup.add(pod1, pod2);

    // 7. Rising 3D Steam Particles
    const steamParticles = [];
    const steamCount = 14;
    for (let i = 0; i < steamCount; i++) {
      const spriteMat = new THREE.SpriteMaterial({
        map: steamTex,
        transparent: true,
        opacity: 0.0,
        depthWrite: false
      });
      materials.push(spriteMat);
      const sprite = new THREE.Sprite(spriteMat);
      const phase = i / steamCount;
      sprite.userData = {
        phase,
        speed: 0.28 + Math.random() * 0.16,
        radius: 0.08 + Math.random() * 0.22,
        angle: Math.random() * Math.PI * 2,
        baseScale: 0.35 + Math.random() * 0.3
      };
      sprite.position.set(0, 1.05 + phase * 1.4, 0);
      cupGroup.add(sprite);
      steamParticles.push(sprite);
    }

    // Interactive Drag-to-Rotate & Zoom
    let isDragging = false;
    let prevX = 0;
    let prevY = 0;
    let targetRotY = -0.35;
    let targetRotX = 0.08;
    let currentRotY = -0.35;
    let currentRotX = 0.08;

    const onPointerDown = (e) => {
      isDragging = true;
      setIsInteracting(true);
      prevX = e.clientX;
      prevY = e.clientY;
    };

    const onPointerMove = (e) => {
      if (!isDragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      prevX = e.clientX;
      prevY = e.clientY;
      targetRotY += dx * 0.01;
      targetRotX = Math.max(-0.22, Math.min(0.45, targetRotX + dy * 0.007));
    };

    const onPointerUp = () => {
      isDragging = false;
      setIsInteracting(false);
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    // ResizeObserver for responsive canvas
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        }
      }
    });
    resizeObserver.observe(container);

    // Visibility & Intersection pausing to save GPU
    let isVisible = true;
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    intersectionObserver.observe(container);

    const clock = new THREE.Clock();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible || document.hidden) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.getElapsedTime();

      // Gentle auto-orbit when not dragging
      if (!isDragging && !prefersReducedMotion) {
        targetRotY += dt * 0.22;
      }

      currentRotY += (targetRotY - currentRotY) * 0.1;
      currentRotX += (targetRotX - currentRotX) * 0.1;

      heroGroup.rotation.y = currentRotY;
      heroGroup.rotation.x = currentRotX;

      // Celebratory pulse when cup is added
      if (pulseRef.current > 0.001) {
        pulseRef.current *= 0.9;
        const bounce = Math.sin(pulseRef.current * Math.PI) * 0.12;
        cupGroup.position.y = bounce;
        cupGroup.scale.setScalar(1 + bounce * 0.35);
      } else {
        cupGroup.position.y = 0;
        cupGroup.scale.setScalar(1);
      }

      // Liquid subtle stir
      if (!prefersReducedMotion) {
        liquidMesh.rotation.z = elapsed * 0.12;
      }

      // Steam animation
      for (const sprite of steamParticles) {
        const d = sprite.userData;
        if (!prefersReducedMotion) {
          d.phase = (d.phase + dt * d.speed * (1 + pulseRef.current * 1.5)) % 1;
        }
        const y = 1.05 + d.phase * 1.45;
        const driftX = Math.cos(d.angle + elapsed * 0.8 + d.phase * 3) * (d.radius * d.phase * 1.6);
        const driftZ = Math.sin(d.angle + elapsed * 0.7 + d.phase * 3) * (d.radius * d.phase * 1.6);
        sprite.position.set(driftX, y, driftZ);

        const scale = d.baseScale * (0.55 + d.phase * 1.35);
        sprite.scale.set(scale, scale, 1);

        // Smooth fade in & fade out
        const fade = Math.sin(d.phase * Math.PI);
        sprite.material.opacity = prefersReducedMotion ? 0.18 : fade * (0.32 + pulseRef.current * 0.25);
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);

      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();

      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
    };
  }, [webglSupported]);

  return (
    <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-stone-950 via-amber-950 to-stone-900 border border-amber-700/40 shadow-[0_20px_50px_rgba(120,53,15,0.28)] text-white no-print">
      {/* Ambient background glow */}
      <div className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-amber-500/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-orange-600/15 blur-3xl" />

      <div className="relative grid grid-cols-1 lg:grid-cols-12 items-center gap-4 p-5 sm:p-6">
        {/* Left: Interactive 3D Chai Cup Stage */}
        <div className="lg:col-span-5 relative h-56 sm:h-64 w-full flex items-center justify-center">
          {webglSupported ? (
            <div
              ref={mountRef}
              onClick={() => {
                pulseRef.current = 1.0;
              }}
              className={`w-full h-full cursor-grab active:cursor-grabbing select-none touch-pan-y ${
                isInteracting ? "scale-[1.01]" : ""
              } transition-transform duration-300`}
              title={lang === "en" ? "Drag to rotate 360° • Click to stir" : "૩૬૦° ફેરવવા ખેંચો • ક્લિક કરો"}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 text-amber-200/80">
              <div className="w-24 h-24 rounded-full bg-amber-800/40 border border-amber-500/40 flex items-center justify-center shadow-inner">
                <Coffee className="w-12 h-12 text-amber-300" />
              </div>
              <span className="text-xs font-medium">Chai Counter 3D</span>
            </div>
          )}

          {/* 3D Interaction hint pill */}
          {webglSupported && (
            <div className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3 py-1 rounded-full bg-stone-950/70 backdrop-blur-md border border-amber-500/30 text-[11px] font-semibold text-amber-200/90 shadow-lg whitespace-nowrap">
              <RotateCw className="w-3 h-3 text-amber-400" />
              <span>{lang === "en" ? "Drag 360° • Tap Cup" : "૩૬૦° ફેરવો • કપ પર ટૅપ કરો"}</span>
            </div>
          )}
        </div>

        {/* Right: Live Counter Summary & Quick 3D Action Deck */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[11px] font-bold uppercase tracking-wider mb-2">
                <Sparkles className="w-3 h-3" />
                <span>{lang === "en" ? "Interactive 3D Chai Counter" : "ઇન્ટરેક્ટિવ 3D ચા કાઉન્ટર"}</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-amber-50">
                {lang === "en"
                  ? "Fresh Masala Chai, Tracked in Real Time"
                  : "તાજી મસાલા ચા, રીયલ-ટાઇમ હિસાબ"}
              </h2>
              <p className="text-xs sm:text-sm text-amber-200/75 mt-1 max-w-xl">
                {lang === "en"
                  ? "Rotate the 3D kulhad cup, log today's morning & afternoon rounds, and keep your monthly vendor tally spotless."
                  : "3D કપ ફેરવો, આજની સવાર અને બપોરની ચા નોંધો, અને મહિનાનો હિસાબ એકદમ ચોખ્ખો રાખો."}
              </p>
            </div>

            <div className="px-3.5 py-2 rounded-2xl bg-white/5 backdrop-blur-md border border-white/10 text-right">
              <div className="text-[10px] uppercase tracking-wider text-amber-300 font-bold">
                {lang === "en" ? "Month Tally" : "માસિક કુલ"}
              </div>
              <div className="text-2xl font-black text-white leading-tight">
                {monthCups} <span className="text-xs font-semibold text-amber-300">{lang === "en" ? "Cups" : "કપ"}</span>
              </div>
            </div>
          </div>

          {/* Quick Interactive 3D Bar */}
          {canEdit && onQuickAddMorning && onQuickAddAfternoon && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                onClick={onQuickAddMorning}
                className="group relative flex items-center justify-between px-4 py-3 rounded-2xl bg-gradient-to-r from-orange-500/20 to-amber-500/15 hover:from-orange-500/35 hover:to-amber-500/30 border border-orange-400/35 transition-all duration-200 shadow-lg hover:-translate-y-0.5 active:translate-y-0 text-left"
              >
                <div>
                  <div className="text-xs font-bold text-orange-200 flex items-center gap-1.5">
                    <span>🌅 {lang === "en" ? "Morning Round (Savar)" : "સવારની ચા"}</span>
                  </div>
                  <div className="text-lg font-black text-white mt-0.5">
                    {todayMorning} {lang === "en" ? "Cups Today" : "કપ આજે"}
                  </div>
                </div>
                <span className="w-9 h-9 rounded-xl bg-orange-500 group-hover:bg-orange-400 text-stone-950 font-black text-lg flex items-center justify-center shadow-md transition-transform group-hover:scale-105">
                  +1
                </span>
              </button>

              <button
                type="button"
                onClick={onQuickAddAfternoon}
                className="group relative flex items-center justify-between px-4 py-3 rounded-2xl bg-gradient-to-r from-sky-500/20 to-cyan-500/15 hover:from-sky-500/35 hover:to-cyan-500/30 border border-sky-400/35 transition-all duration-200 shadow-lg hover:-translate-y-0.5 active:translate-y-0 text-left"
              >
                <div>
                  <div className="text-xs font-bold text-sky-200 flex items-center gap-1.5">
                    <span>☀️ {lang === "en" ? "Afternoon Round (Bopar)" : "બપોરની ચા"}</span>
                  </div>
                  <div className="text-lg font-black text-white mt-0.5">
                    {todayAfternoon} {lang === "en" ? "Cups Today" : "કપ આજે"}
                  </div>
                </div>
                <span className="w-9 h-9 rounded-xl bg-sky-400 group-hover:bg-sky-300 text-stone-950 font-black text-lg flex items-center justify-center shadow-md transition-transform group-hover:scale-105">
                  +1
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
