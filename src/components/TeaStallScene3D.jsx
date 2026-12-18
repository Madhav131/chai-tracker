import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import * as BufferGeometryUtils from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Camera, Coffee, Edit3, Eye, Maximize2, Minimize2, Pause, Phone, Play, RotateCcw } from "lucide-react";

/**
 * Indian Chai Tapri - realistic procedural 3D scene.
 * Props / data flow are identical to the previous TeaStallScene3D, so ChaiStallExperience works unchanged.
 * Everything (textures, models) is generated in code: no external assets, no network requests.
 */

/* Look & feel knobs */
const LOOK = {
  exposure: 0.95,
  envIntensity: 0.65,
  sun: 3.6,
  fog: 0.0105
};

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/*  Small helpers                                                      */
/* ------------------------------------------------------------------ */

function isWebGLAvailable() {
  try {
    const canvas = document.createElement("canvas");
    const opts = { failIfMajorPerformanceCaveat: false };
    return Boolean(
      canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts)
    );
  } catch {
    return false;
  }
}

const std = (color, roughness = 0.7, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });

const metal = (color, roughness = 0.4, metalness = 0.9, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rgbk = (c, k) =>
  `rgb(${Math.max(0, Math.min(255, c[0] * k)) | 0},${Math.max(0, Math.min(255, c[1] * k)) | 0},${Math.max(0, Math.min(255, c[2] * k)) | 0})`;

function canvasTex(w, h, draw, opts = {}) {
  const { repeat, srgb = true, aniso = 1 } = opts;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d"), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = aniso;
  return tex;
}

/** clone a texture with its own repeat (shares the canvas) */
function tiled(tex, rx, ry) {
  const t = tex.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return t;
}

function speckle(ctx, w, h, rng, n, rgb, a0, a1, sz = 2) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = `rgba(${rgb},${a0 + rng() * (a1 - a0)})`;
    ctx.fillRect(rng() * w, rng() * h, sz * (0.5 + rng()), sz * (0.5 + rng()));
  }
}

function enableShadows(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      const transparent = m && m.transparent;
      o.castShadow = cast && !transparent;
      o.receiveShadow = receive;
    }
  });
  return obj;
}

const box = (w, h, d, mat, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
};
const cyl = (rt, rb, h, mat, seg = 18, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  return m;
};
const sphere = (r, mat, x = 0, y = 0, z = 0, ws = 16, hs = 12) => {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, ws, hs), mat);
  m.position.set(x, y, z);
  return m;
};

/** cylinder between two points */
function strut(a, b, r, mat, seg = 8) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return m;
}

function lathe(profile, mat, seg = 24) {
  return new THREE.Mesh(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg), mat);
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------ */
/*  Procedural textures                                                */
/* ------------------------------------------------------------------ */

function woodTexture(rng, base = [128, 82, 46], aniso = 1) {
  return canvasTex(
    512,
    512,
    (ctx, w, h) => {
      const planks = 6;
      const ph = h / planks;
      for (let i = 0; i < planks; i++) {
        const y0 = i * ph;
        ctx.fillStyle = rgbk(base, 0.78 + rng() * 0.4);
        ctx.fillRect(0, y0, w, ph);
        for (let j = 0; j < 60; j++) {
          const y = y0 + rng() * ph;
          ctx.strokeStyle = `rgba(30,14,5,${0.04 + rng() * 0.14})`;
          ctx.lineWidth = 0.5 + rng() * 1.5;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.bezierCurveTo(w * 0.3, y + (rng() - 0.5) * 7, w * 0.7, y + (rng() - 0.5) * 7, w, y + (rng() - 0.5) * 3);
          ctx.stroke();
        }
        if (rng() < 0.55) {
          const kx = rng() * w;
          const ky = y0 + ph * (0.3 + rng() * 0.4);
          const g = ctx.createRadialGradient(kx, ky, 1, kx, ky, 16);
          g.addColorStop(0, "rgba(25,10,3,0.6)");
          g.addColorStop(1, "rgba(25,10,3,0)");
          ctx.fillStyle = g;
          ctx.fillRect(kx - 18, ky - 18, 36, 36);
        }
        ctx.fillStyle = "rgba(12,5,2,0.85)";
        ctx.fillRect(0, y0, w, 2.5);
        ctx.fillStyle = "rgba(255,225,180,0.1)";
        ctx.fillRect(0, y0 + 2.5, w, 1.5);
      }
      speckle(ctx, w, h, rng, 600, "20,10,4", 0.05, 0.2, 2);
    },
    { aniso }
  );
}

/** brick wall, painted lime-wash over it, peeling at the bottom, damp stains, soot */
function wallTexture(rng, paint = [222, 196, 142], aniso = 1) {
  return canvasTex(
    512,
    512,
    (ctx, w, h) => {
      const rows = 12;
      const bh = h / rows;
      const bw = w / 5;
      ctx.fillStyle = "#a8a296";
      ctx.fillRect(0, 0, w, h);
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (bw / 2);
        for (let c = -1; c < 6; c++) {
          ctx.fillStyle = rgbk([156, 76, 50], 0.7 + rng() * 0.55);
          ctx.fillRect(c * bw + off + 2, r * bh + 2, bw - 4, bh - 4);
        }
      }
      const p = document.createElement("canvas");
      p.width = w;
      p.height = h;
      const pc = p.getContext("2d");
      pc.fillStyle = rgbk(paint, 1);
      pc.fillRect(0, 0, w, h);
      speckle(pc, w, h, rng, 1800, "90,70,40", 0.03, 0.12, 3);
      for (let i = 0; i < 70; i++) {
        const x = rng() * w;
        const len = 40 + rng() * 220;
        const g = pc.createLinearGradient(0, 0, 0, len);
        g.addColorStop(0, `rgba(70,50,28,${0.06 + rng() * 0.12})`);
        g.addColorStop(1, "rgba(70,50,28,0)");
        pc.fillStyle = g;
        pc.fillRect(x, rng() * h * 0.6, 2 + rng() * 8, len);
      }
      const damp = pc.createLinearGradient(0, h * 0.55, 0, h);
      damp.addColorStop(0, "rgba(60,45,25,0)");
      damp.addColorStop(1, "rgba(60,45,25,0.42)");
      pc.fillStyle = damp;
      pc.fillRect(0, h * 0.55, w, h * 0.45);
      pc.globalCompositeOperation = "destination-out";
      for (let i = 0; i < 16; i++) {
        const cx = rng() * w;
        const cy = h * (0.6 + rng() * 0.42);
        const R = 14 + rng() * 40;
        pc.beginPath();
        for (let k = 0; k < 14; k++) {
          const a = (k / 14) * TAU;
          const rr = R * (0.6 + rng() * 0.6);
          pc.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.8);
        }
        pc.closePath();
        pc.fill();
      }
      ctx.drawImage(p, 0, 0);
      speckle(ctx, w, h, rng, 900, "0,0,0", 0.03, 0.09, 2);
    },
    { aniso }
  );
}

function rustMetalTexture(rng, aniso = 1) {
  return canvasTex(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = rgbk([150, 152, 148], 1);
      ctx.fillRect(0, 0, w, h);
      speckle(ctx, w, h, rng, 1400, "70,70,70", 0.05, 0.25, 2);
      for (let i = 0; i < 40; i++) {
        const x = rng() * w;
        const g = ctx.createLinearGradient(0, 0, 0, 150);
        g.addColorStop(0, `rgba(140,70,30,${0.25 + rng() * 0.35})`);
        g.addColorStop(1, "rgba(140,70,30,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x, rng() * h, 3 + rng() * 12, 40 + rng() * 150);
      }
      for (let i = 0; i < 12; i++) {
        const cx = rng() * w;
        const cy = rng() * h;
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 14 + rng() * 22);
        g.addColorStop(0, "rgba(120,55,22,0.7)");
        g.addColorStop(1, "rgba(120,55,22,0)");
        ctx.fillStyle = g;
        ctx.fillRect(cx - 40, cy - 40, 80, 80);
      }
    },
    { aniso }
  );
}

function tarpTexture(rng, aniso = 1) {
  return canvasTex(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = "#1f5fa8";
      ctx.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 4) {
        ctx.fillStyle = `rgba(255,255,255,${0.03 + rng() * 0.05})`;
        ctx.fillRect(x, 0, 1, h);
      }
      for (let y = 0; y < h; y += 4) {
        ctx.fillStyle = `rgba(0,0,0,${0.03 + rng() * 0.05})`;
        ctx.fillRect(0, y, w, 1);
      }
      for (let i = 0; i < 26; i++) {
        const cx = rng() * w;
        const cy = rng() * h;
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 30 + rng() * 60);
        g.addColorStop(0, rng() < 0.5 ? "rgba(255,255,255,0.12)" : "rgba(0,10,40,0.2)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(cx - 100, cy - 100, 200, 200);
      }
      ctx.strokeStyle = "rgba(10,30,70,0.5)";
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 0, w, h);
      speckle(ctx, w, h, rng, 700, "10,20,40", 0.05, 0.2, 2);
    },
    { aniso }
  );
}

function valanceTexture(aniso = 1) {
  return canvasTex(
    256,
    64,
    (ctx, w, h) => {
      const n = 8;
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 2 ? "#f4ead2" : "#c1272d";
        ctx.fillRect((i * w) / n, 0, w / n, h);
      }
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.fillRect(0, 0, w, 5);
      ctx.fillStyle = "rgba(0,0,0,0.12)";
      ctx.fillRect(0, h - 4, w, 4);
    },
    { aniso }
  );
}

function asphaltTexture(rng, aniso = 1) {
  return canvasTex(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = "#3b3b3f";
      ctx.fillRect(0, 0, w, h);
      speckle(ctx, w, h, rng, 9000, "170,170,170", 0.03, 0.16, 1.6);
      speckle(ctx, w, h, rng, 6000, "0,0,0", 0.06, 0.25, 1.8);
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = `rgba(${rng() < 0.5 ? "20,20,24" : "90,90,92"},0.22)`;
        ctx.fillRect(rng() * w, rng() * h, 60 + rng() * 110, 30 + rng() * 70);
      }
      for (let i = 0; i < 6; i++) {
        ctx.strokeStyle = "rgba(8,8,10,0.6)";
        ctx.lineWidth = 1 + rng() * 1.4;
        ctx.beginPath();
        let x = rng() * w;
        let y = rng() * h;
        ctx.moveTo(x, y);
        for (let k = 0; k < 9; k++) {
          x += (rng() - 0.3) * 40;
          y += (rng() - 0.5) * 40;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      for (let i = 0; i < 4; i++) {
        const cx = rng() * w;
        const cy = rng() * h;
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 30);
        g.addColorStop(0, "rgba(0,0,0,0.4)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(cx - 32, cy - 32, 64, 64);
      }
    },
    { aniso }
  );
}

function footpathTexture(rng, aniso = 1) {
  return canvasTex(
    512,
    512,
    (ctx, w, h) => {
      const n = 4;
      const s = w / n;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          ctx.fillStyle = rgbk([156, 150, 138], 0.82 + rng() * 0.3);
          ctx.fillRect(x * s, y * s, s, s);
        }
      }
      speckle(ctx, w, h, rng, 5000, "60,55,48", 0.04, 0.2, 2);
      speckle(ctx, w, h, rng, 2000, "230,225,210", 0.03, 0.12, 2);
      ctx.fillStyle = "rgba(30,26,22,0.55)";
      for (let i = 0; i <= n; i++) {
        ctx.fillRect(i * s - 1.5, 0, 3, h);
        ctx.fillRect(0, i * s - 1.5, w, 3);
      }
      for (let i = 0; i < 12; i++) {
        const cx = rng() * w;
        const cy = rng() * h;
        const R = 10 + rng() * 40;
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R);
        g.addColorStop(0, rng() < 0.6 ? "rgba(40,30,20,0.3)" : "rgba(120,90,55,0.25)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      }
      for (let i = 0; i < 7; i++) {
        const cx = rng() * w;
        const cy = rng() * h;
        for (let k = 0; k < 8; k++) {
          ctx.fillStyle = `rgba(120,18,14,${0.35 + rng() * 0.3})`;
          ctx.beginPath();
          ctx.arc(cx + (rng() - 0.5) * 14, cy + (rng() - 0.5) * 14, 1 + rng() * 3, 0, TAU);
          ctx.fill();
        }
      }
      ctx.strokeStyle = "rgba(12,10,8,0.6)";
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        let x = rng() * w;
        let y = rng() * h;
        ctx.moveTo(x, y);
        for (let k = 0; k < 7; k++) {
          x += (rng() - 0.5) * 36;
          y += (rng() - 0.5) * 36;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
    { aniso }
  );
}

function curbTexture() {
  return canvasTex(
    128,
    32,
    (ctx, w, h) => {
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i % 2 ? "#e9e4d6" : "#1d1d1f";
        ctx.fillRect((i * w) / 4, 0, w / 4, h);
      }
      ctx.fillStyle = "rgba(60,45,30,0.35)";
      ctx.fillRect(0, h * 0.6, w, h * 0.4);
    },
    {}
  );
}

function facadeTexture(rng, wall, aniso = 1) {
  return canvasTex(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = rgbk(wall, 1);
      ctx.fillRect(0, 0, w, h);
      speckle(ctx, w, h, rng, 1400, "60,50,35", 0.03, 0.14, 3);
      for (let i = 0; i < 18; i++) {
        const x = rng() * w;
        const g = ctx.createLinearGradient(0, 0, 0, 170);
        g.addColorStop(0, `rgba(40,30,20,${0.08 + rng() * 0.16})`);
        g.addColorStop(1, "rgba(40,30,20,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x, rng() * 80, 3 + rng() * 10, 170);
      }
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      ctx.fillRect(0, h - 22, w, 22);
      ctx.fillStyle = "#6b4a2e";
      ctx.fillRect(58, 58, 140, 120);
      ctx.fillStyle = rng() < 0.4 ? "#ffd58a" : "#1a2230";
      ctx.fillRect(66, 66, 124, 104);
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fillRect(66, 66, 124, 18);
      ctx.strokeStyle = "#1c1410";
      ctx.lineWidth = 3;
      for (let x = 78; x < 190; x += 16) {
        ctx.beginPath();
        ctx.moveTo(x, 66);
        ctx.lineTo(x, 170);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(66, 118);
      ctx.lineTo(190, 118);
      ctx.stroke();
      ctx.fillStyle = "#c9c2b0";
      ctx.fillRect(50, 178, 156, 8);
      if (rng() < 0.5) {
        ctx.fillStyle = "#d9dde0";
        ctx.fillRect(168, 190, 50, 28);
        ctx.fillStyle = "#8a9096";
        ctx.fillRect(172, 196, 42, 4);
      }
    },
    { aniso }
  );
}

function shutterTexture(rng, color, aniso = 1) {
  return canvasTex(
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 6) {
        ctx.fillStyle = "rgba(0,0,0,0.28)";
        ctx.fillRect(0, y, w, 2);
        ctx.fillStyle = "rgba(255,255,255,0.1)";
        ctx.fillRect(0, y + 2, w, 1);
      }
      speckle(ctx, w, h, rng, 500, "0,0,0", 0.05, 0.2, 2);
    },
    { aniso }
  );
}

function posterTexture(rng, i) {
  const palette = [
    ["#f6d54a", "#c1272d", "COACHING"],
    ["#2e7d5b", "#f8f1d8", "SALE %"],
    ["#e8e1cf", "#1d3f8f", "MOBILE"],
    ["#d9534f", "#fff3c9", "ઉદ્ઘાટન"],
    ["#f4b393", "#4a1d0f", "MELO"],
    ["#34495e", "#ffdd57", "JOB"]
  ][i % 6];
  return canvasTex(128, 192, (ctx, w, h) => {
    ctx.fillStyle = palette[0];
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = palette[1];
    ctx.fillRect(0, 0, w, 40);
    ctx.fillStyle = palette[0];
    ctx.font = "bold 22px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(palette[2], w / 2, 28);
    ctx.fillStyle = palette[1];
    ctx.beginPath();
    ctx.arc(w / 2, 100, 30, 0, TAU);
    ctx.fill();
    for (let k = 0; k < 4; k++) ctx.fillRect(14, 148 + k * 9, w - 28 - rng() * 40, 4);
    speckle(ctx, w, h, rng, 300, "0,0,0", 0.05, 0.2, 2);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.fillRect(0, h - 10, w, 10);
  });
}

function packetTexture(rng, c1, c2, label) {
  return canvasTex(64, 96, (ctx, w, h) => {
    ctx.fillStyle = c1;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = c2;
    ctx.beginPath();
    ctx.moveTo(0, 30);
    ctx.quadraticCurveTo(w / 2, 10, w, 36);
    ctx.lineTo(w, 70);
    ctx.quadraticCurveTo(w / 2, 56, 0, 74);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = "bold 13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, w / 2, 52);
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    for (let y = 2; y < h; y += 4) ctx.fillRect(0, y, w, 1);
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(0, 0, w, 4);
    ctx.fillRect(0, h - 4, w, 4);
  });
}

function lungiTexture(rng) {
  return canvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = "#7d1f2b";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 16) {
      ctx.fillStyle = "rgba(255,240,210,0.55)";
      ctx.fillRect(i, 0, 3, h);
      ctx.fillRect(0, i, w, 3);
      ctx.fillStyle = "rgba(20,10,30,0.4)";
      ctx.fillRect(i + 8, 0, 5, h);
      ctx.fillRect(0, i + 8, w, 5);
    }
    speckle(ctx, w, h, rng, 300, "0,0,0", 0.05, 0.15, 2);
  });
}

function gamchhaTexture() {
  return canvasTex(64, 64, (ctx, w, h) => {
    ctx.fillStyle = "#f2eadb";
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 8) {
      ctx.fillStyle = "rgba(190,30,35,0.85)";
      ctx.fillRect(i, 0, 3, h);
      ctx.fillRect(0, i, w, 3);
    }
  });
}

function counterFrontTexture(rng, lang) {
  return canvasTex(1024, 256, (ctx, w, h) => {
    ctx.fillStyle = "#1f6f6a";
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 64) {
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(0, y, w, 3);
    }
    speckle(ctx, w, h, rng, 2600, "255,255,255", 0.02, 0.09, 3);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = "rgba(122,78,40,0.55)";
      ctx.fillRect(rng() * w, h * (0.55 + rng() * 0.45), 4 + rng() * 22, 2 + rng() * 6);
    }
    ctx.fillStyle = "#ffe29a";
    ctx.font = "bold 84px Outfit, sans-serif";
    ctx.textAlign = "center";
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 3;
    ctx.fillText(lang === "en" ? "KADAK  MEETHI  CHAI" : "કડક મીઠી ચા", w / 2, 128);
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#fff6d8";
    ctx.font = "600 38px Outfit, sans-serif";
    ctx.fillText(lang === "en" ? "Fresh Masala Chai • Biscuit • Khari" : "મસાલા ચા • બિસ્કિટ • ખારી", w / 2, 188);
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(0, h - 14, w, 14);
  });
}

function omFrameTexture() {
  return canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 80);
    g.addColorStop(0, "#ffb347");
    g.addColorStop(1, "#d9531e");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#fff0c4";
    ctx.font = "bold 78px serif";
    ctx.textAlign = "center";
    ctx.fillText("ૐ", 64, 88);
  });
}

function calendarTexture(rng) {
  return canvasTex(128, 192, (ctx, w, h) => {
    ctx.fillStyle = "#f8f3e3";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#a4262c";
    ctx.fillRect(0, 0, w, 90);
    ctx.fillStyle = "#ffd36a";
    ctx.beginPath();
    ctx.arc(w / 2, 46, 24, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#333";
    for (let r = 0; r < 5; r++) for (let c = 0; c < 7; c++) ctx.fillRect(12 + c * 15, 104 + r * 14, 8, 5);
    speckle(ctx, w, h, rng, 200, "0,0,0", 0.04, 0.12, 2);
  });
}

function steamTexture() {
  return canvasTex(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, "rgba(255,255,255,0.9)");
    g.addColorStop(0.5, "rgba(255,255,255,0.3)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function glowTexture(stops) {
  return canvasTex(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    stops.forEach(([o, c]) => g.addColorStop(o, c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function skyTexture() {
  return canvasTex(
    8,
    512,
    (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#2d5a9c");
      g.addColorStop(0.28, "#5f93cc");
      g.addColorStop(0.42, "#b9d0e4");
      g.addColorStop(0.485, "#ffe0ae");
      g.addColorStop(0.5, "#ffc98a");
      g.addColorStop(0.56, "#e8a874");
      g.addColorStop(1, "#8f6a4f");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },
    {}
  );
}

/* ------------------------------------------------------------------ */
/*  Dynamic canvases (data-driven - same data contract as before)      */
/* ------------------------------------------------------------------ */

function fitFont(ctx, text, maxW, size, weight = "bold", family = "Outfit, sans-serif") {
  let s = size;
  ctx.font = `${weight} ${s}px ${family}`;
  while (ctx.measureText(text).width > maxW && s > 18) {
    s -= 2;
    ctx.font = `${weight} ${s}px ${family}`;
  }
  return s;
}

function drawCupIcon(ctx, x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#fff1c4";
  ctx.beginPath();
  ctx.moveTo(-s, 0);
  ctx.lineTo(s, 0);
  ctx.quadraticCurveTo(s * 0.9, s * 1.1, 0, s * 1.15);
  ctx.quadraticCurveTo(-s * 0.9, s * 1.1, -s, 0);
  ctx.fill();
  ctx.strokeStyle = "#fff1c4";
  ctx.lineWidth = s * 0.16;
  ctx.beginPath();
  ctx.arc(s * 1.05, s * 0.4, s * 0.4, -1.2, 1.2);
  ctx.stroke();
  ctx.fillStyle = "#8a3b12";
  ctx.fillRect(-s * 0.9, 0, s * 1.8, s * 0.16);
  ctx.strokeStyle = "rgba(255,241,196,0.7)";
  ctx.lineWidth = s * 0.1;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath();
    ctx.moveTo(i * s * 0.5, -s * 0.2);
    ctx.bezierCurveTo(i * s * 0.5 - 8, -s * 0.7, i * s * 0.5 + 8, -s * 0.9, i * s * 0.5, -s * 1.3);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSignboardCanvas(canvas, vendorName, officeName, lang = "en") {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#b4281c");
  g.addColorStop(1, "#7f1a12");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(${Math.random() < 0.5 ? "255,220,170" : "0,0,0"},${Math.random() * 0.05})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 9, 1 + Math.random() * 2);
  }
  ctx.strokeStyle = "#ffcf3f";
  ctx.lineWidth = 12;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.strokeStyle = "rgba(255,230,160,0.6)";
  ctx.lineWidth = 3;
  ctx.strokeRect(34, 34, w - 68, h - 68);

  drawCupIcon(ctx, 120, 112, 38);
  drawCupIcon(ctx, w - 120, 112, 38);

  ctx.textAlign = "center";
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = "#fff0bd";
  const title = (vendorName || (lang === "en" ? "Chai Tapri" : "ચા ની કીટલી")).slice(0, 28);
  fitFont(ctx, title, w - 420, 96);
  ctx.fillText(title, w / 2, 134);
  ctx.fillStyle = "#ffd24a";
  const sub = (officeName || (lang === "en" ? "Fresh • Hot • Kadak" : "ગરમાગરમ • કડક • મીઠી")).slice(0, 38);
  fitFont(ctx, sub, w - 420, 42, "600");
  ctx.fillText(sub, w / 2, 192);
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function drawPatiyuCanvas(canvas, data) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#1b2622";
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.035})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 24 + Math.random() * 40, 5 + Math.random() * 8);
  }
  ctx.strokeStyle = "#d8a24a";
  ctx.lineWidth = 6;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  const en = data.lang === "en";
  ctx.textAlign = "center";
  ctx.fillStyle = "#fde68a";
  ctx.font = "bold 36px Outfit, sans-serif";
  ctx.fillText(en ? "CHAI TALLY BOARD" : "ચા હિસાબ પાટિયું", w / 2, 60);
  ctx.fillStyle = "#a7f3d0";
  ctx.font = "600 24px Outfit, sans-serif";
  ctx.fillText(data.monthLabel || "", w / 2, 94);
  ctx.strokeStyle = "rgba(253,230,138,0.35)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(36, 112);
  ctx.lineTo(w - 36, 112);
  ctx.stroke();

  const row = (y, label, value, color) => {
    ctx.textAlign = "left";
    ctx.fillStyle = "#d3dae0";
    ctx.font = "600 25px Outfit, sans-serif";
    ctx.fillText(label, 42, y);
    ctx.textAlign = "right";
    ctx.fillStyle = color;
    ctx.font = "bold 29px Outfit, sans-serif";
    ctx.fillText(value, w - 42, y);
  };
  row(158, en ? "Today (Morning + Afternoon)" : "આજની ચા", `${data.todayTotal} ${en ? "Cups" : "કપ"}`, "#fdba74");
  row(204, en ? "Morning Total" : "સવાર કુલ", `${data.morningTotal}`, "#fed7aa");
  row(250, en ? "Afternoon Total" : "બપોર કુલ", `${data.afternoonTotal}`, "#bae6fd");
  row(296, en ? "Month Total Cups" : "મહિનાના કુલ કપ", `${data.grandTotalCups}`, "#fde047");

  // chalk tally marks (groups of five) for today
  const tally = Math.min(data.todayTotal || 0, 30);
  ctx.strokeStyle = "rgba(255,255,255,0.88)";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  for (let i = 0; i < tally; i++) {
    const grp = Math.floor(i / 5);
    const k = i % 5;
    const gx = 44 + grp * 58;
    const gy = 322;
    ctx.beginPath();
    if (k < 4) {
      ctx.moveTo(gx + k * 10, gy);
      ctx.lineTo(gx + k * 10 + 1, gy + 24);
    } else {
      ctx.moveTo(gx - 4, gy + 20);
      ctx.lineTo(gx + 40, gy + 4);
    }
    ctx.stroke();
  }

  ctx.fillStyle = "rgba(16,185,129,0.2)";
  ctx.fillRect(32, 362, w - 64, 90);
  ctx.strokeStyle = "#34d399";
  ctx.lineWidth = 3;
  ctx.strokeRect(32, 362, w - 64, 90);
  ctx.textAlign = "center";
  ctx.fillStyle = "#a7f3d0";
  ctx.font = "600 21px Outfit, sans-serif";
  ctx.fillText(`${en ? "TOTAL BILL" : "કુલ બિલ"} (₹${data.ratePerCup}/${en ? "cup" : "કપ"})`, w / 2, 391);
  ctx.fillStyle = "#6ee7b7";
  ctx.font = "bold 42px Outfit, sans-serif";
  ctx.fillText(`₹${(data.grandTotalAmount || 0).toLocaleString("en-IN")}`, w / 2, 436);
}

function drawMenuCanvas(canvas, { lang, ratePerCup }) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#f4e2b4";
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 500; i++) {
    ctx.fillStyle = `rgba(120,80,30,${Math.random() * 0.07})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
  ctx.strokeStyle = "#9a3412";
  ctx.lineWidth = 6;
  ctx.strokeRect(6, 6, w - 12, h - 12);
  ctx.textAlign = "center";
  ctx.fillStyle = "#7c2d12";
  ctx.font = "bold 46px Outfit, sans-serif";
  ctx.fillText(lang === "en" ? "MENU" : "મેનુ", w / 2, 62);
  ctx.font = "bold 40px Outfit, sans-serif";
  ctx.fillText(lang === "en" ? "Masala Chai" : "મસાલા ચા", w / 2, 128);
  ctx.fillStyle = "#b45309";
  ctx.font = "bold 70px Outfit, sans-serif";
  ctx.fillText(`₹${ratePerCup}`, w / 2, 214);
  ctx.fillStyle = "#7c2d12";
  ctx.font = "600 26px Outfit, sans-serif";
  ctx.fillText(lang === "en" ? "per cup" : "એક કપ", w / 2, 252);
}

/* ------------------------------------------------------------------ */
/*  Shared materials                                                   */
/* ------------------------------------------------------------------ */

function makeShared(rng, aniso) {
  const S = {};
  S.woodTex = woodTexture(rng, [128, 82, 46], aniso);
  S.woodDarkTex = woodTexture(rng, [78, 48, 28], aniso);
  S.wood = std(0xffffff, 0.8, { map: S.woodTex, bumpMap: S.woodTex, bumpScale: 0.6 });
  S.woodDark = std(0xffffff, 0.85, { map: S.woodDarkTex, bumpMap: S.woodDarkTex, bumpScale: 0.6 });
  S.steel = metal(0xc6cacd, 0.32, 0.92);
  S.steelDull = metal(0x9ea3a7, 0.5, 0.85);
  S.alu = metal(0xb9bab6, 0.42, 0.88);
  S.soot = std(0x1a1816, 0.95);
  S.black = std(0x151515, 0.7);
  S.blackMetal = metal(0x202022, 0.5, 0.6);
  S.rubber = std(0x101010, 0.95);
  S.glass = new THREE.MeshPhysicalMaterial({
    color: 0xe8f4ff,
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    opacity: 0.26,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMapIntensity: 1.4
  });
  S.tea = std(0xb0611f, 0.3, { emissive: 0x2a1204, emissiveIntensity: 0.5 });
  S.foam = std(0xe0c08f, 0.9);
  S.clay = std(0xb2562b, 0.92);
  S.red = std(0xc1272d, 0.55);
  S.skin = (c) => std(c, 0.62);
  S.lungi = std(0xffffff, 0.9, { map: lungiTexture(rng) });
  S.gamchha = std(0xffffff, 0.95, { map: gamchhaTexture(), side: THREE.DoubleSide });
  S.steam = steamTexture();
  S.glow = glowTexture([
    [0, "rgba(255,220,150,1)"],
    [0.25, "rgba(255,190,100,0.55)"],
    [1, "rgba(255,160,60,0)"]
  ]);
  S.smoke = glowTexture([
    [0, "rgba(220,220,220,0.8)"],
    [0.5, "rgba(200,200,200,0.25)"],
    [1, "rgba(200,200,200,0)"]
  ]);
  return S;
}

/* ------------------------------------------------------------------ */
/*  Props                                                              */
/* ------------------------------------------------------------------ */

function makeChaiGlass(S, filled = true) {
  const g = new THREE.Group();
  const glass = lathe(
    [
      [0.0, 0],
      [0.024, 0],
      [0.026, 0.008],
      [0.032, 0.05],
      [0.036, 0.088]
    ],
    S.glass,
    20
  );
  const tea = lathe(
    [
      [0, 0.01],
      [0.024, 0.01],
      [0.032, 0.062],
      [0, 0.062]
    ],
    S.tea,
    20
  );
  const foam = cyl(0.031, 0.031, 0.004, S.foam, 18, 0, 0.063, 0);
  g.add(glass);
  if (filled) g.add(tea, foam);
  g.scale.setScalar(1.2);
  return g;
}

function makeKulhad(S) {
  return lathe(
    [
      [0, 0],
      [0.022, 0],
      [0.03, 0.02],
      [0.038, 0.07],
      [0.04, 0.076],
      [0.034, 0.076],
      [0.03, 0.02]
    ],
    new THREE.MeshStandardMaterial({ color: 0xb85a2c, roughness: 0.95, side: THREE.DoubleSide }),
    16
  );
}

function makeKettle(S) {
  const g = new THREE.Group();
  const lower = lathe(
    [
      [0, 0],
      [0.15, 0],
      [0.158, 0.03],
      [0.157, 0.1]
    ],
    S.soot,
    28
  );
  const upper = lathe(
    [
      [0.157, 0.1],
      [0.15, 0.22],
      [0.12, 0.27],
      [0.06, 0.295],
      [0, 0.3]
    ],
    S.alu,
    28
  );
  const lid = cyl(0.055, 0.06, 0.02, S.alu, 18, 0, 0.305, 0);
  const knob = sphere(0.018, S.black, 0, 0.33, 0, 12, 8);
  g.add(lower, upper, lid, knob);
  const spout = strut([0.13, 0.14, 0], [0.27, 0.3, 0], 0.016, S.alu, 10);
  g.add(spout);
  const hp = [
    [-0.15, 0.25, 0],
    [-0.27, 0.22, 0],
    [-0.28, 0.1, 0],
    [-0.155, 0.08, 0]
  ];
  for (let i = 0; i < hp.length - 1; i++) g.add(strut(hp[i], hp[i + 1], 0.012, S.black, 8));
  return g;
}

function makePan(S) {
  const g = new THREE.Group();
  const body = lathe(
    [
      [0, 0],
      [0.1, 0],
      [0.105, 0.02],
      [0.115, 0.11],
      [0.11, 0.112]
    ],
    new THREE.MeshStandardMaterial({ color: 0xb4b5b1, metalness: 0.85, roughness: 0.4, side: THREE.DoubleSide }),
    24
  );
  const liquid = cyl(0.108, 0.108, 0.004, S.tea, 24, 0, 0.088, 0);
  const foam = cyl(0.09, 0.09, 0.006, S.foam, 24, 0, 0.092, 0);
  foam.userData.foam = true;
  g.add(body, liquid, foam);
  g.add(strut([0.11, 0.1, 0], [0.44, 0.13, 0], 0.012, S.black, 8));
  return g;
}

function makeLadle(S) {
  const g = new THREE.Group();
  g.add(cyl(0.01, 0.01, 0.4, S.steel, 8, 0, -0.2, 0));
  const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 8, 0, TAU, 0, Math.PI / 2), S.steel);
  bowl.material = S.steel;
  bowl.rotation.x = Math.PI;
  bowl.position.y = -0.4;
  g.add(bowl);
  return g;
}

function makeStove(S) {
  const g = new THREE.Group();
  g.add(box(0.74, 0.05, 0.36, S.blackMetal, 0, 0.025, 0));
  const flames = [];
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x5fb4ff, transparent: true, opacity: 0.85, depthWrite: false });
  [-0.2, 0.2].forEach((x) => {
    g.add(cyl(0.07, 0.075, 0.03, S.steelDull, 20, x, 0.065, 0));
    for (let k = 0; k < 3; k++) {
      const arm = box(0.13, 0.018, 0.02, S.blackMetal, x, 0.1, 0);
      arm.rotation.y = (k * Math.PI) / 3;
      g.add(arm);
    }
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU;
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.009, 0.035, 6), flameMat);
      f.position.set(x + Math.cos(a) * 0.04, 0.098, Math.sin(a) * 0.04);
      f.userData.phase = Math.random() * 6;
      f.userData.dynamic = true;
      flames.push(f);
      g.add(f);
    }
  });
  g.userData.flames = flames;
  return g;
}

function makeLPG(S) {
  const g = new THREE.Group();
  const paint = std(0xb5231b, 0.45, { metalness: 0.2 });
  g.add(cyl(0.17, 0.17, 0.42, paint, 24, 0, 0.26, 0));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 10, 0, TAU, 0, Math.PI / 2), paint);
  dome.position.y = 0.47;
  g.add(dome);
  g.add(cyl(0.18, 0.18, 0.05, paint, 24, 0, 0.06, 0));
  g.add(cyl(0.12, 0.12, 0.04, paint, 20, 0, 0.0, 0));
  g.add(cyl(0.06, 0.06, 0.05, S.blackMetal, 12, 0, 0.66, 0));
  g.add(cyl(0.012, 0.012, 0.1, S.steel, 8, 0, 0.7, 0));
  return g;
}

function makeJar(S, { lid = 0xc1272d, fill = 0xd7a257, h = 0.24, r = 0.085 } = {}) {
  const g = new THREE.Group();
  g.add(cyl(r, r, h, S.glass, 22, 0, h / 2, 0));
  g.add(cyl(r * 0.92, r * 0.92, h * 0.7, std(fill, 0.85), 18, 0, h * 0.4, 0));
  for (let i = 0; i < 6; i++) {
    const bis = cyl(r * 0.34, r * 0.34, 0.012, std(fill, 0.8), 12, (Math.random() - 0.5) * r, h * 0.76 + i * 0.002, (Math.random() - 0.5) * r);
    bis.rotation.set((Math.random() - 0.5) * 0.4, Math.random() * 3, (Math.random() - 0.5) * 0.4);
    g.add(bis);
  }
  g.add(cyl(r * 1.04, r * 1.04, 0.028, std(lid, 0.4, { metalness: 0.5 }), 22, 0, h + 0.012, 0));
  g.add(cyl(0.012, 0.012, 0.018, S.black, 8, 0, h + 0.035, 0));
  return g;
}

function makeSteelCan(S, { r = 0.1, h = 0.36, handle = true } = {}) {
  const g = new THREE.Group();
  g.add(cyl(r, r * 1.03, h, S.steel, 22, 0, h / 2, 0));
  g.add(cyl(r * 0.62, r * 0.9, 0.06, S.steel, 22, 0, h + 0.02, 0));
  g.add(cyl(r * 0.66, r * 0.66, 0.025, S.steel, 18, 0, h + 0.065, 0));
  g.add(cyl(r * 1.04, r * 1.04, 0.012, S.steelDull, 22, 0, h * 0.2, 0));
  g.add(cyl(r * 1.04, r * 1.04, 0.012, S.steelDull, 22, 0, h * 0.8, 0));
  if (handle) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(r * 0.55, 0.008, 6, 14, Math.PI), S.steel);
    t.position.y = h + 0.075;
    g.add(t);
  }
  return g;
}

function makeMasalaBox(S, rng) {
  const g = new THREE.Group();
  g.add(cyl(0.1, 0.1, 0.07, S.steel, 24, 0, 0.035, 0));
  const cols = [0xd6a21f, 0xb3321a, 0x8b5a2b, 0x5a7a2a, 0xe2c27a, 0x3a2a1a];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU;
    g.add(cyl(0.028, 0.028, 0.012, std(cols[k], 0.95), 12, Math.cos(a) * 0.058, 0.074, Math.sin(a) * 0.058));
  }
  g.add(cyl(0.03, 0.03, 0.012, std(cols[0], 0.95), 12, 0, 0.074, 0));
  return g;
}

function makeThermos(S) {
  const g = new THREE.Group();
  g.add(cyl(0.065, 0.065, 0.3, S.steel, 18, 0, 0.15, 0));
  g.add(cyl(0.068, 0.068, 0.06, std(0x244f8f, 0.45, { metalness: 0.3 }), 18, 0, 0.33, 0));
  g.add(cyl(0.068, 0.068, 0.04, std(0x244f8f, 0.45, { metalness: 0.3 }), 18, 0, 0.02, 0));
  return g;
}

function makeTin(S, color) {
  const g = new THREE.Group();
  g.add(cyl(0.085, 0.085, 0.2, std(color, 0.5, { metalness: 0.4 }), 20, 0, 0.1, 0));
  g.add(cyl(0.088, 0.088, 0.02, S.steelDull, 20, 0, 0.21, 0));
  g.add(cyl(0.086, 0.086, 0.07, std(0xf4e7b8, 0.8), 20, 0, 0.1, 0));
  return g;
}

function makeMatka(S) {
  const g = new THREE.Group();
  const pot = lathe(
    [
      [0, 0],
      [0.1, 0.01],
      [0.2, 0.12],
      [0.22, 0.22],
      [0.17, 0.34],
      [0.1, 0.4],
      [0.12, 0.43],
      [0.115, 0.44]
    ],
    new THREE.MeshStandardMaterial({ color: 0xa8532c, roughness: 0.95, side: THREE.DoubleSide }),
    28
  );
  pot.position.y = 0.72;
  g.add(pot);
  // red cloth tied around the neck
  g.add(cyl(0.13, 0.14, 0.05, std(0xb2222a, 0.95), 20, 0, 1.0, 0));
  // iron stand
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.012, 8, 28), S.blackMetal);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.74;
  g.add(ring);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + 0.5;
    g.add(strut([Math.cos(a) * 0.15, 0.74, Math.sin(a) * 0.15], [Math.cos(a) * 0.2, 0, Math.sin(a) * 0.2], 0.012, S.blackMetal, 6));
  }
  // steel glass on the lid
  g.add(cyl(0.12, 0.12, 0.012, S.steelDull, 18, 0, 1.17, 0));
  g.add(cyl(0.04, 0.032, 0.09, S.steel, 14, 0, 1.22, 0));
  g.add(cyl(0.1, 0.1, 0.03, S.clay, 18, 0, 1.19, 0));
  return g;
}

function makeBench(S, len = 1.5) {
  const g = new THREE.Group();
  g.add(box(len, 0.05, 0.32, S.wood, 0, 0.375, 0));
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sz) => {
      g.add(box(0.06, 0.35, 0.06, S.woodDark, sx * (len / 2 - 0.1), 0.175, sz * 0.12));
    });
    g.add(box(0.05, 0.05, 0.3, S.woodDark, sx * (len / 2 - 0.1), 0.16, 0));
  });
  g.add(box(len - 0.2, 0.04, 0.04, S.woodDark, 0, 0.12, 0));
  return g;
}

function makeStool(S, color) {
  const g = new THREE.Group();
  const m = std(color, 0.45);
  g.add(cyl(0.17, 0.16, 0.04, m, 20, 0, 0.42, 0));
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU + Math.PI / 4;
    g.add(strut([Math.cos(a) * 0.12, 0.41, Math.sin(a) * 0.12], [Math.cos(a) * 0.18, 0, Math.sin(a) * 0.18], 0.015, m, 6));
  }
  const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.01, 6, 20), m);
  ringM.rotation.x = Math.PI / 2;
  ringM.position.y = 0.2;
  g.add(ringM);
  return g;
}

function makePlasticChair(S, color) {
  const g = new THREE.Group();
  const m = std(color, 0.42);
  g.add(box(0.44, 0.035, 0.42, m, 0, 0.44, 0));
  const back = box(0.44, 0.34, 0.03, m, 0, 0.66, -0.2);
  back.rotation.x = -0.12;
  g.add(back);
  for (let k = 0; k < 4; k++) {
    const sx = k < 2 ? -1 : 1;
    const sz = k % 2 ? -1 : 1;
    g.add(strut([sx * 0.19, 0.43, sz * 0.18], [sx * 0.23, 0, sz * 0.22], 0.016, m, 6));
  }
  [-1, 1].forEach((sx) => g.add(box(0.03, 0.03, 0.34, m, sx * 0.22, 0.6, -0.02)));
  return g;
}

function makeDustbin(S) {
  const g = new THREE.Group();
  g.add(cyl(0.27, 0.23, 0.72, std(0x2c5fa8, 0.55), 22, 0, 0.36, 0));
  g.add(cyl(0.285, 0.285, 0.04, std(0x234b86, 0.55), 22, 0, 0.73, 0));
  g.add(cyl(0.27, 0.27, 0.025, std(0x1f4175, 0.6), 22, 0, 0.77, 0));
  [0.2, 0.5].forEach((y) => g.add(cyl(0.272, 0.272, 0.02, std(0x234b86, 0.55), 22, 0, y, 0)));
  return g;
}

function makeWheel(R, S, withSpokes = true) {
  const g = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.TorusGeometry(R, 0.016, 8, 36), S.rubber);
  g.add(tire);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R - 0.02, 0.006, 6, 36), S.steel);
  g.add(rim);
  const hubM = cyl(0.02, 0.02, 0.06, S.steel, 10);
  hubM.rotation.x = Math.PI / 2;
  g.add(hubM);
  if (withSpokes) {
    const pts = [];
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * TAU;
      pts.push(0, 0, k % 2 ? 0.012 : -0.012, Math.cos(a) * (R - 0.02), Math.sin(a) * (R - 0.02), 0);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xbcbcbc })));
  }
  return g;
}

function makeBicycle(S, withCans = true) {
  const g = new THREE.Group();
  const frameM = metal(0x7e1a17, 0.4, 0.5);
  const wy = 0.34;
  const fw = makeWheel(0.34, S);
  fw.position.set(0.55, wy, 0);
  const rw = makeWheel(0.34, S);
  rw.position.set(-0.55, wy, 0);
  g.add(fw, rw);
  const bb = [-0.1, 0.3, 0];
  const seat = [-0.2, 0.86, 0];
  const head = [0.42, 0.86, 0];
  [
    [[-0.55, wy, 0.04], bb],
    [[-0.55, wy, -0.04], bb],
    [bb, [0.42, 0.62, 0]],
    [bb, seat],
    [[-0.2, 0.8, 0], [0.4, 0.84, 0]],
    [[-0.55, wy, 0.04], [-0.2, 0.8, 0.01]],
    [[-0.55, wy, -0.04], [-0.2, 0.8, -0.01]],
    [[0.55, wy, 0.04], [0.45, 0.9, 0.0]],
    [[0.55, wy, -0.04], [0.45, 0.9, 0.0]],
    [[0.42, 0.97, -0.28], [0.42, 0.97, 0.28]],
    [[0.45, 0.9, 0], [0.42, 0.97, 0]]
  ].forEach(([a, b]) => g.add(strut(a, b, 0.014, frameM, 6)));
  g.add(box(0.26, 0.05, 0.1, S.black, -0.22, 0.9, 0));
  const carrier = box(0.5, 0.02, 0.18, S.blackMetal, -0.68, 0.72, 0);
  g.add(carrier);
  g.add(strut([-0.55, 0.34, 0], [-0.9, 0.72, 0], 0.008, S.blackMetal, 5));
  if (withCans) {
    [-1, 1].forEach((sz) => {
      const can = makeSteelCan(S, { r: 0.085, h: 0.34, handle: false });
      can.position.set(-0.68, 0.73, sz * 0.12);
      g.add(can);
    });
  }
  return g;
}

/* ------------------------------------------------------------------ */
/*  People                                                             */
/* ------------------------------------------------------------------ */

/**
 * Proportioned human with pivoting shoulders / elbows (so arms can stir, sip and rest).
 * Local origin = hips. +Z is the front of the person.
 */
function createPerson(o, S) {
  const {
    skin = 0xb27a52,
    shirt = 0xe8e0cf,
    lower = 0x3a3f4a,
    hair = 0x15110d,
    scale = 0.93,
    sitting = false,
    lungi = false,
    topi = false,
    gamchha = false,
    moustache = true,
    sleeves = "short",
    seatHeight = 0.45
  } = o;
  const root = new THREE.Group();
  const skinM = S.skin(skin);
  const shirtM = std(shirt, 0.88);
  const lowerM = lungi ? S.lungi : std(lower, 0.9);
  const g = new THREE.Group();
  root.add(g);

  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.56, 20), shirtM);
  torso.position.y = 0.27;
  torso.scale.z = 0.76;
  g.add(torso);
  [-1, 1].forEach((s) => g.add(sphere(0.066, shirtM, s * 0.168, 0.5, 0, 12, 8)));
  g.add(cyl(0.048, 0.052, 0.1, skinM, 12, 0, 0.6, 0));

  const head = new THREE.Group();
  head.position.y = 0.73;
  g.add(head);
  const skull = sphere(0.1, skinM, 0, 0, 0, 20, 14);
  skull.scale.set(1, 1.14, 1.04);
  head.add(skull);
  head.add(sphere(0.02, skinM, 0, -0.01, 0.105, 8, 6));
  [-1, 1].forEach((s) => {
    const ear = sphere(0.026, skinM, s * 0.1, 0, 0, 8, 6);
    ear.scale.set(0.5, 1, 0.8);
    head.add(ear);
    head.add(sphere(0.011, std(0xf4f1ea, 0.4), s * 0.036, 0.022, 0.088, 8, 6));
    head.add(sphere(0.006, S.black, s * 0.036, 0.022, 0.097, 6, 4));
    head.add(box(0.05, 0.007, 0.012, std(hair, 0.9), s * 0.037, 0.05, 0.092));
  });
  const hairM = std(hair, 0.9);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.108, 20, 10, 0, TAU, 0, Math.PI * 0.46), hairM);
  cap.position.set(0, 0.012, -0.006);
  cap.scale.set(1, 1.1, 1.06);
  head.add(cap);
  if (moustache) head.add(box(0.075, 0.014, 0.02, hairM, 0, -0.038, 0.098));
  if (topi) {
    const topiM = std(0xf1ede2, 0.92);
    const t = cyl(0.108, 0.1, 0.07, topiM, 20, 0, 0.1, 0);
    t.scale.z = 1.05;
    head.add(t);
    const brim = box(0.2, 0.05, 0.02, topiM, 0, 0.1, 0.1);
    brim.rotation.x = -0.2;
    head.add(brim);
  }

  const makeArm = (side) => {
    const sh = new THREE.Group();
    sh.position.set(side * 0.2, 0.5, 0);
    const sleeveM = sleeves === "long" ? shirtM : shirtM;
    sh.add(cyl(0.044, 0.04, 0.27, sleeveM, 12, 0, -0.135, 0));
    const el = new THREE.Group();
    el.position.y = -0.27;
    el.add(cyl(0.038, 0.03, 0.25, sleeves === "long" ? shirtM : skinM, 12, 0, -0.125, 0));
    el.add(sphere(0.036, skinM, 0, -0.265, 0, 10, 8));
    sh.add(el);
    g.add(sh);
    return { sh, el };
  };
  const armR = makeArm(1);
  const armL = makeArm(-1);

  const makeLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.085, 0, 0);
    const thigh = cyl(0.078, 0.062, 0.46, lowerM, 12, 0, -0.23, 0);
    const knee = new THREE.Group();
    knee.position.y = -0.46;
    const shin = cyl(0.06, 0.045, 0.46, lungi ? S.skin(skin) : lowerM, 12, 0, -0.23, 0);
    const foot = box(0.095, 0.05, 0.22, std(0x2a2118, 0.8), 0, -0.47, 0.05);
    knee.add(shin, foot);
    hip.add(thigh, knee);
    if (sitting) {
      hip.rotation.x = -Math.PI / 2 + 0.05;
      knee.rotation.x = Math.PI / 2 - 0.05;
    }
    g.add(hip);
    return { hip, knee };
  };
  const legR = makeLeg(1);
  const legL = makeLeg(-1);

  let skirt = null;
  if (lungi) {
    skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.23, 0.78, 22, 1, true), new THREE.MeshStandardMaterial({ map: S.lungi.map, roughness: 0.9, side: THREE.DoubleSide }));
    skirt.position.y = -0.4;
    skirt.scale.z = 0.85;
    skirt.visible = !sitting;
    g.add(skirt);
  }
  const waist = cyl(0.16, 0.16, 0.06, lowerM, 20, 0, 0.0, 0);
  waist.scale.z = 0.8;
  g.add(waist);

  if (gamchha) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.03), S.gamchha);
    t.position.set(-0.17, 0.4, 0.05);
    t.rotation.z = 0.1;
    g.add(t);
    const t2 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.03), S.gamchha);
    t2.position.set(-0.12, 0.59, 0.03);
    t2.rotation.z = -0.4;
    g.add(t2);
  }

  root.scale.setScalar(scale);
  g.position.y = sitting ? (seatHeight + 0.073) / scale : 0.98;
  const setPose = (sit, seat = 0.45) => {
    [legR, legL].forEach((l) => {
      l.hip.rotation.x = sit ? -Math.PI / 2 + 0.05 : 0;
      l.knee.rotation.x = sit ? Math.PI / 2 - 0.05 : 0;
    });
    if (skirt) skirt.visible = !sit;
    g.position.y = sit ? (seat + 0.073) / scale : 0.98;
    g.rotation.set(0, 0, 0);
  };
  /* walking cycle: ph = phase, amt = 0 (idle) .. 1 (walking) */
  const walk = (ph, amt) => {
    const s = Math.sin(ph) * amt;
    legR.hip.rotation.x = s * 0.6;
    legL.hip.rotation.x = -s * 0.6;
    legR.knee.rotation.x = Math.max(0, -Math.sin(ph + 0.9)) * 0.7 * amt;
    legL.knee.rotation.x = Math.max(0, Math.sin(ph + 0.9)) * 0.7 * amt;
    armR.sh.rotation.set(-s * 0.5, 0, -0.08);
    armL.sh.rotation.set(s * 0.5, 0, 0.08);
    armR.el.rotation.set(-0.05 - 0.2 * amt, 0, 0);
    armL.el.rotation.set(-0.05 - 0.2 * amt, 0, 0);
    g.position.y = 0.98 + Math.abs(Math.cos(ph)) * 0.012 * amt;
  };
  g.userData = { armR, armL, head };
  root.userData = { armR, armL, head, body: g, setPose, walk, dynamic: true };
  return root;
}

/* ------------------------------------------------------------------ */
/*  Vehicles                                                           */
/* ------------------------------------------------------------------ */

function makeAutoRickshaw(S, bodyColor = 0xf0c02a) {
  const g = new THREE.Group();
  const paint = std(bodyColor, 0.4, { metalness: 0.15 });
  const green = std(0x2f8a4a, 0.45, { metalness: 0.15 });
  const hoodM = std(0x181a1d, 0.85);
  // floor + lower cabin
  g.add(box(1.7, 0.08, 1.25, S.blackMetal, -0.15, 0.32, 0));
  [-1, 1].forEach((s) => {
    g.add(box(1.5, 0.46, 0.05, green, -0.3, 0.62, s * 0.62));
    g.add(box(1.5, 0.2, 0.052, paint, -0.3, 0.95, s * 0.62));
  });
  g.add(box(0.05, 0.7, 1.25, green, -0.98, 0.68, 0));
  // seat
  g.add(box(0.5, 0.18, 1.0, S.black, -0.62, 0.52, 0));
  g.add(box(0.1, 0.3, 1.0, S.black, -0.88, 0.7, 0));
  g.add(box(0.36, 0.16, 0.5, S.black, 0.32, 0.5, 0));
  // black rubber hood (curved roof)
  const prof = new THREE.Shape();
  prof.moveTo(-1.08, 1.0);
  prof.quadraticCurveTo(-1.1, 1.62, -0.7, 1.7);
  prof.lineTo(0.55, 1.7);
  prof.quadraticCurveTo(0.8, 1.66, 0.82, 1.5);
  prof.lineTo(0.78, 1.46);
  prof.lineTo(0.55, 1.62);
  prof.lineTo(-0.7, 1.62);
  prof.quadraticCurveTo(-1.0, 1.55, -1.0, 1.0);
  const hoodGeo = new THREE.ExtrudeGeometry(prof, { depth: 1.34, bevelEnabled: false });
  hoodGeo.translate(0, 0, -0.67);
  g.add(new THREE.Mesh(hoodGeo, hoodM));
  [
    [0.7, 1.55, 0.62],
    [0.7, 1.55, -0.62],
    [-0.95, 1.4, 0.62],
    [-0.95, 1.4, -0.62]
  ].forEach(([x, y, z]) => g.add(strut([x, 0.95, z], [x, y, z], 0.018, S.blackMetal, 6)));
  // windscreen
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.62), S.glass);
  ws.position.set(0.74, 1.2, 0);
  ws.rotation.y = Math.PI / 2;
  ws.rotation.z = -0.22;
  g.add(ws);
  // nose, front fender, handle bar, headlight
  const nose = box(0.55, 0.42, 0.5, paint, 1.0, 0.55, 0);
  nose.rotation.z = -0.12;
  g.add(nose);
  g.add(box(0.5, 0.04, 0.55, green, 1.02, 0.78, 0));
  g.add(strut([0.55, 0.9, 0], [0.75, 1.05, 0], 0.02, S.blackMetal, 6));
  g.add(strut([0.7, 1.05, -0.28], [0.7, 1.05, 0.28], 0.015, S.blackMetal, 6));
  const lamp = sphere(0.08, new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffe9a8, emissiveIntensity: 1.2 }), 1.28, 0.68, 0, 14, 10);
  g.add(lamp);
  // wheels
  const wheelM = S.rubber;
  [[1.1, 0.26, 0], [-0.7, 0.26, 0.55], [-0.7, 0.26, -0.55]].forEach(([x, y, z], i) => {
    const w = new THREE.Group();
    const tire = cyl(0.26, 0.26, i ? 0.14 : 0.12, wheelM, 22);
    tire.rotation.x = Math.PI / 2;
    const hub = cyl(0.12, 0.12, i ? 0.16 : 0.14, S.steelDull, 14);
    hub.rotation.x = Math.PI / 2;
    w.add(tire, hub);
    w.position.set(x, y, z);
    g.add(w);
    if (i === 0) g.add(strut([1.1, 0.26, 0], [0.9, 0.7, 0], 0.025, S.blackMetal, 6));
  });
  const plate = box(0.02, 0.08, 0.2, std(0xf5f5f5, 0.6), -1.02, 0.62, 0.0);
  g.add(plate);
  // tail light
  g.add(sphere(0.03, std(0xff2020, 0.3, { emissive: 0xff1010, emissiveIntensity: 0.8 }), -1.03, 0.85, 0.4, 8, 6));
  g.add(sphere(0.03, std(0xff2020, 0.3, { emissive: 0xff1010, emissiveIntensity: 0.8 }), -1.03, 0.85, -0.4, 8, 6));
  g.userData.lamp = lamp;
  return g;
}

function makeScooter(S, color = 0x2a56a8) {
  const g = new THREE.Group();
  const paint = std(color, 0.35, { metalness: 0.25 });
  [[0.52, 0.2], [-0.48, 0.2]].forEach(([x, y]) => {
    const t = cyl(0.2, 0.2, 0.1, S.rubber, 20);
    t.rotation.x = Math.PI / 2;
    const hub = cyl(0.1, 0.1, 0.12, S.steelDull, 12);
    hub.rotation.x = Math.PI / 2;
    const w = new THREE.Group();
    w.add(t, hub);
    w.position.set(x, y, 0);
    g.add(w);
  });
  g.add(box(0.95, 0.14, 0.34, paint, -0.12, 0.34, 0));
  g.add(box(0.5, 0.36, 0.36, paint, -0.52, 0.45, 0));
  const shield = box(0.08, 0.7, 0.34, paint, 0.34, 0.6, 0);
  shield.rotation.z = -0.18;
  g.add(shield);
  g.add(box(0.5, 0.07, 0.3, S.black, -0.2, 0.55, 0));
  g.add(strut([0.5, 0.2, 0], [0.34, 0.92, 0], 0.016, S.blackMetal, 6));
  g.add(strut([0.34, 0.95, -0.3], [0.34, 0.95, 0.3], 0.014, S.blackMetal, 6));
  g.add(sphere(0.07, new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffe9a8, emissiveIntensity: 1.2 }), 0.46, 0.9, 0, 12, 8));
  g.add(box(0.5, 0.04, 0.3, S.blackMetal, -0.05, 0.22, 0));
  return g;
}

/* ------------------------------------------------------------------ */
/*  Animals / nature                                                   */
/* ------------------------------------------------------------------ */

function makeDog(S) {
  const g = new THREE.Group();
  const fur = std(0xb98a52, 0.95);
  const dark = std(0x6e4a2a, 0.95);
  const body = sphere(0.2, fur, 0, 0.16, 0, 16, 12);
  body.scale.set(1.55, 0.8, 0.9);
  const head = new THREE.Group();
  head.position.set(0.36, 0.12, 0.08);
  const skull = sphere(0.11, fur, 0, 0, 0, 14, 10);
  skull.scale.set(1.1, 0.9, 0.95);
  const snout = sphere(0.06, fur, 0.1, -0.03, 0, 10, 8);
  snout.scale.set(1.4, 0.8, 0.9);
  const nose = sphere(0.018, S.black, 0.17, -0.02, 0, 6, 4);
  const ear = sphere(0.055, dark, -0.02, 0.03, 0.1, 8, 6);
  ear.scale.set(0.6, 1, 0.4);
  const ear2 = ear.clone();
  ear2.position.z = -0.1;
  head.add(skull, snout, nose, ear, ear2);
  const tail = strut([-0.28, 0.14, 0], [-0.46, 0.12, 0.12], 0.025, fur, 6);
  g.add(body, head, tail);
  [[0.22, 0.05, 0.16], [0.22, 0.05, -0.1], [-0.15, 0.05, 0.18]].forEach(([x, y, z]) => {
    const p = sphere(0.045, fur, x, y, z, 8, 6);
    p.scale.set(1.5, 0.7, 0.8);
    g.add(p);
  });
  g.userData.body = body;
  return g;
}

function makeCrow(S) {
  const g = new THREE.Group();
  const m = std(0x121214, 0.6, { metalness: 0.15 });
  const body = sphere(0.09, m, 0, 0.12, 0, 12, 8);
  body.scale.set(1.5, 1, 0.85);
  const head = new THREE.Group();
  head.position.set(0.12, 0.2, 0);
  head.add(sphere(0.045, m, 0, 0, 0, 10, 8));
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.07, 6), std(0x2a2a2a, 0.5));
  beak.rotation.z = -Math.PI / 2;
  beak.position.set(0.07, -0.005, 0);
  head.add(beak);
  head.add(sphere(0.008, std(0xffffff, 0.3), 0.03, 0.012, 0.03, 4, 4));
  const tail = box(0.16, 0.012, 0.06, m, -0.16, 0.1, 0);
  tail.rotation.z = 0.25;
  g.add(body, head, tail);
  g.add(strut([0.0, 0.05, 0.02], [0, 0, 0.02], 0.007, S.black, 4));
  g.add(strut([0.0, 0.05, -0.02], [0, 0, -0.02], 0.007, S.black, 4));
  g.userData.head = head;
  return g;
}

function makeTree(rng, scale = 1) {
  const g = new THREE.Group();
  const bark = std(0x4a3626, 0.95);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 3.6, 10), bark);
  trunk.position.y = 1.8;
  g.add(trunk);
  [[-0.8, 3.4, 0.4, 0.3, 1.3], [0.9, 3.5, -0.2, -0.3, 1.2], [0.1, 3.8, -0.9, 0.1, 1.1]].forEach(([dx, y, dz, rz, l]) => {
    const b = cyl(0.1, 0.17, l * 1.4, bark, 7);
    b.position.set(dx * 0.5, y, dz * 0.5);
    b.rotation.z = rz * 2;
    g.add(b);
  });
  const leaves = [std(0x3f6b2a, 0.9), std(0x4f7d32, 0.9), std(0x2f5a24, 0.9), std(0x5f8a3a, 0.9)];
  for (let i = 0; i < 26; i++) {
    const a = rng() * TAU;
    const r = 0.6 + rng() * 2.2;
    const s = 0.9 + rng() * 1.1;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 1), leaves[(rng() * 4) | 0]);
    m.position.set(Math.cos(a) * r, 4.4 + rng() * 2.6, Math.sin(a) * r);
    m.scale.y = 0.75;
    g.add(m);
  }
  g.scale.setScalar(scale);
  return g;
}

/* ------------------------------------------------------------------ */
/*  City life: signs, lamps, car, neighbour stalls, traffic, visitors  */
/* ------------------------------------------------------------------ */

function signTexture(text, bg, fg, trim = "#ffd24a") {
  return canvasTex(512, 128, (ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) {
      ctx.fillStyle = `rgba(${Math.random() < 0.5 ? "255,255,255" : "0,0,0"},${Math.random() * 0.06})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 8, 1.5);
    }
    ctx.strokeStyle = trim;
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 2;
    fitFont(ctx, text, w - 56, 62);
    ctx.fillText(text, w / 2, h / 2 + 3);
  });
}

function glowSprite(S, color, size, opacity = 0.8) {
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: S.glow, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity })
  );
  s.scale.set(size, size, 1);
  s.userData.noPick = true;
  return s;
}

function makeLamp(S) {
  const g = new THREE.Group();
  const m = std(0x4b4f55, 0.6, { metalness: 0.6 });
  g.add(cyl(0.06, 0.1, 5.2, m, 10, 0, 2.6, 0));
  g.add(strut([0, 5.0, 0], [0, 5.35, 0.9], 0.04, m, 6));
  g.add(box(0.55, 0.1, 0.26, new THREE.MeshStandardMaterial({ color: 0xfff1cf, emissive: 0xffd89a, emissiveIntensity: 1.1 }), 0, 5.33, 1.0));
  const gl = glowSprite(S, 0xffd9a0, 1.8, 0.55);
  gl.position.set(0, 5.25, 1.0);
  g.add(gl);
  return g;
}

function makeCar(S, color = 0xf2f2f0) {
  const g = new THREE.Group();
  const paint = std(color, 0.28, { metalness: 0.35 });
  const dark = std(0x16181b, 0.6);
  const tint = new THREE.MeshPhysicalMaterial({ color: 0x1b2733, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.4, depthWrite: false });
  g.add(box(3.7, 0.5, 1.64, paint, 0, 0.55, 0));
  const hood = box(1.0, 0.1, 1.56, paint, 1.28, 0.84, 0);
  hood.rotation.z = -0.07;
  const trunk = box(0.8, 0.1, 1.56, paint, -1.45, 0.85, 0);
  trunk.rotation.z = 0.05;
  g.add(hood, trunk);
  g.add(box(1.9, 0.55, 1.5, tint, -0.1, 1.1, 0));
  [-1, 1].forEach((sz) => {
    [-1.02, 0.82, -0.1].forEach((x) => g.add(box(0.07, 0.58, 0.06, paint, x, 1.1, sz * 0.75)));
  });
  g.add(box(2.0, 0.06, 1.56, paint, -0.1, 1.4, 0));
  // interior
  [-1, 1].forEach((sz) => {
    g.add(box(0.5, 0.1, 0.5, dark, 0.1, 0.57, sz * 0.4));
    g.add(box(0.1, 0.5, 0.5, dark, -0.15, 0.9, sz * 0.4));
  });
  g.add(box(0.5, 0.1, 1.3, dark, -0.75, 0.57, 0));
  g.add(box(0.1, 0.5, 1.3, dark, -1.0, 0.85, 0));
  g.add(box(0.3, 0.2, 1.4, dark, 0.72, 0.9, 0));
  const wheelSteer = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.015, 6, 16), dark);
  wheelSteer.position.set(0.52, 1.0, 0.4);
  wheelSteer.rotation.y = Math.PI / 2;
  wheelSteer.rotation.x = 0.3;
  g.add(wheelSteer);
  // wheels
  [[1.15, 0.79], [1.15, -0.79], [-1.15, 0.79], [-1.15, -0.79]].forEach(([x, z]) => {
    const t = cyl(0.3, 0.3, 0.22, S.rubber, 22);
    t.rotation.x = Math.PI / 2;
    const hub = cyl(0.17, 0.17, 0.24, S.steelDull, 14);
    hub.rotation.x = Math.PI / 2;
    const w = new THREE.Group();
    w.add(t, hub);
    w.position.set(x, 0.3, z);
    g.add(w);
  });
  const headM = new THREE.MeshStandardMaterial({ color: 0xfff6dc, emissive: 0xffeeb8, emissiveIntensity: 0.9 });
  const tailM = new THREE.MeshStandardMaterial({ color: 0xa01010, emissive: 0xff1818, emissiveIntensity: 0.7 });
  [-1, 1].forEach((sz) => {
    g.add(box(0.06, 0.14, 0.34, headM, 1.86, 0.7, sz * 0.55));
    g.add(box(0.06, 0.14, 0.3, tailM, -1.86, 0.72, sz * 0.55));
  });
  g.add(box(0.12, 0.18, 1.6, dark, 1.88, 0.4, 0));
  g.add(box(0.12, 0.18, 1.6, dark, -1.88, 0.4, 0));
  g.add(box(0.02, 0.12, 0.4, std(0xf4f4ee, 0.5), -1.94, 0.5, 0));
  return g;
}

function makeUmbrella(S, cA, cB, r = 1.6, ox = 0) {
  const g = new THREE.Group();
  const tex = canvasTex(256, 16, (ctx, w, h) => {
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? cB : cA;
      ctx.fillRect((i * w) / 8, 0, w / 8, h);
    }
  });
  const canopy = new THREE.Mesh(new THREE.ConeGeometry(r, 0.5, 16, 1, true), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide }));
  canopy.position.set(-ox, 2.4, 0);
  g.add(canopy);
  g.add(cyl(0.025, 0.025, 2.65, S.blackMetal, 8, 0, 1.32, 0));
  g.add(strut([0, 2.3, 0], [-ox, 2.62, 0], 0.02, S.blackMetal, 6));
  return g;
}

function makeCart(S, w = 2.2, d = 0.95) {
  const g = new THREE.Group();
  g.add(box(w, 0.08, d, S.wood, 0, 0.92, 0));
  g.add(box(w - 0.04, 0.5, d - 0.05, S.woodDark, 0, 0.63, 0));
  [-1, 1].forEach((sx) => {
    g.add(box(0.07, 0.38, 0.07, S.wood, sx * (w / 2 - 0.06), 0.19, d / 2 - 0.06));
    g.add(strut([sx * (w / 2 - 0.06), 0.45, -d / 2], [sx * (w / 2 - 0.06), 0.62, -d / 2 - 0.9], 0.025, S.woodDark, 6));
    const wh = makeWheel(0.42, S);
    wh.rotation.y = Math.PI / 2;
    wh.position.set(sx * (w / 2 + 0.04), 0.42, -d * 0.08);
    g.add(wh);
  });
  g.userData.top = 0.96;
  return g;
}

function snackStrands(S, rng, parent, xs, yTop, z, labels = ["MINT", "PAAN", "SWEET"]) {
  const cols = [["#2f9a54", "#fff07a"], ["#d2282e", "#ffd23f"], ["#2a63b5", "#f2f2f2"]];
  const mats = cols.map(([a, b], i) => std(0xffffff, 0.45, { map: packetTexture(rng, a, b, labels[i % labels.length]), side: THREE.DoubleSide }));
  const pg = new THREE.BoxGeometry(0.1, 0.15, 0.012);
  const list = [];
  xs.forEach((x, si) => {
    const s = new THREE.Group();
    s.position.set(x, yTop, z);
    s.add(strut([0, 0, 0], [0, -0.9, 0], 0.004, S.black, 3));
    for (let k = 0; k < 5; k++) {
      const p = new THREE.Mesh(pg, mats[(si + k) % 3]);
      p.position.set(0, -0.14 - k * 0.17, 0);
      p.rotation.y = (rng() - 0.5) * 0.5;
      s.add(p);
    }
    s.userData.dynamic = true;
    parent.add(s);
    list.push(s);
  });
  return list;
}

function restPose(person, seated = true) {
  const { armR, armL, head } = person.userData;
  armR.sh.rotation.set(seated ? -0.55 : -0.1, 0, -0.1);
  armR.el.rotation.set(seated ? -0.9 : -0.3, 0, 0);
  armL.sh.rotation.set(seated ? -0.55 : -0.1, 0, 0.1);
  armL.el.rotation.set(seated ? -0.9 : -0.3, 0, 0);
  head.rotation.x = 0.04;
}

/* -------- neighbour stall 1: paan / soda cabin -------- */
function buildKiosk(E, { x, paint, text, bg, fg, shirt, skin }) {
  const { S, rng, anims } = E;
  const g = new THREE.Group();
  g.position.set(x, 0, 0.3);
  const pm = std(paint, 0.6);
  g.add(box(2.7, 2.4, 0.06, pm, 0, 1.2, -1.1));
  [-1, 1].forEach((s) => g.add(box(0.06, 2.4, 2.2, pm, s * 1.32, 1.2, 0)));
  g.add(box(3.1, 0.1, 2.9, std(0x7b3f2a, 0.7), 0, 2.45, 0.15));
  g.add(box(2.7, 1.0, 0.1, pm, 0, 0.5, 1.0));
  g.add(box(2.9, 0.06, 0.7, S.wood, 0, 1.02, 1.15));
  g.add(box(2.9, 0.55, 0.04, S.woodDark, 0, 2.2, 1.6));
  const sTex = signTexture(text, bg, fg);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.5), std(0xffffff, 0.6, { map: sTex, emissive: 0xffffff, emissiveMap: sTex, emissiveIntensity: 0.15 }));
  sign.position.set(0, 2.2, 1.625);
  g.add(sign);
  [1.62, 2.02].forEach((y) => g.add(box(2.5, 0.04, 0.35, S.wood, 0, y, -0.9)));
  const jc = [[0xc1272d, 0xd7a257], [0x2a63b5, 0xeacb8a], [0xe8b21a, 0xc98a45], [0x2f9a54, 0xd8b56a], [0xc1272d, 0xe6c07a]];
  jc.forEach(([l, f], i) => {
    const j = makeJar(S, { lid: l, fill: f, h: 0.24, r: 0.08 });
    j.position.set(-1.0 + i * 0.5, 1.64, -0.9);
    g.add(j);
    const j2 = makeJar(S, { lid: l, fill: f, h: 0.2, r: 0.07 });
    j2.position.set(-1.1 + i * 0.5, 1.05, 1.1);
    j2.scale.setScalar(0.85);
    g.add(j2);
  });
  // soda crate
  g.add(box(0.7, 0.28, 0.42, std(0xc1272d, 0.6), -1.9, 0.14, 1.5));
  [0xf08a1a, 0x2f9a54, 0xdfe9ee, 0xf08a1a, 0x2f9a54, 0xdfe9ee, 0xf08a1a, 0x2f9a54].forEach((c, i) => {
    const b = cyl(0.03, 0.03, 0.26, std(c, 0.2, { transparent: c === 0xdfe9ee, opacity: c === 0xdfe9ee ? 0.5 : 1 }), 8, -2.1 + (i % 4) * 0.14, 0.4, 1.4 + Math.floor(i / 4) * 0.14);
    g.add(b);
  });
  const strands = snackStrands(S, rng, g, [-1.2, -1.0, 1.0, 1.2], 2.42, 1.55);
  const stool = makeStool(S, 0x7a4a2a);
  stool.position.set(0, 0, -0.35);
  g.add(stool);
  const v = createPerson({ skin, shirt, lower: 0x403a33, scale: 0.94, sitting: true, seatHeight: 0.44, moustache: true, topi: false, hair: 0x2a2623 }, S);
  v.position.set(0, 0, -0.35);
  restPose(v, true);
  g.add(v);
  const bulb = sphere(0.04, new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffc870, emissiveIntensity: 2 }), 0.6, 2.1, 0.5, 10, 8);
  g.add(bulb);
  g.add(strut([0.6, 2.4, 0.5], [0.6, 2.14, 0.5], 0.004, S.black, 3));
  const gl = glowSprite(S, 0xffc27a, 0.8, 0.7);
  gl.position.set(0.6, 2.1, 0.5);
  g.add(gl);
  anims.push((t) => {
    v.userData.head.rotation.y = Math.sin(t * 0.35 + x) * 0.5;
    v.userData.armR.sh.rotation.x = -0.55 + Math.sin(t * 0.8 + x) * 0.08;
    strands.forEach((s, i) => (s.rotation.z = Math.sin(t * 1.2 + i + x) * 0.04));
  });
  E.sg.add(g);
  return g;
}

/* -------- neighbour stall 2-4: thela carts (samosa / juice / fruit / pani-puri) -------- */
function buildFoodCart(E, { x, kind, text, bg, fg, umbA, umbB, shirt, skin }) {
  const { S, rng, anims } = E;
  const g = new THREE.Group();
  g.position.set(x, 0, 1.2);
  const cart = makeCart(S, 2.2, 0.95);
  g.add(cart);
  const top = cart.userData.top;
  const sTex = signTexture(text, bg, fg);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.34), std(0xffffff, 0.6, { map: sTex, emissive: 0xffffff, emissiveMap: sTex, emissiveIntensity: 0.12 }));
  sign.position.set(0, 0.62, 0.482);
  g.add(sign);
  const umb = makeUmbrella(S, umbA, umbB, 1.75, 1.0);
  umb.position.set(1.1, 0, -0.45);
  umb.rotation.z = -0.04;
  g.add(umb);

  const vendor = createPerson({ skin, shirt, lower: 0x38342f, scale: 0.95, moustache: true, topi: kind === "juice", hair: 0x201a16 }, S);
  vendor.position.set(-0.45, 0, -0.5);
  restPose(vendor, false);
  g.add(vendor);
  const extra = { vendor };

  if (kind === "samosa") {
    const kad = lathe([[0, 0], [0.3, 0], [0.4, 0.12], [0.43, 0.15], [0.4, 0.15], [0.28, 0.02]], new THREE.MeshStandardMaterial({ color: 0x151412, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide }), 24);
    kad.position.set(-0.45, top + 0.07, 0);
    g.add(kad);
    g.add(cyl(0.2, 0.26, 0.07, S.blackMetal, 12, -0.45, top + 0.035, 0));
    g.add(cyl(0.36, 0.36, 0.004, std(0xc9902a, 0.2, { emissive: 0x3a2205, emissiveIntensity: 0.4 }), 24, -0.45, top + 0.17, 0));
    for (let k = 0; k < 6; k++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.07, 3), std(0xd9922a, 0.6));
      const a = k * 1.05;
      c.position.set(-0.45 + Math.cos(a) * 0.17, top + 0.2, Math.sin(a) * 0.17);
      c.rotation.set(Math.random(), Math.random() * 3, 1.2);
      g.add(c);
    }
    const ladle = makeLadle(S);
    vendor.userData.armR.el.add(ladle);
    ladle.position.set(0, -0.26, 0);
    ladle.rotation.x = 1.5;
    extra.ladle = ladle;
    extra.kad = [-0.45, top + 0.17, 0];
    // glass display with samosas
    g.add(box(0.9, 0.04, 0.6, S.steel, 0.6, top + 0.02, 0));
    g.add(box(0.9, 0.42, 0.6, S.glass, 0.6, top + 0.25, 0));
    for (let k = 0; k < 10; k++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.07, 3), std(0xd9922a, 0.6));
      c.position.set(0.3 + (k % 5) * 0.15, top + 0.07, -0.14 + Math.floor(k / 5) * 0.28);
      c.rotation.set(0.2, k, 1.3);
      g.add(c);
    }
    const st = makeSteam(g, S.steam, [-0.45, top + 0.25, 0], { count: 6, rise: 0.8, size: 0.25, speed: 0.3, opacity: 0.35 });
    anims.push((t) => {
      st(t);
      const s = Math.sin(t * 3.0 + x);
      const c = Math.cos(t * 3.0 + x);
      const a = vendor.userData.armR;
      a.sh.rotation.set(-1.48 + s * 0.05, 0, -0.345 + c * 0.05);
      a.el.rotation.set(-0.54 + c * 0.06, 0, 0);
      ladle.rotation.x = 1.87 + s * 0.03;
    });
  } else if (kind === "juice") {
    g.add(box(0.55, 0.85, 0.42, std(0xb5231b, 0.5, { metalness: 0.3 }), -0.5, top + 0.42, 0));
    const fly = cyl(0.34, 0.34, 0.05, S.steel, 22, 0, 0, 0);
    fly.rotation.x = Math.PI / 2;
    const flyG = new THREE.Group();
    flyG.userData.dynamic = true;
    flyG.add(fly);
    flyG.add(box(0.05, 0.05, 0.1, S.black, 0.28, 0, 0.06));
    flyG.position.set(-0.5, top + 0.55, 0.24);
    g.add(flyG);
    [0.1, 0.24].forEach((y) => g.add(cyl(0.05, 0.05, 0.5, S.steel, 10, -0.5, top + 0.6 + y, 0)));
    for (let k = 0; k < 14; k++) {
      const st = cyl(0.026, 0.026, 1.9, std(k % 2 ? 0x4f8f2f : 0x6aa03a, 0.7), 8);
      st.position.set(1.35 + (k % 4) * 0.05, 0.9, -0.3 + Math.floor(k / 4) * 0.12);
      st.rotation.z = -0.12 + (k % 3) * 0.02;
      g.add(st);
    }
    for (let k = 0; k < 4; k++) g.add(cyl(0.04, 0.032, 0.11, S.steel, 12, 0.35 + k * 0.14, top + 0.07, 0.15));
    g.add(box(0.3, 0.2, 0.25, std(0xcfe8f5, 0.2, { transparent: true, opacity: 0.7 }), 0.75, top + 0.1, -0.15));
    anims.push((t) => {
      flyG.rotation.z = -t * 2.5;
      const a = vendor.userData.armR;
      a.sh.rotation.set(-0.9 + Math.sin(t * 2.5) * 0.12, 0, -0.2);
      a.el.rotation.set(-0.9 + Math.cos(t * 2.5) * 0.12, 0, 0);
    });
  } else if (kind === "fruit") {
    const O = new THREE.InstancedMesh(new THREE.SphereGeometry(0.05, 8, 6), std(0xffffff, 0.6), 90);
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    let n = 0;
    for (let layer = 0; layer < 4; layer++) {
      const cnt = [6, 5, 3, 1][layer];
      for (let k = 0; k < cnt * 3 && n < 90; k++) {
        const a = (k / (cnt * 3)) * TAU;
        const r = 0.06 * cnt + 0.04;
        const side = k % 3;
        const cxp = side === 0 ? -0.6 : side === 1 ? 0.15 : 0.7;
        m4.makeTranslation(cxp + Math.cos(a) * r * 0.55, top + 0.06 + layer * 0.07, Math.sin(a) * r * 0.55);
        O.setMatrixAt(n, m4);
        col.set(side === 0 ? 0xf08a1a : side === 1 ? 0xc92a22 : 0x6aa03a);
        O.setColorAt(n, col);
        n++;
      }
    }
    O.count = n;
    g.add(O);
    for (let b = 0; b < 3; b++) {
      for (let k = 0; k < 7; k++) {
        const ban = cyl(0.016, 0.012, 0.17, std(0xe8c92a, 0.6), 6);
        ban.position.set(0.9 + b * 0.0 - 0.2 + k * 0.025, top + 0.06 + b * 0.04, -0.2 + b * 0.18);
        ban.rotation.z = 1.2 - k * 0.04;
        g.add(ban);
      }
    }
    const pan = cyl(0.14, 0.12, 0.03, S.steel, 18, -1.0, top + 0.02, 0.2);
    g.add(pan);
    g.add(cyl(0.015, 0.015, 0.35, S.steel, 6, -1.0, top + 0.2, 0.2));
    anims.push((t) => {
      const a = vendor.userData.armR;
      a.sh.rotation.set(-0.7 + Math.sin(t * 0.9 + x) * 0.1, 0, -0.2);
      a.el.rotation.set(-0.8, 0, 0);
    });
  } else {
    // pani-puri
    const matka = makeMatka(S);
    matka.scale.setScalar(0.5);
    matka.position.set(0.7, top - 0.7 + 0.35, 0);
    matka.position.y = top - 0.36;
    g.add(matka);
    [-0.7, -0.35, 0].forEach((px, i) => {
      g.add(cyl(0.12, 0.09, 0.05, S.steel, 16, px, top + 0.03, 0.12));
      for (let k = 0; k < 6; k++) g.add(sphere(0.035, std(0xd9a24a, 0.7), px + Math.cos(k * 1.05) * 0.06, top + 0.08, 0.12 + Math.sin(k * 1.05) * 0.06, 8, 6));
      void i;
    });
    anims.push((t) => {
      const a = vendor.userData.armR;
      a.sh.rotation.set(-0.8 + Math.sin(t * 1.6) * 0.15, 0, -0.15);
      a.el.rotation.set(-0.9 + Math.cos(t * 1.6) * 0.15, 0, 0);
    });
  }
  const bulb = sphere(0.04, new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffc870, emissiveIntensity: 2 }), 0.2, 2.35, -0.3, 10, 8);
  g.add(bulb);
  const gl = glowSprite(S, 0xffc27a, 0.7, 0.6);
  gl.position.copy(bulb.position);
  g.add(gl);
  anims.push((t) => {
    vendor.userData.head.rotation.y = Math.sin(t * 0.45 + x * 1.3) * 0.5;
  });
  E.sg.add(g);
  E.debug[kind + x] = { g, ...extra };
  return { g, ...extra };
}

/* -------- city dressing: markings, lamps, parked vehicles, buildings -------- */
function addCity(E) {
  const { S, rng, scene, mobile, aniso } = E;
  const FPc = E.FP;

  // road markings
  const mark = std(0xe9e5d6, 0.85, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const dashes = new THREE.InstancedMesh(new THREE.BoxGeometry(2.2, 0.01, 0.14), mark, 40);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 40; i++) {
    m4.makeTranslation(-78 + i * 4, 0.006, 11.1);
    dashes.setMatrixAt(i, m4);
  }
  dashes.receiveShadow = true;
  scene.add(dashes);
  [4.55, 17.65].forEach((z) => {
    const l = box(160, 0.01, 0.12, mark, 0, 0.006, z);
    l.receiveShadow = true;
    scene.add(l);
  });
  for (let i = 0; i < 8; i++) {
    const z = box(0.55, 0.01, 12.8, mark, 24 + i * 1.0, 0.007, 11.1);
    z.receiveShadow = true;
    scene.add(z);
  }

  // street lamps + more electric poles
  [-34, -21, -12.5, 14.5, 26, 38].forEach((x) => {
    const l = makeLamp(S);
    l.position.set(x, FPc, 3.55);
    enableShadows(l, true, false);
    scene.add(l);
  });
  // far-side lamps
  [-30, -10, 10, 30].forEach((x) => {
    const l = makeLamp(S);
    l.position.set(x, FPc, 18.7);
    l.rotation.y = Math.PI;
    scene.add(l);
  });

  // trees along the footpath
  [-28, 21.5, 33, -40].forEach((x, i) => {
    const t = makeTree(rng, 0.7 + (i % 2) * 0.15);
    t.position.set(x, FPc, 3.3);
    enableShadows(t, true, false);
    scene.add(t);
  });

  // big continuous building rows behind the wall
  const variants = [
    facadeTexture(rng, [214, 190, 150], aniso),
    facadeTexture(rng, [186, 160, 130], aniso),
    facadeTexture(rng, [160, 170, 160], aniso),
    facadeTexture(rng, [200, 150, 120], aniso),
    facadeTexture(rng, [170, 185, 200], aniso)
  ];
  for (let i = -8; i <= 8; i++) {
    if (Math.abs(i) <= 2) continue; // hand-placed buildings exist here already
    const w = 11;
    const x = i * w + (rng() - 0.5) * 2;
    const h = 8 + rng() * 9;
    const zf = -4.5 - rng() * 3;
    const body = box(w - 0.3, h, 9, std(0xcdbd9f, 0.95), x, h / 2, zf - 4.5);
    scene.add(body);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.3, h - 0.5), std(0xffffff, 0.95, { map: tiled(variants[(i + 9) % 5], (w - 0.3) / 3, (h - 0.5) / 3.2) }));
    face.position.set(x, (h - 0.5) / 2 + 0.5, zf + 0.01);
    scene.add(face);
    if (rng() < 0.6) scene.add(cyl(0.8, 0.8, 1.4, std(0x1b1b1d, 0.6), 14, x + 2, h + 0.7, zf - 3));
  }

  // distant towers (skyline) - skipped on phones
  if (!mobile) {
    const glass = facadeTexture(rng, [120, 150, 175], aniso);
    for (let i = 0; i < 14; i++) {
      const w = 9 + rng() * 6;
      const h = 28 + rng() * 40;
      const x = -90 + i * 14 + rng() * 5;
      const z = -48 - rng() * 22;
      const b = box(w, h, w, std(0xbfc6cc, 0.7), x, h / 2, z);
      scene.add(b);
      const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), std(0xffffff, 0.5, { map: tiled(glass, w / 3.5, h / 3.2), metalness: 0.2 }));
      f.position.set(x, h / 2, z + w / 2 + 0.02);
      scene.add(f);
    }
    // soft clouds
    for (let i = 0; i < 9; i++) {
      const c = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: S.smoke, color: 0xfff0dc, transparent: true, opacity: 0.55, depthWrite: false, fog: false })
      );
      c.position.set(-300 + i * 80 + rng() * 30, 90 + rng() * 70, -300 + rng() * 100);
      c.scale.set(150 + rng() * 80, 34 + rng() * 14, 1);
      c.userData.noPick = true;
      scene.add(c);
    }
  }

  // parked vehicles on the far side of the road
  const parked = [
    [makeScooter(S, 0xb5231b), -16], [makeScooter(S, 0x2f8a4a), -9], [makeScooter(S, 0x1d1d1f), 3],
    [makeScooter(S, 0xd9d9d6), 12], [makeScooter(S, 0x2a56a8), 24]
  ];
  parked.forEach(([v, x]) => {
    v.position.set(x, 0.02, 16.9);
    v.rotation.y = Math.PI + (rng() - 0.5) * 0.1;
    scene.add(v);
  });
  if (!mobile) {
    [[makeCar(S, 0x8b2a2a), -3.5], [makeCar(S, 0xdfe2e5), 17.5]].forEach(([c, x]) => {
      c.position.set(x, 0.02, 16.9);
      c.rotation.y = Math.PI;
      enableShadows(c, false, true);
      scene.add(c);
    });
  }
}

/* -------- traffic, customers who visit the stall, pedestrians -------- */
function addTraffic(E) {
  const { S, rng, scene, mobile, FP: FPc, anims } = E;
  const clamp = THREE.MathUtils.clamp;

  /* ----- through traffic (same speed per lane, so nobody drives through anybody) ----- */
  const lanes = [];
  const mk = (obj, x, z, v, dir) => {
    enableShadows(obj, true, true);
    obj.userData.dynamic = true;
    obj.rotation.y = dir === 1 ? 0 : Math.PI;
    scene.add(obj);
    lanes.push({ obj, x, z, v, dir });
  };
  mk(makeAutoRickshaw(S, 0xf0c02a), -22, 8.9, 3.0, 1);
  mk(makeAutoRickshaw(S, 0xe9ae1f), 30, 13.2, 2.8, -1);
  if (!mobile) mk(makeCar(S, 0xe5e5e0), -45, 10.8, 6.0, 1);
  const sc = makeScooter(S, 0x2a56a8);
  const rider = createPerson({ skin: 0xb27a52, shirt: 0x7a9bb8, lower: 0x2a2f3a, scale: 0.93, sitting: true, seatHeight: 0.6, moustache: false }, S);
  rider.userData.armR.sh.rotation.set(-1.15, 0, -0.1);
  rider.userData.armR.el.rotation.set(-0.35, 0, 0);
  rider.userData.armL.sh.rotation.set(-1.15, 0, 0.1);
  rider.userData.armL.el.rotation.set(-0.35, 0, 0);
  rider.position.set(-0.2, 0, 0);
  rider.rotation.y = Math.PI / 2;
  sc.add(rider);
  mk(sc, 20, 14.9, 4.5, -1);

  /* ----- pedestrians on the footpath ----- */
  const walkers = [];
  const outfits = [
    [0x9a6038, 0xc7523a, 0x2b2f3a], [0xb27a52, 0x4f7ea8, 0x33302b], [0xa66a42, 0xe9e6dc, 0x2a2a2f], [0xb87a50, 0x6f8f4a, 0x3a3328]
  ];
  outfits.forEach(([skin, shirt, lower], i) => {
    const p = createPerson({ skin, shirt, lower, scale: 0.9 + i * 0.02, moustache: i % 2 === 0, hair: 0x15110d }, S);
    enableShadows(p);
    scene.add(p);
    walkers.push({ p, x: -50 + i * 27, dir: i % 2 ? -1 : 1, v: 1.0 + i * 0.12, z: 3.78 + (i % 2) * 0.12, ph: i * 2 });
  });

  /* ----- visitors: arrive by bike / car, park, have chai, leave ----- */
  const LANE = 6.9;
  const mkPath = (pts) => {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, cum, len: cum[cum.length - 1] };
  };
  const out = { x: 0, z: 0, dx: 1, dz: 0 };
  const sample = (path, s) => {
    s = clamp(s, 0, path.len);
    let i = 0;
    while (i < path.pts.length - 2 && path.cum[i + 1] < s) i++;
    const a = path.pts[i];
    const b = path.pts[i + 1];
    const seg = path.cum[i + 1] - path.cum[i] || 1;
    const t = (s - path.cum[i]) / seg;
    out.x = a[0] + (b[0] - a[0]) * t;
    out.z = a[1] + (b[1] - a[1]) * t;
    out.dx = (b[0] - a[0]) / seg;
    out.dz = (b[1] - a[1]) / seg;
    return out;
  };
  const angDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  const groundY = (z) => FPc * clamp((4.45 - z) / 0.5, 0, 1);

  const SIP = { sh: [-0.862, -0.489, -1.389], el: [-2.192, 0.28, 0] };
  const REST = { sh: [-0.25, 0, -0.1], el: [-0.9, 0, 0] };
  const l3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

  const mkVisitor = (kind, parkX, slotX, delay) => {
    const bikeCols = [0x2a56a8, 0xb5231b, 0x2c2c2e, 0x2f8a4a, 0xd9d9d6];
    const carCols = [0xf2f2f0, 0x9aa3ad, 0x7a1f26, 0x1f3b66, 0xe5e0d0];
    const pick = (a) => a[(rng() * a.length) | 0];
    const vehicle = kind === "car" ? makeCar(S, pick(carCols)) : makeScooter(S, pick(bikeCols));
    vehicle.visible = false;
    vehicle.userData.dynamic = true;
    scene.add(vehicle);
    const person = createPerson(
      { skin: pick([0x9a6038, 0xb27a52, 0xa66a42, 0xb87a50]), shirt: pick([0x4f7ea8, 0xc7523a, 0xe9e6dc, 0x6f8f4a, 0x8a5aa0]), lower: pick([0x2b2f3a, 0x33302b, 0x2a2a2f]), scale: 0.93, moustache: rng() < 0.6, hair: 0x15110d },
      S
    );
    enableShadows(vehicle);
    enableShadows(person);
    const glass = makeChaiGlass(S, true);
    person.userData.armR.el.add(glass);
    glass.position.set(0, -0.27, 0);
    glass.visible = false;
    const pz = kind === "car" ? 5.4 : 5.2;
    const arr =
      kind === "car"
        ? [[-48, LANE], [parkX - 10, LANE], [parkX - 6, LANE - 0.3], [parkX - 3, 6.1], [parkX, pz]]
        : [[-48, LANE], [parkX - 9, LANE], [parkX - 4.5, LANE - 0.3], [parkX - 1.8, 5.8], [parkX, pz]];
    const dep =
      kind === "car"
        ? [[parkX, pz], [parkX + 3, 5.9], [parkX + 6, LANE - 0.2], [parkX + 10, LANE], [50, LANE]]
        : [[parkX, pz], [parkX + 1.8, 5.8], [parkX + 4.5, LANE - 0.2], [parkX + 9, LANE], [50, LANE]];
    const walkIn =
      kind === "car"
        ? [[parkX + 0.4, 6.5], [parkX - 2.6, 6.4], [parkX - 2.6, 4.6], [parkX - 2.4, 3.95], [slotX, 3.55], [slotX, 2.3]]
        : [[parkX + 0.1, 4.55], [parkX + 0.1, 3.95], [slotX, 3.55], [slotX, 2.3]];
    const v = {
      kind, vehicle, person, glass, state: "idle", t: delay, yaw: 0, s: 0,
      arrive: mkPath(arr), depart: mkPath(dep), walkIn: mkPath(walkIn), walkOut: mkPath(walkIn.slice().reverse()),
      ph: 0, pyaw: 0
    };
    return v;
  };
  const seatIn = (v) => {
    const p = v.person;
    v.vehicle.add(p);
    p.userData.setPose(true, v.kind === "car" ? 0.62 : 0.6);
    if (v.kind === "car") {
      p.position.set(0.15, 0, 0.4);
      p.userData.armR.sh.rotation.set(-1.0, 0, -0.1);
      p.userData.armR.el.rotation.set(-0.6, 0, 0);
      p.userData.armL.sh.rotation.set(-1.0, 0, 0.1);
      p.userData.armL.el.rotation.set(-0.6, 0, 0);
    } else {
      p.position.set(-0.2, 0, 0);
      p.userData.armR.sh.rotation.set(-1.15, 0, -0.1);
      p.userData.armR.el.rotation.set(-0.35, 0, 0);
      p.userData.armL.sh.rotation.set(-1.15, 0, 0.1);
      p.userData.armL.el.rotation.set(-0.35, 0, 0);
    }
    p.rotation.set(0, Math.PI / 2, 0);
    p.visible = true;
  };
  const visitors = [mkVisitor("bike", -0.6, 0.3, 4), mkVisitor("car", 5.6, 1.15, 17)];
  visitors.forEach(seatIn);

  const stepVehicle = (v, path, s, dt) => {
    const o = sample(path, s);
    const target = Math.atan2(-o.dz, o.dx);
    v.yaw += angDiff(v.yaw, target) * Math.min(1, dt * 6);
    v.vehicle.position.set(o.x, 0.02, o.z);
    v.vehicle.rotation.y = v.yaw;
  };
  const stepWalker = (v, path, dt, speed) => {
    v.s += speed * dt;
    const o = sample(path, v.s);
    const target = Math.atan2(o.dx, o.dz);
    v.pyaw += angDiff(v.pyaw, target) * Math.min(1, dt * 8);
    v.person.position.set(o.x, groundY(o.z), o.z);
    v.person.rotation.y = v.pyaw;
    v.ph += dt * speed * 5.6;
    v.person.userData.walk(v.ph, 1);
    return v.s >= path.len;
  };
  const keepUp = E.keepUpright;

  const updateVisitor = (v, t, dt) => {
    v.t -= dt;
    switch (v.state) {
      case "idle":
        if (v.t <= 0) {
          v.state = "arrive";
          v.s = 0;
          v.vehicle.visible = true;
          const o0 = sample(v.arrive, 0);
          v.yaw = Math.atan2(-o0.dz, o0.dx);
          seatIn(v);
          stepVehicle(v, v.arrive, 0, 1);
        }
        break;
      case "arrive": {
        const rem = v.arrive.len - v.s;
        const vmax = v.kind === "car" ? 5.0 : 5.4;
        v.s += Math.min(vmax, 0.5 + rem * 0.85) * dt;
        stepVehicle(v, v.arrive, v.s, dt);
        if (rem < 0.04) {
          v.state = "parked";
          v.t = 0.9;
        }
        break;
      }
      case "parked":
        if (v.t <= 0) {
          scene.add(v.person);
          v.person.userData.setPose(false);
          v.s = 0;
          const o = sample(v.walkIn, 0);
          v.pyaw = Math.atan2(o.dx, o.dz);
          v.state = "walk_in";
        }
        break;
      case "walk_in":
        if (stepWalker(v, v.walkIn, dt, 1.3)) {
          v.state = "order";
          v.t = 1.5;
          v.person.userData.walk(0, 0);
        }
        break;
      case "order": {
        v.pyaw += angDiff(v.pyaw, Math.PI) * Math.min(1, dt * 6);
        v.person.rotation.y = v.pyaw;
        if (v.t <= 0.6) v.glass.visible = true;
        if (v.t <= 0) {
          v.state = "drink";
          v.t = 9;
        }
        break;
      }
      case "drink": {
        const k0 = ((9 - v.t) / 2.8) % 1;
        const k = smooth(0, 0.18, k0) - smooth(0.6, 0.78, k0);
        const a = v.person.userData.armR;
        const sh = l3(REST.sh, SIP.sh, k);
        const el = l3(REST.el, SIP.el, k);
        a.sh.rotation.set(sh[0], sh[1], sh[2]);
        a.el.rotation.set(el[0], el[1], el[2]);
        v.person.userData.head.rotation.x = -0.1 * k + 0.02;
        v.person.userData.head.rotation.y = Math.sin(t * 0.6) * 0.2;
        keepUp(v.person, a.el, v.glass);
        if (v.t <= 0) {
          v.glass.visible = false;
          v.person.userData.walk(0, 0);
          v.person.userData.head.rotation.set(0, 0, 0);
          v.state = "pay";
          v.t = 1.0;
        }
        break;
      }
      case "pay":
        if (v.t <= 0) {
          v.state = "walk_out";
          v.s = 0;
        }
        break;
      case "walk_out":
        if (stepWalker(v, v.walkOut, dt, 1.3)) {
          v.state = "mount";
          v.t = 0.5;
          v.person.userData.walk(0, 0);
        }
        break;
      case "mount":
        if (v.t <= 0) {
          seatIn(v);
          v.state = "depart";
          v.s = 0;
        }
        break;
      case "depart": {
        v.s += Math.min(v.kind === "car" ? 5.0 : 5.4, 0.5 + v.s * 0.9) * dt;
        stepVehicle(v, v.depart, v.s, dt);
        if (v.s >= v.depart.len - 0.05) {
          v.vehicle.visible = false;
          v.state = "idle";
          v.t = 9 + rng() * 6;
        }
        break;
      }
      default:
        break;
    }
  };

  return (t, dt) => {
    for (const l of lanes) {
      l.x += l.v * dt * l.dir;
      if (l.x > 48) l.x = -48;
      if (l.x < -48) l.x = 48;
      l.obj.position.set(l.x, 0.02 + Math.sin(t * 9 + l.z) * 0.006, l.z);
    }
    for (const w of walkers) {
      w.x += w.v * w.dir * dt;
      if (w.x > 58) w.x = -58;
      if (w.x < -58) w.x = 58;
      w.ph += dt * w.v * 5.6;
      w.p.position.set(w.x, FPc, w.z);
      w.p.rotation.y = w.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      w.p.userData.walk(w.ph, 1);
    }
    for (const v of visitors) updateVisitor(v, t, dt);
  };
}

/* ------------------------------------------------------------------ */
/*  Camera presets & environment                                       */
/* ------------------------------------------------------------------ */

const CAMERA_PRESETS = {
  stall: { pos: [4.9, 2.35, 9.3], target: [0.2, 1.35, 0.9] },
  counter: { pos: [-0.9, 1.75, 4.5], target: [-1.5, 1.2, 0.8] },
  patiyu: { pos: [-2.6, 1.6, 5.0], target: [-4.0, 1.35, 2.2] },
  market: { pos: [2, 5.2, 20.5], target: [0, 1.6, 0] },
  street: { pos: [11.5, 1.7, 11.5], target: [0, 1.7, 0] },
  aerial: { pos: [3.5, 11.5, 12.5], target: [0, 0.8, 0.5] }
};

const SUN_DIR = new THREE.Vector3(-0.85, 0.52, 0.5).normalize();

function buildEnvScene() {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(5, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(16, 10, 5) }));
  sun.position.copy(SUN_DIR).multiplyScalar(42);
  s.add(sun);
  return s;
}

/* ------------------------------------------------------------------ */
/*  Reusable effects                                                   */
/* ------------------------------------------------------------------ */

function makeSteam(parent, tex, pos, { count = 8, rise = 0.7, size = 0.25, speed = 0.35, opacity = 0.38, color = 0xffffff } = {}) {
  const sprites = [];
  for (let i = 0; i < count; i++) {
    const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, color });
    const s = new THREE.Sprite(m);
    s.userData.off = i / count;
    s.userData.noPick = true;
    parent.add(s);
    sprites.push(s);
  }
  return (t) => {
    for (const s of sprites) {
      const k = (t * speed + s.userData.off) % 1;
      s.position.set(pos[0] + Math.sin(k * 6 + s.userData.off * 9) * 0.05, pos[1] + k * rise, pos[2] + Math.cos(k * 5 + s.userData.off * 7) * 0.03);
      const sc = size * (0.5 + k * 1.6);
      s.scale.set(sc, sc, 1);
      s.material.opacity = Math.sin(k * Math.PI) * opacity;
    }
  };
}

function corrugatedRoofGeo(w, d, yBack, yFront, pitch) {
  const waves = w / pitch;
  const geo = new THREE.PlaneGeometry(w, d, Math.round(waves * 6), 6);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const t = (z + d / 2) / d; // 0 back .. 1 front
    p.setY(i, yBack + (yFront - yBack) * t + Math.sin((x / pitch) * TAU) * 0.03);
  }
  geo.computeVertexNormals();
  return geo;
}

function catenary(a, b, sag, n = 24) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(new THREE.Vector3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(Math.PI * t) * sag, a[2] + (b[2] - a[2]) * t));
  }
  return pts;
}

/* ------------------------------------------------------------------ */
/*  The whole 3D world                                                 */
/* ------------------------------------------------------------------ */


/** Merge every static mesh that shares a material into one mesh -> far fewer draw calls. */
function matKey(m) {
  const hex = (c) => (c && c.getHexString ? c.getHexString() : "");
  return [
    m.type, hex(m.color), m.roughness, m.metalness, m.opacity, m.transparent, m.side, m.depthWrite,
    m.map ? m.map.uuid : "", m.bumpMap ? m.bumpMap.uuid : "", m.bumpScale, hex(m.emissive), m.emissiveIntensity,
    m.emissiveMap ? m.emissiveMap.uuid : "", m.polygonOffset, m.envMapIntensity, m.flatShading
  ].join("|");
}

function mergeStatic(scene) {
  const merge = BufferGeometryUtils.mergeGeometries || BufferGeometryUtils.mergeBufferGeometries;
  scene.updateMatrixWorld(true);
  const buckets = new Map();
  const remove = [];
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.userData.noMerge) return;
    for (let p = o; p; p = p.parent) {
      if (p.visible === false || (p.userData && p.userData.dynamic)) return;
    }
    const key = matKey(o.material) + (o.castShadow ? "c" : "") + (o.receiveShadow ? "r" : "");
    let b = buckets.get(key);
    if (!b) {
      b = { mat: o.material, cast: o.castShadow, recv: o.receiveShadow, geos: [] };
      buckets.set(key, b);
    }
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    b.geos.push(g);
    remove.push(o);
  });
  for (const b of buckets.values()) {
    let geos = b.geos;
    geos.forEach((g) => {
      Object.keys(g.attributes).forEach((k) => {
        if (k !== "position" && k !== "normal" && k !== "uv") g.deleteAttribute(k);
      });
      if (!g.attributes.uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      g.clearGroups();
    });
    const indexed = geos.filter((g) => g.index).length;
    if (indexed !== 0 && indexed !== geos.length) geos = geos.map((g) => (g.index ? g.toNonIndexed() : g));
    const geo = merge(geos, false);
    if (!geo) continue;
    const m = new THREE.Mesh(geo, b.mat);
    m.castShadow = b.cast;
    m.receiveShadow = b.recv;
    scene.add(m);
  }
  remove.forEach((o) => {
    if (o.parent) o.parent.remove(o);
    o.geometry.dispose();
  });
  return remove.length;
}

const FP = 0.13; // footpath height

export function buildChaiWorld({ signTex, patiyuTex, menuTex, aniso = 4, mobile = false, lang = "en" }) {
  const rng = makeRng(20261217);
  const S = makeShared(rng, aniso);
  const scene = new THREE.Scene();
  const anims = [];
  const neighbourDebug = {};
  const _q = new THREE.Quaternion();
  const _q2 = new THREE.Quaternion();
  const _e = new THREE.Euler();
  function keepUpright(person, el, glass) {
    person.updateMatrixWorld(true);
    el.getWorldQuaternion(_q);
    person.getWorldQuaternion(_q2);
    const yaw = _e.setFromQuaternion(_q2, "YXZ").y;
    _q2.setFromEuler(_e.set(0, yaw, 0));
    glass.quaternion.copy(_q.invert().multiply(_q2));
  }

  const fogColor = 0xe3c298;
  scene.fog = new THREE.FogExp2(fogColor, LOOK.fog);

  /* ---------------- Sky ---------------- */
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(600, 32, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false })
  );
  sky.userData.noPick = true;
  sky.renderOrder = -10;
  scene.add(sky);
  const sunGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture([
        [0, "rgba(255,244,214,1)"],
        [0.12, "rgba(255,214,150,0.9)"],
        [0.4, "rgba(255,170,90,0.25)"],
        [1, "rgba(255,150,70,0)"]
      ]),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      transparent: true
    })
  );
  sunGlow.position.copy(SUN_DIR).multiplyScalar(520);
  sunGlow.scale.set(380, 380, 1);
  sunGlow.userData.noPick = true;
  scene.add(sunGlow);

  /* ---------------- Lights ---------------- */
  scene.add(new THREE.HemisphereLight(0xffe0b8, 0x6a5238, 0.7));
  const sun = new THREE.DirectionalLight(0xffc383, LOOK.sun);
  sun.position.copy(SUN_DIR).multiplyScalar(32).add(new THREE.Vector3(0.5, 0, 0.5));
  sun.target.position.set(0.5, 0, 0.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -19;
  sc.right = 19;
  sc.top = 19;
  sc.bottom = -19;
  sc.near = 1;
  sc.far = 80;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);
  const rim = new THREE.DirectionalLight(0x9db8ff, 0.5);
  rim.position.set(14, 7, 14);
  scene.add(rim);

  const bulbA = new THREE.PointLight(0xffc27a, 13, 9, 2);
  bulbA.position.set(-1.3, FP + 2.2, 1.1);
  const bulbB = new THREE.PointLight(0xffc27a, 10, 9, 2);
  bulbB.position.set(1.4, FP + 2.2, 1.1);
  const fillL = new THREE.PointLight(0xffd9a0, 6, 7, 2);
  fillL.position.set(0.2, FP + 1.7, -0.7);
  scene.add(bulbA, bulbB, fillL);
  anims.push((t) => {
    bulbA.intensity = 13 + Math.sin(t * 17) * 0.25 + Math.sin(t * 5.3) * 0.3;
    bulbB.intensity = 10 + Math.sin(t * 13 + 2) * 0.2;
  });

  /* ---------------- Ground ---------------- */
  const dirt = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), std(0x9a8468, 1));
  dirt.rotation.x = -Math.PI / 2;
  dirt.position.y = -0.03;
  dirt.receiveShadow = true;
  scene.add(dirt);

  const roadTex = tiled(asphaltTexture(rng, aniso), 60, 8);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(120, 14), std(0xffffff, 0.92, { map: roadTex, bumpMap: roadTex, bumpScale: 0.5 }));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.0, 11.1);
  road.receiveShadow = true;
  scene.add(road);

  const fpTexBase = footpathTexture(rng, aniso);
  const fpTex = tiled(fpTexBase, 40, 2.8);
  const fpTop = new THREE.Mesh(new THREE.PlaneGeometry(120, 5.6), std(0xffffff, 0.9, { map: fpTex, bumpMap: fpTex, bumpScale: 0.6 }));
  fpTop.rotation.x = -Math.PI / 2;
  fpTop.position.set(0, FP + 0.001, 1.2);
  fpTop.receiveShadow = true;
  scene.add(fpTop);
  const fpBody = box(120, FP, 5.6, std(0x8a8478, 0.95), 0, FP / 2, 1.2);
  fpBody.receiveShadow = true;
  scene.add(fpBody);
  const curbT = tiled(curbTexture(), 60, 1);
  const curb = box(120, FP + 0.01, 0.22, std(0xffffff, 0.85, { map: curbT }), 0, FP / 2, 4.1);
  curb.receiveShadow = true;
  scene.add(curb);

  // opposite footpath + shop row (far side of the street)
  const farFp = box(200, FP, 3, std(0x8a8478, 0.95), 0, FP / 2, 19.6);
  farFp.receiveShadow = true;
  scene.add(farFp);
  const shutterCols = ["#3f6b86", "#8a3c2a", "#5f6b3a", "#6d5a8a", "#a07a2a", "#2f5a52"];
  for (let i = mobile ? -9 : -14; i <= (mobile ? 8 : 13); i++) {
    const x = i * 6 + 3;
    const h = 7 + rng() * 5;
    const sh = shutterTexture(rng, shutterCols[(i + 14) % 6], aniso);
    const fac = facadeTexture(rng, [200 + rng() * 40, 180 + rng() * 30, 140 + rng() * 40], aniso);
    const b = box(5.9, h, 8, std(0xd2c3a6, 0.95), x, h / 2, 26);
    scene.add(b);
    const lower = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 2.8), std(0xffffff, 0.7, { map: tiled(sh, 2, 1.4), metalness: 0.2 }));
    lower.position.set(x, 1.4, 21.98);
    lower.rotation.y = Math.PI;
    scene.add(lower);
    const upper = new THREE.Mesh(new THREE.PlaneGeometry(5.9, h - 2.8), std(0xffffff, 0.95, { map: tiled(fac, 2, (h - 2.8) / 3) }));
    upper.position.set(x, 2.8 + (h - 2.8) / 2, 21.99);
    upper.rotation.y = Math.PI;
    scene.add(upper);
  }

  /* ---------------- Back compound wall + city behind ---------------- */
  const wallTexA = tiled(wallTexture(rng, [226, 200, 146], aniso), 56, 1.6);
  const wallMat = std(0xffffff, 0.95, { map: wallTexA, bumpMap: wallTexA, bumpScale: 0.8 });
  const capMat = std(0x8d8577, 0.95);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(160, 3.2, 0.3), [capMat, capMat, capMat, capMat, wallMat, capMat]);
  wall.position.set(0, FP + 1.6, -1.75);
  wall.castShadow = true;
  wall.receiveShadow = true;
  scene.add(wall);
  scene.add(box(160.2, 0.1, 0.4, std(0x9b9385, 0.9), 0, FP + 3.25, -1.75));

  for (let i = 0; i < 7; i++) {
    const poster = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.75), std(0xffffff, 0.9, { map: posterTexture(rng, i) }));
    const xs = [4.6, 5.3, 6.1, -4.4, -5.2, 7.4, -6.3];
    poster.position.set(xs[i], FP + 1.55 + rng() * 0.5, -1.595);
    poster.rotation.z = (rng() - 0.5) * 0.1;
    scene.add(poster);
  }

  const bTex = [
    facadeTexture(rng, [214, 190, 150], aniso),
    facadeTexture(rng, [186, 160, 130], aniso),
    facadeTexture(rng, [160, 170, 160], aniso)
  ];
  [
    { x: -10, w: 10, h: 11, z: -4.5, t: 0 },
    { x: 0.5, w: 11, h: 14, z: -6.5, t: 1 },
    { x: 11, w: 10, h: 9.5, z: -4.5, t: 2 },
    { x: -22, w: 12, h: 13, z: -6, t: 1 },
    { x: 23, w: 12, h: 12, z: -6, t: 0 }
  ].forEach((b) => {
    const body = box(b.w, b.h, 9, std(0xcdbd9f, 0.95), b.x, b.h / 2, b.z - 4.5);
    body.castShadow = true;
    body.receiveShadow = true;
    scene.add(body);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.h - 0.5), std(0xffffff, 0.95, { map: tiled(bTex[b.t], b.w / 3, (b.h - 0.5) / 3.2) }));
    face.position.set(b.x, (b.h - 0.5) / 2 + 0.5, b.z + 0.01);
    face.receiveShadow = true;
    scene.add(face);
    const tank = cyl(0.8, 0.8, 1.4, std(0x1b1b1d, 0.6), 16, b.x + 2, b.h + 0.7, b.z - 3);
    scene.add(tank);
    scene.add(cyl(0.2, 0.2, 0.1, std(0x1b1b1d, 0.6), 10, b.x + 2, b.h + 1.45, b.z - 3));
  });

  const tree1 = makeTree(rng, 1.35);
  tree1.userData.dynamic = true;
  tree1.position.set(-6.5, 0, -3.6);
  enableShadows(tree1);
  scene.add(tree1);
  const tree2 = makeTree(rng, 1.1);
  tree2.userData.dynamic = true;
  tree2.position.set(8.2, 0, -3.9);
  enableShadows(tree2);
  scene.add(tree2);
  anims.push((t) => {
    tree1.rotation.z = Math.sin(t * 0.7) * 0.004;
    tree2.rotation.z = Math.sin(t * 0.6 + 1) * 0.004;
  });

  /* ---------------- Stall group (origin on the footpath surface) ---------------- */
  const sg = new THREE.Group();
  sg.position.y = FP;
  scene.add(sg);

  // frame: posts, beams
  const postMat = S.woodDark;
  [-3.15, 3.15].forEach((x) => {
    sg.add(box(0.1, 2.5, 0.1, postMat, x, 1.25, 1.9));
    sg.add(box(0.1, 2.9, 0.1, postMat, x, 1.45, -1.4));
    sg.add(strut([x, 2.9, -1.45], [x, 2.47, 1.95], 0.05, postMat, 6));
  });
  sg.add(box(6.5, 0.09, 0.09, postMat, 0, 2.47, 1.95));
  [-1.6, 0, 1.6].forEach((x) => sg.add(strut([x, 2.88, -1.5], [x, 2.46, 1.95], 0.035, S.wood, 6)));

  // tin roof
  const rustTex = tiled(rustMetalTexture(rng, aniso), 8, 3);
  const roof = new THREE.Mesh(
    corrugatedRoofGeo(6.9, 3.7, 2.96, 2.5, 0.15),
    std(0xffffff, 0.55, { map: rustTex, metalness: 0.5, side: THREE.DoubleSide })
  );
  roof.position.set(0, 0.0, 0.3);
  roof.castShadow = true;
  roof.receiveShadow = true;
  sg.add(roof);
  sg.add(box(6.9, 0.12, 0.04, S.woodDark, 0, 2.47, 2.17));
  // bricks / stones weighing the roof down
  [[-2.6, 2.74, -0.6], [2.4, 2.72, -0.2], [-0.6, 2.62, 0.9], [1.9, 2.6, 1.3]].forEach(([x, y, z]) => {
    const r = box(0.22, 0.07, 0.11, std(0x9a4a30, 0.95), x, y, z);
    r.rotation.y = rng() * 3;
    sg.add(r);
  });

  // tarpaulin awning
  const tarpTex = tiled(tarpTexture(rng, aniso), 3, 1);
  const tarpGeo = new THREE.PlaneGeometry(7.0, 1.35, 56, 10);
  tarpGeo.rotateX(-Math.PI / 2);
  {
    const p = tarpGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = (p.getX(i) + 3.5) / 7;
      const t = (p.getZ(i) + 0.675) / 1.35; // 0 attached .. 1 front
      p.setY(i, 2.5 - 0.46 * t - Math.sin(Math.PI * u) * 0.07 * t + Math.sin(u * 40) * 0.012 * t);
    }
    tarpGeo.computeVertexNormals();
  }
  const tarp = new THREE.Mesh(tarpGeo, std(0xffffff, 0.45, { map: tarpTex, side: THREE.DoubleSide }));
  tarp.position.set(0, 0, 2.15 + 0.675);
  tarp.castShadow = true;
  tarp.receiveShadow = true;
  sg.add(tarp);
  const valTex = tiled(valanceTexture(aniso), 5, 1);
  const valance = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 0.26), std(0xffffff, 0.9, { map: valTex, side: THREE.DoubleSide }));
  valance.userData.dynamic = true;
  valance.position.set(0, 1.91, 3.5);
  sg.add(valance);
  anims.push((t) => {
    valance.rotation.x = Math.sin(t * 1.3) * 0.03;
  });
  [-3.4, 3.4].forEach((x) => {
    sg.add(cyl(0.03, 0.03, 2.05, std(0x2d5a3a, 0.5, { metalness: 0.5 }), 8, x, 1.02, 3.5));
    sg.add(strut([x, 2.04, 3.5], [x * 0.93, 2.47, 1.95], 0.012, std(0xd9c8a2, 0.9), 5));
  });
  sg.add(strut([-3.4, 2.04, 3.5], [3.4, 2.04, 3.5], 0.011, std(0xc1272d, 0.9), 5));

  // signboard
  sg.add(box(3.3, 0.86, 0.06, S.woodDark, 0, 2.96, 2.1));
  const signMat = std(0xffffff, 0.55, { map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.18 });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), signMat);
  sign.userData.noMerge = true;
  sign.position.set(0, 2.96, 2.135);
  sg.add(sign);
  [-1.5, 1.5].forEach((x) => sg.add(strut([x, 2.5, 2.08], [x, 2.62, 1.6], 0.025, S.woodDark, 6)));

  // marigold garland + nimbu-mirchi
  {
    const N = 96;
    const mg = new THREE.InstancedMesh(new THREE.SphereGeometry(0.03, 7, 5), std(0xffffff, 0.85), N);
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      m4.makeScale(1, 0.8, 1);
      m4.setPosition(-3.1 + 6.2 * t, 2.43 - Math.sin(Math.PI * t) * 0.17 - (i % 2) * 0.01, 2.2);
      mg.setMatrixAt(i, m4);
      col.set(i % 5 === 0 ? 0xf09a1a : i % 3 === 0 ? 0xffc21a : 0xf5760a);
      mg.setColorAt(i, col);
    }
    sg.add(mg);
    const nm = new THREE.Group();
    nm.userData.dynamic = true;
    nm.position.set(-0.35, 2.42, 2.2);
    nm.add(strut([0, 0, 0], [0, -0.25, 0], 0.004, S.black, 4));
    const lemon = sphere(0.04, std(0xe8d33a, 0.6), 0, -0.1, 0, 12, 8);
    lemon.scale.y = 1.2;
    nm.add(lemon);
    for (let k = 0; k < 5; k++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.11, 6), std(0x2f8f2f, 0.6));
      c.position.set(Math.sin(k * 1.7) * 0.02, -0.22 - (k % 2) * 0.03, Math.cos(k * 1.7) * 0.02);
      c.rotation.x = Math.PI;
      nm.add(c);
    }
    sg.add(nm);
    anims.push((t) => {
      nm.rotation.z = Math.sin(t * 1.5) * 0.06;
    });
  }

  // snack-packet strands (the classic tapri front)
  {
    const defs = [
      ["#d2282e", "#ffd23f", "MASALA"],
      ["#2a63b5", "#f2f2f2", "CHIPS"],
      ["#2f9a54", "#fff07a", "NAMKEEN"],
      ["#f08a1a", "#7a1f1a", "KURKURE"],
      ["#7a3a9a", "#ffe08a", "SEV"],
      ["#e8d33a", "#c1272d", "BHUJIA"]
    ];
    const mats = defs.map(([a, b, l]) => std(0xffffff, 0.45, { map: packetTexture(rng, a, b, l), side: THREE.DoubleSide }));
    const pgeo = new THREE.BoxGeometry(0.11, 0.17, 0.012);
    const strands = [];
    [-2.95, -2.7, -2.45, 1.85, 2.1].forEach((x, si) => {
      const strand = new THREE.Group();
      strand.userData.dynamic = true;
      strand.position.set(x, 2.42, 2.12);
      strand.add(strut([0, 0, 0], [0, -1.4, 0], 0.004, S.black, 3));
      for (let k = 0; k < 7; k++) {
        const p = new THREE.Mesh(pgeo, mats[(si * 2 + k) % 6]);
        p.position.set(0, -0.16 - k * 0.19, 0);
        p.rotation.y = (rng() - 0.5) * 0.5;
        p.castShadow = true;
        strand.add(p);
      }
      sg.add(strand);
      strands.push(strand);
    });
    anims.push((t) => {
      strands.forEach((s, i) => {
        s.rotation.z = Math.sin(t * 1.2 + i) * 0.035;
        s.rotation.x = Math.sin(t * 0.9 + i * 2) * 0.03;
      });
    });
  }

  /* ---------------- Counter ---------------- */
  const TOP = 0.99;
  const cWidth = 4.3;
  const cx = -0.65;
  const counterBody = box(cWidth, 0.95, 0.75, S.woodDark, cx, 0.475, 1.025);
  sg.add(counterBody);
  let counterTexNow = counterFrontTexture(rng, lang);
  const counterFrontMat = std(0xffffff, 0.8, { map: counterTexNow, bumpMap: counterTexNow, bumpScale: 0.4 });
  const counterFront = new THREE.Mesh(new THREE.PlaneGeometry(cWidth - 0.1, 0.82), counterFrontMat);
  counterFront.userData.noMerge = true;
  counterFront.position.set(cx, 0.5, 1.403);
  sg.add(counterFront);
  sg.add(box(cWidth + 0.14, 0.04, 0.9, std(0xb5babd, 0.38, { metalness: 0.85 }), cx, 0.97, 1.03));
  sg.add(box(cWidth + 0.1, 0.08, 0.04, S.woodDark, cx, 0.04, 1.4));

  // LPG cylinder + stove + kettle + pan
  const lpg = makeLPG(S);
  lpg.position.set(-3.0, 0, 0.9);
  sg.add(lpg);
  const stove = makeStove(S);
  stove.position.set(-2.0, TOP, 0.92);
  sg.add(stove);
  const kettle = makeKettle(S);
  kettle.position.set(-2.2, TOP + 0.1, 0.92);
  kettle.rotation.y = 0.5;
  sg.add(kettle);
  const pan = makePan(S);
  pan.position.set(-1.8, TOP + 0.1, 0.92);
  sg.add(pan);
  {
    const pts = [
      [-2.9, 0.62, 0.9],
      [-2.75, 0.5, 0.95],
      [-2.5, 0.7, 1.02],
      [-2.3, TOP + 0.05, 1.02]
    ];
    for (let i = 0; i < pts.length - 1; i++) sg.add(strut(pts[i], pts[i + 1], 0.014, std(0xd9631a, 0.6), 6));
  }
  const stirSteam = makeSteam(sg, S.steam, [-1.8, TOP + 0.26, 0.92], { count: 8, rise: 0.8, size: 0.28, speed: 0.3, opacity: 0.42 });
  const kettleSteam = makeSteam(sg, S.steam, [-2.12, TOP + 0.5, 0.88], { count: 8, rise: 0.9, size: 0.26, speed: 0.34, opacity: 0.38 });

  // steel milk can, masala box, tray of chai, glass rack, jars, buns, kulhads
  const milk = makeSteelCan(S, { r: 0.1, h: 0.3 });
  milk.position.set(-1.12, TOP, 0.84);
  sg.add(milk);
  const mb = makeMasalaBox(S, rng);
  mb.position.set(-1.0, TOP, 0.78);
  sg.add(mb);

  const rack = new THREE.Group();
  rack.add(box(0.62, 0.02, 0.3, S.steel, 0, 0.01, 0));
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 6; c++) {
      const gl = makeChaiGlass(S, false);
      gl.position.set(-0.25 + c * 0.1, 0.02, -0.07 + r * 0.14);
      rack.add(gl);
    }
  }
  rack.position.set(-0.45, TOP, 0.92);
  sg.add(rack);

  const tray = new THREE.Group();
  tray.add(cyl(0.16, 0.16, 0.012, S.steel, 24, 0, 0.006, 0));
  [[0.06, 0.04], [-0.06, 0.05], [0.0, -0.07], [-0.07, -0.04]].forEach(([x, z]) => {
    const gl = makeChaiGlass(S, true);
    gl.position.set(x, 0.025, z);
    tray.add(gl);
  });
  tray.position.set(0.25, TOP, 0.95);
  sg.add(tray);
  const trayGlowSteam = makeSteam(sg, S.steam, [0.25, TOP + 0.14, 0.95], { count: 4, rise: 0.3, size: 0.11, speed: 0.28, opacity: 0.25 });

  [
    [0.72, 0xc1272d, 0xd7a257],
    [1.02, 0x2a63b5, 0xeacb8a],
    [1.32, 0xe8b21a, 0xc98a45]
  ].forEach(([x, lidC, fillC]) => {
    const j = makeJar(S, { lid: lidC, fill: fillC });
    j.position.set(x, TOP, 1.2);
    sg.add(j);
  });
  {
    const plate = new THREE.Group();
    plate.add(cyl(0.15, 0.12, 0.02, S.steel, 22, 0, 0.01, 0));
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU;
      const b = sphere(0.05, std(0xc88a42, 0.8), Math.cos(a) * 0.07, 0.055, Math.sin(a) * 0.07, 10, 8);
      b.scale.y = 0.7;
      plate.add(b);
    }
    plate.position.set(0.55, TOP, 0.8);
    sg.add(plate);
  }
  for (let k = 0; k < 6; k++) {
    const kh = makeKulhad(S);
    kh.position.set(1.28, TOP + k * 0.032, 0.78);
    kh.scale.setScalar(0.96);
    sg.add(kh);
  }
  {
    const news = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.012, 0.28),
      std(0xffffff, 0.95, {
        map: canvasTex(128, 96, (ctx, w, h) => {
          ctx.fillStyle = "#e9e2cf";
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = "#2a2a2a";
          ctx.fillRect(8, 8, w - 16, 12);
          for (let y = 28; y < h - 6; y += 6) ctx.fillRect(8, y, 40 + ((y * 7) % 60), 2);
          ctx.fillStyle = "#777";
          ctx.fillRect(w / 2 + 6, 28, 46, 40);
        })
      })
    );
    news.position.set(1.05, TOP + 0.007, 0.78);
    news.rotation.y = 0.3;
    sg.add(news);
    const stone = sphere(0.04, std(0x6e675c, 0.95), 1.12, TOP + 0.04, 0.8, 8, 6);
    sg.add(stone);
  }

  // hanging strainer (chalni) + cash tin
  {
    const chalni = new THREE.Group();
    chalni.add(new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.006, 6, 20), S.steel));
    chalni.add(strut([0.07, 0, 0], [0.22, 0.02, 0], 0.007, S.steel, 5));
    chalni.add(new THREE.Mesh(new THREE.CircleGeometry(0.068, 18), new THREE.MeshStandardMaterial({ color: 0xcfd2d4, metalness: 0.7, roughness: 0.5, transparent: true, opacity: 0.55, side: THREE.DoubleSide })));
    chalni.position.set(-2.55, 1.35, -1.55);
    sg.add(chalni);
  }

  /* ---------------- Back wall shelves ---------------- */
  [[1.5, -2.95, 1.45, 4.4], [2.0, -2.95, 0.9, 3.8]].forEach(([y, x0, , len]) => {
    sg.add(box(len, 0.04, 0.3, S.wood, x0 + len / 2, y, -1.45));
    [x0 + 0.3, x0 + len - 0.3].forEach((x) => sg.add(box(0.04, 0.2, 0.26, S.woodDark, x, y - 0.12, -1.46)));
  });
  {
    const y1 = 1.52;
    const jarCols = [[0xc1272d, 0xd7a257], [0x2a63b5, 0xeacb8a], [0xe8b21a, 0xc98a45], [0x2f9a54, 0xd8b56a]];
    jarCols.forEach(([l, f], i) => {
      const j = makeJar(S, { lid: l, fill: f, h: 0.26, r: 0.09 });
      j.position.set(-2.6 + i * 0.28, y1, -1.45);
      sg.add(j);
    });
    [0xc1272d, 0x2c6e49, 0x244f8f].forEach((c, i) => {
      const t = makeTin(S, c);
      t.position.set(-1.4 + i * 0.2, y1, -1.45);
      sg.add(t);
    });
    const th = makeThermos(S);
    th.position.set(-0.6, y1, -1.45);
    sg.add(th);
    const th2 = makeThermos(S);
    th2.position.set(-0.4, y1, -1.45);
    sg.add(th2);
    const y2 = 2.02;
    [0xb5231b, 0x1f6f6a, 0xe8b21a, 0x244f8f].forEach((c, i) => {
      const t = makeTin(S, c);
      t.position.set(-2.6 + i * 0.22, y2, -1.45);
      sg.add(t);
    });
    // transistor radio
    const radio = new THREE.Group();
    radio.add(box(0.28, 0.17, 0.1, std(0x2a2a2a, 0.6), 0, 0.085, 0));
    radio.add(box(0.12, 0.11, 0.01, std(0x6a5a3a, 0.9), -0.06, 0.085, 0.055));
    const knob = cyl(0.025, 0.025, 0.012, S.steel, 10, 0.09, 0.1, 0.055);
    knob.rotation.x = Math.PI / 2;
    radio.add(knob);
    radio.add(strut([0.1, 0.17, 0], [0.16, 0.32, 0], 0.004, S.steel, 4));
    radio.position.set(-0.9, y2, -1.45);
    sg.add(radio);
    const kt = makeKettle(S);
    kt.scale.setScalar(0.8);
    kt.position.set(0.1, y2, -1.45);
    sg.add(kt);
  }

  // shrine: Om frame, marigold, diya, agarbatti
  let incense;
  {
    const frameMat = std(0xffffff, 0.6, { map: omFrameTexture(), emissive: 0xff8a2a, emissiveIntensity: 0.15 });
    sg.add(box(0.42, 0.42, 0.03, S.woodDark, 1.95, 2.25, -1.57));
    const fr = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36), frameMat);
    fr.position.set(1.95, 2.25, -1.55);
    sg.add(fr);
    sg.add(box(0.5, 0.035, 0.22, S.wood, 1.95, 1.9, -1.49));
    const garl = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const t = i / 11;
      const m = sphere(0.022, std(i % 2 ? 0xf5760a : 0xffc21a, 0.85), 1.72 + 0.46 * t, 2.46 - Math.sin(Math.PI * t) * 0.12 - 0.0, -1.53, 6, 5);
      garl.add(m);
    }
    sg.add(garl);
    const diya = lathe(
      [
        [0, 0],
        [0.03, 0],
        [0.045, 0.02],
        [0.04, 0.025],
        [0.03, 0.015]
      ],
      new THREE.MeshStandardMaterial({ color: 0xb2562b, roughness: 0.95, side: THREE.DoubleSide }),
      14
    );
    diya.position.set(1.8, 1.92, -1.45);
    sg.add(diya);
    const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glow, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, color: 0xffb040 }));
    flame.position.set(1.8, 1.97, -1.44);
    flame.scale.set(0.09, 0.14, 1);
    sg.add(flame);
    sg.add(cyl(0.02, 0.025, 0.025, S.steelDull, 8, 2.0, 1.93, -1.45));
    sg.add(cyl(0.003, 0.003, 0.22, std(0x6a3a20, 0.9), 4, 2.0, 2.06, -1.45));
    anims.push((t) => {
      flame.scale.set(0.09 + Math.sin(t * 19) * 0.008, 0.14 + Math.sin(t * 23) * 0.015, 1);
    });
    incense = makeSteam(sg, S.smoke, [2.0, 2.18, -1.45], { count: 6, rise: 0.55, size: 0.12, speed: 0.22, opacity: 0.3 });
  }

  // menu board + calendar on the wall
  const menu = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.66), std(0xffffff, 0.85, { map: menuTex }));
  menu.userData.noMerge = true;
  menu.position.set(2.65, 1.75, -1.55);
  sg.add(menu);
  sg.add(box(0.66, 0.72, 0.02, S.woodDark, 2.65, 1.75, -1.575));
  const cal = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.45), std(0xffffff, 0.9, { map: calendarTexture(rng) }));
  cal.position.set(2.65, 2.4, -1.57);
  sg.add(cal);

  // tube light + hanging bulbs with glow
  {
    const tube = box(1.2, 0.045, 0.07, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeef6ff, emissiveIntensity: 1.6 }), 0.1, 2.62, -1.42);
    sg.add(tube);
    const g1 = new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glow, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, color: 0xcfe2ff, opacity: 0.45 }));
    g1.position.set(0.1, 2.58, -1.3);
    g1.scale.set(1.8, 0.8, 1);
    sg.add(g1);
    [[-2.2, 1.0], [-1.3, 1.3], [-0.3, 1.2], [1.3, 1.2], [2.5, 0.6]].forEach(([x, z]) => {
      const yTop = 2.97 - 0.46 * ((z + 1.85) / 3.7);
      sg.add(strut([x, yTop, z], [x, yTop - 0.3, z], 0.004, S.black, 3));
      sg.add(cyl(0.022, 0.022, 0.04, std(0x222222, 0.6), 8, x, yTop - 0.32, z));
      sg.add(
        sphere(0.04, new THREE.MeshStandardMaterial({ color: 0xfff1c9, emissive: 0xffc870, emissiveIntensity: 2.0 }), x, yTop - 0.38, z, 12, 10)
      );
      const gs = new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glow, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.8 }));
      gs.position.set(x, yTop - 0.38, z);
      gs.scale.set(0.65, 0.65, 1);
      gs.userData.noPick = true;
      sg.add(gs);
    });
  }

  // water matka on iron stand
  const matka = makeMatka(S);
  matka.position.set(2.6, 0, -0.6);
  matka.scale.setScalar(0.95);
  sg.add(matka);

  /* ---------------- Seating & street furniture ---------------- */
  const bench = makeBench(S, 1.6);
  bench.position.set(2.3, 0, 2.7);
  sg.add(bench);
  const stool = makeStool(S, 0xc1272d);
  stool.position.set(-2.6, 0, 3.0);
  stool.rotation.y = 0.4;
  sg.add(stool);
  const chair = makePlasticChair(S, 0x2a63b5);
  chair.position.set(-1.7, 0, 3.0);
  chair.rotation.y = 3.4;
  sg.add(chair);
  const bin = makeDustbin(S);
  bin.position.set(3.0, 0, -1.2);
  sg.add(bin);

  // patiyu (tally board) on an easel
  {
    const pat = new THREE.Group();
    pat.add(box(1.04, 0.98, 0.05, S.woodDark, 0, 1.4, 0));
    const board = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.89), std(0xffffff, 0.8, { map: patiyuTex, emissive: 0xffffff, emissiveMap: patiyuTex, emissiveIntensity: 0.12 }));
    board.userData.noMerge = true;
    board.position.set(0, 1.4, 0.03);
    pat.add(board);
    [-0.4, 0.4].forEach((x) => {
      pat.add(strut([x, 0.92, -0.02], [x * 1.15, 0, 0.12], 0.025, S.woodDark, 6));
      pat.add(strut([x, 0.92, -0.02], [x * 1.15, 0, -0.45], 0.022, S.woodDark, 6));
    });
    pat.add(box(0.9, 0.03, 0.05, S.woodDark, 0, 0.88, 0.05));
    pat.add(box(0.07, 0.015, 0.02, std(0xf4f0e6, 0.9), 0.25, 0.905, 0.075));
    pat.position.set(-4.2, 0, 2.3);
    pat.rotation.y = 0.35;
    sg.add(pat);
  }

  // bicycle with milk cans
  {
    const outer = new THREE.Group();
    const lean = new THREE.Group();
    const bike = makeBicycle(S, true);
    lean.add(bike);
    lean.rotation.x = 0.12;
    outer.add(lean);
    outer.position.set(-5.6, 0, 2.0);
    outer.rotation.y = 0.5;
    sg.add(outer);
  }

  // spare plastic chair & stool on the right + a stray dog
  const chair2 = makePlasticChair(S, 0x2f9a54);
  chair2.position.set(4.6, 0, 1.4);
  chair2.rotation.y = 0.6;
  sg.add(chair2);

  const dog = makeDog(S);
  dog.userData.dynamic = true;
  dog.position.set(5.6, 0, 2.6);
  dog.rotation.y = 2.5;
  sg.add(dog);
  anims.push((t) => {
    const b = dog.userData.body;
    b.scale.y = 0.8 + Math.sin(t * 1.6) * 0.025;
  });

  // used kulhads lying around, tea stains
  for (let i = 0; i < 7; i++) {
    const kh = makeKulhad(S);
    kh.position.set(-2 + rng() * 6.4, 0.035, 3.4 + rng() * 0.5);
    kh.rotation.set(Math.PI / 2 + (rng() - 0.5) * 0.6, rng() * 3, rng() * 3);
    sg.add(kh);
  }

  // puddle at road edge
  {
    const pd = new THREE.Mesh(
      new THREE.CircleGeometry(0.8, 28),
      new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.04, metalness: 0.0, transparent: true, opacity: 0.8 })
    );
    pd.rotation.x = -Math.PI / 2;
    pd.scale.set(2.2, 1, 1);
    pd.position.set(1.4, -FP + 0.012, 4.7);
    sg.add(pd);
  }

  // crows
  const crow1 = makeCrow(S);
  crow1.userData.dynamic = true;
  crow1.position.set(-1.25, 3.4, 2.12);
  crow1.rotation.y = 1.2;
  sg.add(crow1);
  const crow2 = makeCrow(S);
  crow2.userData.dynamic = true;
  crow2.position.set(2.7, 2.56, 1.4);
  crow2.rotation.y = -0.8;
  sg.add(crow2);
  anims.push((t) => {
    crow1.userData.head.rotation.y = Math.sin(t * 0.9) * 0.9 * Math.max(0, Math.sin(t * 0.3));
    crow2.userData.head.rotation.y = Math.sin(t * 1.1 + 2) * 0.7;
    crow2.position.y = 2.56 + Math.max(0, Math.sin(t * 0.6 + 1) - 0.92) * 0.2;
  });

  /* ---------------- Electric pole & wires ---------------- */
  {
    const poleM = std(0x8f8a80, 0.95);
    const poles = [-34, -21, -7.2, 9.0, 24, 38];
    poles.forEach((x) => {
      const p = cyl(0.1, 0.14, 7.8, poleM, 10, x, 3.9, 3.7);
      p.castShadow = true;
      scene.add(p);
      const arm = box(0.1, 0.1, 1.6, std(0x3a3a3a, 0.7), x, 7.2, 3.7);
      scene.add(arm);
      [-0.6, -0.2, 0.2, 0.6].forEach((dz) => scene.add(cyl(0.03, 0.03, 0.12, std(0x5a4a3a, 0.5), 8, x, 7.3, 3.7 + dz)));
      scene.add(box(0.4, 0.5, 0.25, std(0x2c3a40, 0.7), x + 0.22, 5.4, 3.7));
    });
    const wireM = new THREE.MeshBasicMaterial({ color: 0x151515 });
    for (let s = 0; s < poles.length - 1; s++) {
      [-0.6, -0.2, 0.2, 0.6].forEach((dz, i) => {
        const pts = catenary([poles[s], 7.3, 3.7 + dz], [poles[s + 1], 7.3, 3.7 + dz], 0.6 + i * 0.1 + (s % 2) * 0.2, 24);
        scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.012, 3, false), wireM));
      });
    }
    // service wire down to the tapri
    const sv = catenary([-7.2, 6.0, 3.7], [-3.15, FP + 2.5, 1.95], 0.5, 20);
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sv), 20, 0.01, 3, false), wireM));
    const sv2 = catenary([-7.2, 5.7, 3.7], [-3.0, FP + 2.9, -1.4], 0.6, 20);
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sv2), 20, 0.01, 3, false), wireM));
  }

  /* ---------------- People ---------------- */
  const people = [];

  const vendor = createPerson({ skin: 0xa66a42, shirt: 0xd8d0bb, lungi: true, topi: true, gamchha: true, scale: 0.96, sleeves: "short" }, S);
  vendor.position.set(-1.75, 0, 0.4);
  sg.add(vendor);
  const ladle = makeLadle(S);
  const vArmR = vendor.userData.armR;
  const vArmL = vendor.userData.armL;
  vArmR.el.add(ladle);
  ladle.position.set(0, -0.26, 0);
  ladle.rotation.x = 1.05;
  const vGlass = makeChaiGlass(S, true);
  vArmL.el.add(vGlass);
  vGlass.position.set(0, -0.27, 0);
  people.push(vendor);

  const driver = createPerson({ skin: 0x9a6038, shirt: 0xb7a46a, lower: 0x8c7d4e, scale: 0.94, moustache: true, hair: 0x120e0b }, S);
  driver.position.set(-0.75, 0, 2.05);
  driver.rotation.y = -2.2;
  sg.add(driver);
  const dGlass = makeChaiGlass(S, true);
  driver.userData.armR.el.add(dGlass);
  dGlass.position.set(0, -0.27, 0);

  const officeMan = createPerson({ skin: 0xb87a50, shirt: 0xe9eef5, lower: 0x2c3340, scale: 0.94, sitting: true, seatHeight: 0.4, moustache: false, hair: 0x1a1410 }, S);
  officeMan.position.set(2.05, 0, 2.72);
  sg.add(officeMan);
  const oGlass = makeChaiGlass(S, true);
  officeMan.userData.armR.el.add(oGlass);
  oGlass.position.set(0, -0.27, 0);

  // poses + animation
  vArmL.sh.rotation.set(-0.45, 0, 0.12);
  vArmL.el.rotation.set(-1.45, 0, 0);
  driver.userData.armL.sh.rotation.set(0.1, 0, 0.12);
  driver.userData.armL.el.rotation.set(-0.5, 0, 0);
  officeMan.userData.armL.sh.rotation.set(-0.75, 0, 0.1);
  officeMan.userData.armL.el.rotation.set(-0.35, 0, 0);

  // sip pose solved numerically so the glass meets the lips
  const SIP_D = { sh: [-0.862, -0.489, -1.389], el: [-2.192, 0.28, 0] };
  const SIP_O = { sh: [-1.317, -0.705, -0.773], el: [-2.195, 0.431, 0] };
  const REST_D = { sh: [-0.25, 0, -0.1], el: [-0.9, 0, 0] };
  const REST_O = { sh: [-0.6, 0, -0.1], el: [-0.6, 0, 0] };
  const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

  anims.push((t) => {
    // vendor stirs the pot (pose solved so the ladle sits in the pan)
    const s = Math.sin(t * 3.4);
    const c = Math.cos(t * 3.4);
    vArmR.sh.rotation.set(-1.63 + s * 0.05, 0, -0.43 + c * 0.05);
    vArmR.el.rotation.set(-0.38 + c * 0.06, 0, 0);
    ladle.rotation.x = 1.77 + s * 0.03;
    vendor.userData.head.rotation.y = Math.sin(t * 0.4) * 0.35;
    vendor.userData.head.rotation.x = Math.sin(t * 0.7) * 0.04 + 0.05;
    vendor.userData.body.rotation.y = Math.sin(t * 0.5) * 0.04;
    keepUpright(vendor, vArmL.el, vGlass);

    const sip = (ph, person, glass, rest, pose) => {
      const k = smooth(0, 0.18, ph) - smooth(0.6, 0.78, ph);
      const a = person.userData.armR;
      const sh = lerp3(rest.sh, pose.sh, k);
      const el = lerp3(rest.el, pose.el, k);
      a.sh.rotation.set(sh[0], sh[1], sh[2]);
      a.el.rotation.set(el[0], el[1], el[2]);
      person.userData.head.rotation.x = -0.1 * k + 0.02;
      keepUpright(person, a.el, glass);
    };
    sip((t / 7 + 0.1) % 1, driver, dGlass, REST_D, SIP_D);
    sip((t / 9 + 0.55) % 1, officeMan, oGlass, REST_O, SIP_O);
    driver.userData.head.rotation.y = Math.sin(t * 0.5 + 1) * 0.25;
    officeMan.userData.head.rotation.y = Math.sin(t * 0.35) * 0.4;
  });

  /* ---------------- City, neighbours, traffic, visitors ---------------- */
  const E = { S, rng, scene, sg, anims, FP, mobile, aniso, keepUpright, debug: {} };
  addCity(E);
  buildKiosk(E, { x: -9.2, paint: 0x2f7a4b, text: lang === "en" ? "Jay Ambe Paan Shop" : "જય અંબે પાન શોપ", bg: "#7a1f1a", fg: "#ffe9b0", shirt: 0xcdbf9e, skin: 0xa66a42 });
  buildFoodCart(E, { x: -14.3, kind: "samosa", text: lang === "en" ? "Hot Bhajiya Samosa" : "ગરમ ભજીયા સમોસા", bg: "#1f5a8a", fg: "#fff3c4", umbA: "#d9522a", umbB: "#f4e4b8", shirt: 0xd9d2bf, skin: 0x9a6038 });
  buildFoodCart(E, { x: -19.2, kind: "panipuri", text: lang === "en" ? "Pani Puri Centre" : "પાણીપુરી સેન્ટર", bg: "#6b2a7a", fg: "#ffe9b0", umbA: "#2a7a5a", umbB: "#f4e4b8", shirt: 0x7a9bb8, skin: 0xb27a52 });
  buildKiosk(E, { x: -24.2, paint: 0x2a5d8f, text: lang === "en" ? "Shree Soda & Cold Drinks" : "શ્રી સોડા શોપ", bg: "#1b3a5c", fg: "#fff3c4", shirt: 0xb85a3a, skin: 0xb87a50 });
  buildFoodCart(E, { x: 8.4, kind: "juice", text: lang === "en" ? "Fresh Sugarcane Juice" : "શેરડીનો રસ", bg: "#2f7a3a", fg: "#fff3c4", umbA: "#2f8a3a", umbB: "#f4f0dc", shirt: 0xe9e6dc, skin: 0xa66a42 });
  buildFoodCart(E, { x: 13.4, kind: "fruit", text: lang === "en" ? "Fresh Fruits" : "તાજા ફળો", bg: "#c1272d", fg: "#fff3c4", umbA: "#f08a1a", umbB: "#fff0c4", shirt: 0x6f8f4a, skin: 0xb27a52 });
  buildKiosk(E, { x: 18.6, paint: 0xd9722a, text: lang === "en" ? "Maa Chamunda Snacks" : "માઁ ચામુંડા નાસ્તા", bg: "#7a3a14", fg: "#ffe9b0", shirt: 0x8a5aa0, skin: 0x9a6038 });
  buildFoodCart(E, { x: 23.6, kind: "samosa", text: lang === "en" ? "Garam Garam Vada" : "ગરમ ગરમ વડા", bg: "#a4262c", fg: "#fff3c4", umbA: "#e8b21a", umbB: "#b5231b", shirt: 0xcdbf9e, skin: 0x9a6038 });
  const trafficUpdate = addTraffic(E);
  Object.assign(neighbourDebug, E.debug);

  /* ---------------- Dust motes in the evening light ---------------- */
  const DUST = mobile ? 70 : 150;
  const dustPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) {
    dustPos[i * 3] = -6 + rng() * 12;
    dustPos[i * 3 + 1] = 0.3 + rng() * 3;
    dustPos[i * 3 + 2] = -1.4 + rng() * 5.5;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({ map: S.glow, color: 0xffe2b0, size: 0.07, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  dust.userData.noPick = true;
  scene.add(dust);

  /* ---------------- Shadows on everything static in the stall ---------------- */
  enableShadows(sg);
  if (mobile) {
    const v = new THREE.Vector3();
    sg.traverse((o) => {
      if (o.isMesh && o.castShadow) {
        o.geometry.computeBoundingSphere();
        const r = o.geometry.boundingSphere.radius * o.getWorldScale(v).x;
        if (r < 0.28) o.castShadow = false;
      }
    });
  }

  /* ---------------- Per-frame update ---------------- */
  mergeStatic(scene);
  const flames = stove.userData.flames;
  const incenseUpd = incense;
  const update = (t, dt, reduced) => {
    for (const a of anims) a(t, dt);
    if (reduced) return;
    stirSteam(t);
    kettleSteam(t);
    trayGlowSteam(t);
    incenseUpd(t);
    for (const f of flames) {
      const k = 0.8 + Math.sin(t * 22 + f.userData.phase) * 0.25;
      f.scale.set(1, k, 1);
    }
    trafficUpdate(t, dt);
    const p = dustGeo.attributes.position;
    for (let i = 0; i < DUST; i++) {
      p.array[i * 3] += Math.sin(t * 0.3 + i) * 0.0015;
      p.array[i * 3 + 1] += Math.sin(t * 0.5 + i * 1.3) * 0.0012 + 0.0004;
      if (p.array[i * 3 + 1] > 3.4) p.array[i * 3 + 1] = 0.3;
    }
    p.needsUpdate = true;
  };

  const setLang = (l) => {
    const nt = counterFrontTexture(rng, l);
    counterFrontMat.map = nt;
    counterFrontMat.bumpMap = nt;
    counterFrontMat.needsUpdate = true;
    counterTexNow.dispose();
    counterTexNow = nt;
  };

  const dispose = () => {
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      ms.forEach((m) => {
        ["map", "bumpMap", "emissiveMap"].forEach((k) => {
          if (m[k] && m[k] !== signTex && m[k] !== patiyuTex && m[k] !== menuTex) m[k].dispose();
        });
        m.dispose();
      });
    });
  };

  return { scene, update, setLang, dispose, debug: { neighbours: neighbourDebug, vendor, ladle, pan, driver, dGlass, officeMan, oGlass, vGlass, kettle, bench, sg } };
}

export const buildStallWorld = buildChaiWorld;

/* ------------------------------------------------------------------ */
/*  React component (props / data flow unchanged)                      */
/* ------------------------------------------------------------------ */

const PRESET_BUTTONS = [
  { id: "stall", en: "Full Stall", gu: "આખો સ્ટોલ" },
  { id: "counter", en: "Chai Counter", gu: "ચા કાઉન્ટર" },
  { id: "patiyu", en: "Tally Board", gu: "હિસાબ બોર્ડ" },
  { id: "market", en: "Market Row", gu: "બજાર" },
  { id: "street", en: "Street", gu: "રસ્તો" },
  { id: "aerial", en: "Aerial", gu: "ઉપરથી" }
];

const getFullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;

/** on narrow / portrait screens pull the camera back so the whole stall stays in frame */
function fitPreset(p, aspect) {
  const k = aspect < 1.3 ? Math.min(2.1, 1.3 / Math.max(aspect, 0.3)) : 1;
  const t = p.target;
  return {
    pos: [t[0] + (p.pos[0] - t[0]) * k, t[1] + (p.pos[1] - t[1]) * k, t[2] + (p.pos[2] - t[2]) * k],
    target: t
  };
}

export default function TeaStallScene3D({
  vendorName,
  officeName,
  monthLabel,
  todayMorning = 0,
  todayAfternoon = 0,
  morningTotal = 0,
  afternoonTotal = 0,
  grandTotalCups = 0,
  grandTotalAmount = 0,
  ratePerCup = 10,
  lang = "en",
  fullscreen = false,
  onOpenContacts,
  onSwitchToEntry
}) {
  const wrapperRef = useRef(null);
  const mountRef = useRef(null);
  const signboardTexRef = useRef(null);
  const signboardCanvasRef = useRef(null);
  const patiyuTexRef = useRef(null);
  const patiyuCanvasRef = useRef(null);
  const menuTexRef = useRef(null);
  const menuCanvasRef = useRef(null);
  const worldRef = useRef(null);
  const aspectRef = useRef(1.6);
  const flightRef = useRef(null);
  const presetKeyRef = useRef("stall");
  const autoRotateRef = useRef(true);
  const hintDismissedRef = useRef(false);
  const latestRef = useRef({});
  latestRef.current = {
    vendorName,
    officeName,
    lang,
    monthLabel,
    todayTotal: todayMorning + todayAfternoon,
    morningTotal,
    afternoonTotal,
    grandTotalCups,
    grandTotalAmount,
    ratePerCup
  };

  const [webglSupported, setWebglSupported] = useState(() => isWebGLAvailable());
  const [activePreset, setActivePreset] = useState("stall");
  const [autoRotate, setAutoRotate] = useState(true);
  const [isFs, setIsFs] = useState(false);
  const [pseudoFs, setPseudoFs] = useState(false);
  const [hintVisible, setHintVisible] = useState(true);

  useEffect(() => {
    if (signboardCanvasRef.current && signboardTexRef.current) {
      drawSignboardCanvas(signboardCanvasRef.current, vendorName, officeName, lang);
      signboardTexRef.current.needsUpdate = true;
    }
  }, [vendorName, officeName, lang]);

  useEffect(() => {
    if (patiyuCanvasRef.current && patiyuTexRef.current) {
      drawPatiyuCanvas(patiyuCanvasRef.current, {
        lang,
        monthLabel,
        todayTotal: todayMorning + todayAfternoon,
        morningTotal,
        afternoonTotal,
        grandTotalCups,
        grandTotalAmount,
        ratePerCup
      });
      patiyuTexRef.current.needsUpdate = true;
    }
  }, [lang, monthLabel, todayMorning, todayAfternoon, morningTotal, afternoonTotal, grandTotalCups, grandTotalAmount, ratePerCup]);

  useEffect(() => {
    if (menuCanvasRef.current && menuTexRef.current) {
      drawMenuCanvas(menuCanvasRef.current, { lang, ratePerCup });
      menuTexRef.current.needsUpdate = true;
    }
  }, [lang, ratePerCup]);

  useEffect(() => {
    if (worldRef.current) worldRef.current.setLang(lang);
  }, [lang]);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  const selectPreset = (key) => {
    setActivePreset(key);
    presetKeyRef.current = key;
    flightRef.current = fitPreset(CAMERA_PRESETS[key], aspectRef.current);
  };

  /* ---------- full screen (native API, with a CSS fallback for iPhone Safari) ---------- */
  const toggleFullscreen = async () => {
    const el = wrapperRef.current;
    if (!el) return;
    if (pseudoFs) {
      setPseudoFs(false);
      return;
    }
    if (getFullscreenElement()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) exit.call(document);
      return;
    }
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) {
      try {
        await req.call(el);
        return;
      } catch {
        /* fall through to CSS fullscreen */
      }
    }
    setPseudoFs(true);
  };

  useEffect(() => {
    const onChange = () => setIsFs(Boolean(getFullscreenElement()));
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);

  useEffect(() => {
    if (!pseudoFs) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => {
      if (e.key === "Escape") setPseudoFs(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [pseudoFs]);

  useEffect(() => {
    const id = setTimeout(() => setHintVisible(false), 9000);
    return () => clearTimeout(id);
  }, []);

  /* ---------- three.js scene ---------- */
  useEffect(() => {
    if (!webglSupported) return undefined;
    const container = mountRef.current;
    if (!container) return undefined;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 520;
    aspectRef.current = width / height;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      try {
        renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "default" });
      } catch {
        setWebglSupported(false);
        return undefined;
      }
    }
    const dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LOOK.exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    renderer.domElement.style.touchAction = "none";

    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 1);

    // data-driven textures
    const P = latestRef.current;
    const signCanvas = document.createElement("canvas");
    signCanvas.width = 1024;
    signCanvas.height = 256;
    drawSignboardCanvas(signCanvas, P.vendorName, P.officeName, P.lang);
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    signTex.anisotropy = aniso;
    signboardCanvasRef.current = signCanvas;
    signboardTexRef.current = signTex;

    const patiyuCanvas = document.createElement("canvas");
    patiyuCanvas.width = 512;
    patiyuCanvas.height = 480;
    drawPatiyuCanvas(patiyuCanvas, P);
    const patiyuTex = new THREE.CanvasTexture(patiyuCanvas);
    patiyuTex.colorSpace = THREE.SRGBColorSpace;
    patiyuTex.anisotropy = aniso;
    patiyuCanvasRef.current = patiyuCanvas;
    patiyuTexRef.current = patiyuTex;

    const menuCanvas = document.createElement("canvas");
    menuCanvas.width = 256;
    menuCanvas.height = 280;
    drawMenuCanvas(menuCanvas, P);
    const menuTex = new THREE.CanvasTexture(menuCanvas);
    menuTex.colorSpace = THREE.SRGBColorSpace;
    menuTex.anisotropy = aniso;
    menuCanvasRef.current = menuCanvas;
    menuTexRef.current = menuTex;

    // web fonts may load after first paint -> redraw canvases once they are ready
    let fontsCancelled = false;
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (fontsCancelled) return;
        const L = latestRef.current;
        drawSignboardCanvas(signCanvas, L.vendorName, L.officeName, L.lang);
        drawPatiyuCanvas(patiyuCanvas, L);
        drawMenuCanvas(menuCanvas, L);
        signTex.needsUpdate = true;
        patiyuTex.needsUpdate = true;
        menuTex.needsUpdate = true;
        if (worldRef.current) worldRef.current.setLang(L.lang);
      });
    }

    const world = buildChaiWorld({ signTex, patiyuTex, menuTex, aniso, mobile: coarse, lang: P.lang });
    worldRef.current = world;
    const { scene } = world;

    // image-based lighting baked from the evening sky -> believable steel, glass & paint reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = buildEnvScene();
    const envRT = pmrem.fromScene(envScene, 0.02, 0.1, 300);
    scene.environment = envRT.texture;
    if ("environmentIntensity" in scene) {
      scene.environmentIntensity = LOOK.envIntensity;
    } else {
      scene.traverse((o) => {
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        ms.forEach((m) => {
          if ("envMapIntensity" in m) m.envMapIntensity = LOOK.envIntensity;
        });
      });
    }
    envScene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 1500);
    camera.position.set(14, 5, 15); // intro: fly in to the stall
    flightRef.current = fitPreset(CAMERA_PRESETS.stall, aspectRef.current);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(2, 1.6, 2);
    camera.lookAt(controls.target);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.rotateSpeed = 0.7;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.8;
    controls.minDistance = 0.9;
    controls.maxDistance = 34;
    controls.minPolarAngle = 0.05;
    controls.maxPolarAngle = Math.PI / 2 + 0.12;
    controls.minAzimuthAngle = -1.3;
    controls.maxAzimuthAngle = 1.3;
    controls.autoRotateSpeed = 0.45;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

    let resumeAutoAt = performance.now() + 6000;
    let swayDir = 1;
    const dismissHint = () => {
      if (hintDismissedRef.current) return;
      hintDismissedRef.current = true;
      setHintVisible(false);
    };
    const onControlsStart = () => {
      flightRef.current = null;
      resumeAutoAt = Number.POSITIVE_INFINITY;
      dismissHint();
    };
    const onControlsEnd = () => {
      resumeAutoAt = performance.now() + 6000;
    };
    controls.addEventListener("start", onControlsStart);
    controls.addEventListener("end", onControlsEnd);

    /* double-tap / double-click anywhere -> fly in and inspect that spot */
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let downPt = { x: 0, y: 0 };
    let lastTap = { t: 0, x: 0, y: 0 };
    const focusAt = (clientX, clientY) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(scene.children, true).find((h) => {
        if (!h.object.isMesh || h.object.userData.noPick || h.distance > 60) return false;
        const m = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
        return !(m && m.transparent);
      });
      if (!hit) return;
      const dir = camera.position.clone().sub(hit.point).normalize();
      const dist = THREE.MathUtils.clamp(camera.position.distanceTo(hit.point) * 0.45, 1.4, 6);
      const pos = hit.point.clone().addScaledVector(dir, dist);
      pos.y = Math.max(pos.y, 0.7);
      flightRef.current = { pos: pos.toArray(), target: hit.point.toArray() };
      presetKeyRef.current = "free";
      setActivePreset(null);
    };
    const onPointerDown = (e) => {
      downPt = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e) => {
      if (Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) > 8) return;
      const now = performance.now();
      if (now - lastTap.t < 340 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 26) {
        lastTap.t = 0;
        focusAt(e.clientX, e.clientY);
      } else {
        lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          aspectRef.current = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        }
      }
    });
    resizeObserver.observe(container);

    let isVisible = true;
    const io = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    io.observe(container);

    const clock = new THREE.Clock();
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible || document.hidden) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.getElapsedTime();

      const f = flightRef.current;
      if (f) {
        tmpA.set(f.pos[0], f.pos[1], f.pos[2]);
        tmpB.set(f.target[0], f.target[1], f.target[2]);
        const k = 1 - Math.exp(-dt * 3.2);
        camera.position.lerp(tmpA, k);
        controls.target.lerp(tmpB, k);
        if (camera.position.distanceTo(tmpA) < 0.05 && controls.target.distanceTo(tmpB) < 0.05) flightRef.current = null;
      }

      // gentle left-right sway instead of a full orbit (the stall has a wall behind it)
      const az = controls.getAzimuthalAngle();
      if (az > 0.85) swayDir = 1;
      else if (az < -0.5) swayDir = -1;
      controls.autoRotateSpeed = 0.45 * swayDir;
      controls.autoRotate =
        !prefersReducedMotion &&
        autoRotateRef.current &&
        !flightRef.current &&
        presetKeyRef.current !== "street" &&
        presetKeyRef.current !== "market" &&
        presetKeyRef.current !== "aerial" &&
        performance.now() > resumeAutoAt;
      controls.update();

      // keep the viewer on the street side of the wall, inside the plaza
      const tg = controls.target;
      tg.x = THREE.MathUtils.clamp(tg.x, -30, 30);
      tg.z = THREE.MathUtils.clamp(tg.z, -1.0, 7);
      tg.y = THREE.MathUtils.clamp(tg.y, 0.2, 12);
      camera.position.x = THREE.MathUtils.clamp(camera.position.x, -55, 55);
      camera.position.z = THREE.MathUtils.clamp(camera.position.z, -0.6, 21);
      camera.position.y = THREE.MathUtils.clamp(camera.position.y, 0.5, 30);

      world.update(t, dt, prefersReducedMotion);
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      fontsCancelled = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      io.disconnect();
      controls.removeEventListener("start", onControlsStart);
      controls.removeEventListener("end", onControlsEnd);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      controls.dispose();
      world.dispose();
      worldRef.current = null;
      envRT.dispose();
      pmrem.dispose();
      signTex.dispose();
      patiyuTex.dispose();
      menuTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglSupported]);

  const fullActive = isFs || pseudoFs || fullscreen;
  const frameClass = isFs
    ? "relative h-screen w-screen rounded-none border-0"
    : pseudoFs
      ? "fixed inset-0 z-[9999] h-[100dvh] w-screen rounded-none border-0"
      : fullscreen
        ? "relative h-full w-full rounded-none border-0"
        : "relative w-full h-[74vh] min-h-[480px] max-h-[780px] rounded-3xl border border-amber-700/50 shadow-[0_24px_60px_rgba(28,25,23,0.45)]";

  const hudBtn =
    "pointer-events-auto flex items-center justify-center w-10 h-10 rounded-2xl bg-stone-950/80 backdrop-blur-md border border-amber-500/35 text-amber-200 hover:bg-stone-900 hover:text-amber-100 shadow-xl transition active:scale-95";

  return (
    <div ref={wrapperRef} className={`${frameClass} overflow-hidden bg-stone-950 no-print`}>
      {webglSupported ? (
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-stone-900 via-amber-950/70 to-stone-950 text-amber-100 p-6 overflow-y-auto">
          <div className="w-full max-w-md rounded-3xl bg-stone-950/85 border-2 border-amber-500/40 shadow-2xl p-6 text-center space-y-4">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300">
              <Coffee className="w-8 h-8" />
            </div>
            <div>
              <div className="text-lg font-black text-amber-200">{vendorName}</div>
              <div className="text-xs text-amber-300/80">{officeName} • {monthLabel}</div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-left bg-stone-900/80 p-3.5 rounded-2xl border border-amber-700/30 text-xs">
              <div>
                <div className="text-stone-400">{lang === "en" ? "Morning Total" : "સવાર કુલ"}</div>
                <div className="text-base font-black text-orange-300">{morningTotal} {lang === "en" ? "Cups" : "કપ"}</div>
              </div>
              <div>
                <div className="text-stone-400">{lang === "en" ? "Afternoon Total" : "બપોર કુલ"}</div>
                <div className="text-base font-black text-sky-300">{afternoonTotal} {lang === "en" ? "Cups" : "કપ"}</div>
              </div>
              <div>
                <div className="text-stone-400">{lang === "en" ? "Month Total" : "માસિક કુલ"}</div>
                <div className="text-base font-black text-amber-300">{grandTotalCups} {lang === "en" ? "Cups" : "કપ"}</div>
              </div>
              <div>
                <div className="text-stone-400">{lang === "en" ? "Total Bill" : "કુલ બિલ"} (₹{ratePerCup}/cup)</div>
                <div className="text-base font-black text-emerald-400">₹{grandTotalAmount.toLocaleString("en-IN")}</div>
              </div>
            </div>
            <p className="text-[11px] text-stone-400">
              {lang === "en"
                ? "3D view is paused (enable Hardware Acceleration in Chrome for 3D)."
                : "આ બ્રાઉઝરમાં 3D બંધ છે (Chrome માં Hardware Acceleration ચાલુ કરો)."}
            </p>
          </div>
        </div>
      )}

      {/* Top HUD */}
      <div className="pointer-events-none absolute top-4 left-4 right-4 flex flex-wrap items-start justify-between gap-3">
        <div className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-stone-950/80 backdrop-blur-md border border-amber-500/35 text-white shadow-xl">
          <Eye className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <div className="text-xs font-black tracking-wide text-amber-200">
              {lang === "en" ? "3D CHAI TAPRI • SHOWCASE" : "3D ચા ની કીટલી • શોકેસ"}
            </div>
            <div className="text-[11px] text-stone-300">
              {vendorName} • {officeName}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {webglSupported && (
            <>
              <button
                type="button"
                onClick={() => setAutoRotate((v) => !v)}
                className={hudBtn}
                title={lang === "en" ? (autoRotate ? "Pause auto-rotate" : "Auto-rotate") : autoRotate ? "ઓટો-રોટેટ બંધ" : "ઓટો-રોટેટ ચાલુ"}
                aria-label="Toggle auto rotate"
                aria-pressed={autoRotate}
              >
                {autoRotate ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                className={hudBtn}
                title={lang === "en" ? (fullActive ? "Exit full screen" : "Full screen") : fullActive ? "ફુલ સ્ક્રીન બંધ" : "ફુલ સ્ક્રીન"}
                aria-label="Toggle full screen"
              >
                {fullActive ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </>
          )}
          {onOpenContacts && (
            <button
              type="button"
              onClick={onOpenContacts}
              className="pointer-events-auto flex items-center gap-1.5 px-3 py-2.5 rounded-2xl bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs sm:text-sm font-black shadow-xl transition active:scale-95"
              title={lang === "en" ? "Call Chai Numbers" : "ચા ના નંબર"}
            >
              <Phone className="w-4 h-4" />
              <span className="hidden sm:inline">{lang === "en" ? "Call Chai" : "કૉલ"}</span>
            </button>
          )}
          {onSwitchToEntry && (
            <button
              type="button"
              onClick={onSwitchToEntry}
              className="pointer-events-auto flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-stone-950 text-xs sm:text-sm font-black shadow-xl transition-transform hover:scale-[1.02] active:scale-95"
            >
              <Edit3 className="w-4 h-4" />
              <span>{lang === "en" ? "Open Entry / Diary" : "એન્ટ્રી / ચોપડો ખોલો"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Gesture hint */}
      {webglSupported && (
        <div
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-36 sm:bottom-32 max-w-[92%] px-3.5 py-2 rounded-2xl bg-stone-950/75 backdrop-blur-md border border-amber-500/25 text-[11px] sm:text-xs font-semibold text-amber-100/90 text-center shadow-lg transition-opacity duration-700 ${hintVisible ? "opacity-100" : "opacity-0"
            }`}
        >
          {lang === "en"
            ? "Drag to look around • Scroll / pinch to zoom • Right-drag or two fingers to move • Double-tap to focus"
            : "ફેરવવા ખેંચો • ઝૂમ માટે સ્ક્રોલ / પિંચ • ખસેડવા બે આંગળી • ફોકસ માટે ડબલ-ટૅપ"}
        </div>
      )}

      {/* Bottom HUD: Camera Presets */}
      {webglSupported && (
        <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex items-center justify-center">
          <div className="pointer-events-auto flex max-w-full items-center gap-1.5 p-1.5 rounded-2xl bg-stone-950/80 backdrop-blur-md border border-amber-500/30 shadow-xl overflow-x-auto [scrollbar-width:none]">
            <span className="px-2 text-[11px] font-bold text-amber-300 flex items-center gap-1 shrink-0">
              <Camera className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{lang === "en" ? "Camera:" : "કેમેરા:"}</span>
            </span>
            {PRESET_BUTTONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => selectPreset(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all ${activePreset === p.id ? "bg-amber-500 text-stone-950 shadow-md" : "text-amber-100/85 hover:bg-white/10"
                  }`}
              >
                {lang === "en" ? p.en : p.gu}
              </button>
            ))}
            <button
              type="button"
              onClick={() => selectPreset("stall")}
              className="p-1.5 rounded-xl text-amber-300 hover:bg-white/10 transition shrink-0"
              title="Reset Camera"
              aria-label="Reset camera"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}