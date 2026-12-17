import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { Camera, Coffee, Edit3, Eye, Maximize2, Minimize2, Pause, Phone, Play, RotateCcw } from "lucide-react";

/* Look & feel knobs: tweak these if the scene feels too bright / too glowy on your screen */
const LOOK = {
  exposure: 0.96,
  envIntensity: 0.58,
  hemi: 0.85,
  windowGlow: 0.08,
  bloomStrength: 0.1,
  bloomRadius: 0.35,
  bloomThreshold: 0.96,
  fogDensity: 0.0032
};

/* ------------------------------------------------------------------ */
/*  Small helpers                                                      */
/* ------------------------------------------------------------------ */

function isWebGLAvailable() {
  try {
    const canvas = document.createElement("canvas");
    const opts = { failIfMajorPerformanceCaveat: false };
    return Boolean(
      canvas.getContext("webgl2", opts) ||
        canvas.getContext("webgl", opts) ||
        canvas.getContext("experimental-webgl", opts)
    );
  } catch {
    return false;
  }
}

const std = (color, roughness = 0.7, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });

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
  `rgb(${Math.min(255, c[0] * k) | 0},${Math.min(255, c[1] * k) | 0},${Math.min(255, c[2] * k) | 0})`;

function canvasTex(w, h, draw, opts = {}) {
  const { repeat, srgb = true, aniso = 1 } = opts;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  tex.anisotropy = aniso;
  return tex;
}

/** Converts any color/height CanvasTexture into a linear-space OpenGL Normal Map for realistic PBR lighting */
function normalFromTexture(sourceTex, strength = 2.2) {
  const img = sourceTex.image;
  const w = img.width;
  const h = img.height;
  const srcCtx = img.getContext("2d");
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement("canvas");
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext("2d");
  const out = outCtx.createImageData(w, h);
  const dst = out.data;

  const lum = (x, y) => {
    const cx = ((x % w) + w) % w;
    const cy = ((y % h) + h) % h;
    const idx = (cy * w + cx) * 4;
    return (src[idx] * 0.299 + src[idx + 1] * 0.587 + src[idx + 2] * 0.114) / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (lum(x + 1, y) - lum(x - 1, y)) * strength;
      const dy = (lum(x, y + 1) - lum(x, y - 1)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const idx = (y * w + x) * 4;
      dst[idx] = ((nx * 0.5 + 0.5) * 255) | 0;
      dst[idx + 1] = ((ny * 0.5 + 0.5) * 255) | 0;
      dst[idx + 2] = ((nz * 0.5 + 0.5) * 255) | 0;
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(out, 0, 0);
  const nTex = new THREE.CanvasTexture(outCanvas);
  nTex.colorSpace = THREE.NoColorSpace;
  nTex.wrapS = sourceTex.wrapS;
  nTex.wrapT = sourceTex.wrapT;
  nTex.repeat.copy(sourceTex.repeat);
  nTex.anisotropy = sourceTex.anisotropy;
  return nTex;
}

/** place a cylinder between two points (for frames, spokes, etc.) */
function strut(a, b, r, mat, seg = 8) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return m;
}

function enableShadows(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      const transparent = o.material && !Array.isArray(o.material) && o.material.transparent;
      o.castShadow = cast && !transparent;
      o.receiveShadow = receive;
    }
  });
  return obj;
}

/* ------------------------------------------------------------------ */
/*  Procedural textures                                                */
/* ------------------------------------------------------------------ */

function woodTexture(rng, base = [122, 74, 40], aniso = 1) {
  return canvasTex(
    512,
    512,
    (ctx, w, h) => {
      const planks = 8;
      const ph = h / planks;
      for (let i = 0; i < planks; i++) {
        const y0 = i * ph;
        ctx.fillStyle = rgbk(base, 0.82 + rng() * 0.34);
        ctx.fillRect(0, y0, w, ph);
        for (let j = 0; j < 46; j++) {
          const y = y0 + rng() * ph;
          ctx.strokeStyle = `rgba(30,14,5,${0.05 + rng() * 0.14})`;
          ctx.lineWidth = 0.6 + rng() * 1.6;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.bezierCurveTo(w * 0.3, y + (rng() - 0.5) * 6, w * 0.7, y + (rng() - 0.5) * 6, w, y + (rng() - 0.5) * 3);
          ctx.stroke();
        }
        if (rng() < 0.5) {
          const kx = rng() * w;
          const ky = y0 + ph * 0.5;
          const g = ctx.createRadialGradient(kx, ky, 1, kx, ky, 14);
          g.addColorStop(0, "rgba(30,14,5,0.55)");
          g.addColorStop(1, "rgba(30,14,5,0)");
          ctx.fillStyle = g;
          ctx.fillRect(kx - 16, ky - 16, 32, 32);
        }
        ctx.fillStyle = "rgba(15,6,2,0.85)";
        ctx.fillRect(0, y0, w, 2.5);
        ctx.fillStyle = "rgba(255,220,170,0.12)";
        ctx.fillRect(0, y0 + 2.5, w, 1.5);
      }
    },
    { repeat: [1, 1], aniso }
  );
}

function corrugatedTexture(rng, aniso = 1) {
  return canvasTex(
    256,
    256,
    (ctx, w, h) => {
      for (let x = 0; x < w; x++) {
        const s = 0.5 + 0.5 * Math.sin((x / w) * Math.PI * 2 * 10);
        const v = 95 + s * 70;
        ctx.fillStyle = `rgb(${(v * 0.95) | 0},${v | 0},${(v * 1.04) | 0})`;
        ctx.fillRect(x, 0, 1, h);
      }
      for (let i = 0; i < 22; i++) {
        const x = rng() * w;
        const y = rng() * h;
        const r = 10 + rng() * 35;
        const g = ctx.createRadialGradient(x, y, 1, x, y, r);
        g.addColorStop(0, `rgba(139,69,19,${0.25 + rng() * 0.25})`);
        g.addColorStop(1, "rgba(139,69,19,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = `rgba(40,30,25,${0.05 + rng() * 0.1})`;
        ctx.fillRect(rng() * w, 0, 1 + rng() * 2, h);
      }
    },
    { repeat: [2, 1], aniso }
  );
}

function awningTexture(rng, aniso = 1) {
  return canvasTex(
    512,
    256,
    (ctx, w, h) => {
      const n = 14;
      const sw = w / n;
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 2 ? "#fff3d6" : "#d9480f";
        ctx.fillRect(i * sw, 0, sw + 1, h);
      }
      for (let i = 0; i < 4000; i++) {
        ctx.fillStyle = `rgba(0,0,0,${rng() * 0.06})`;
        ctx.fillRect(rng() * w, rng() * h, 1, 1 + rng() * 2);
      }
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,0.2)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },
    { aniso }
  );
}

function valanceTexture(aniso = 1) {
  return canvasTex(
    512,
    40,
    (ctx, w) => {
      const n = 14;
      const sw = w / n;
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 2 ? "#fff3d6" : "#d9480f";
        ctx.fillRect(i * sw, 0, sw + 0.5, 22);
        ctx.beginPath();
        ctx.arc(i * sw + sw / 2, 22, sw / 2, 0, Math.PI);
        ctx.fill();
      }
    },
    { aniso }
  );
}

function paverTexture(rng, aniso = 1) {
  return canvasTex(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = "#4b453f";
      ctx.fillRect(0, 0, w, h);
      const cols = 4;
      const rows = 8;
      const pw = w / cols;
      const ph = h / rows;
      for (let r = 0; r < rows; r++) {
        const off = (r % 2) * (pw / 2);
        for (let c = -1; c <= cols; c++) {
          const x = c * pw + off;
          const y = r * ph;
          const base = 150 + rng() * 45;
          const warm = rng() * 14;
          ctx.fillStyle = `rgb(${(base + warm) | 0},${(base - 4 + warm * 0.5) | 0},${(base - 14) | 0})`;
          ctx.fillRect(x + 2, y + 2, pw - 4, ph - 4);
          for (let s = 0; s < 30; s++) {
            ctx.fillStyle = `rgba(0,0,0,${rng() * 0.08})`;
            ctx.fillRect(x + 2 + rng() * (pw - 4), y + 2 + rng() * (ph - 4), 2, 2);
          }
        }
      }
    },
    { repeat: [7, 7], aniso }
  );
}

function asphaltTexture(rng, aniso = 1) {
  return canvasTex(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = "#2b2b30";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 5000; i++) {
        const v = 30 + rng() * 55;
        ctx.fillStyle = `rgba(${v | 0},${v | 0},${(v + 4) | 0},${0.35 + rng() * 0.4})`;
        ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 1.5, 1 + rng() * 1.5);
      }
      ctx.strokeStyle = "rgba(10,10,12,0.5)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        let x = rng() * w;
        let y = rng() * h;
        ctx.moveTo(x, y);
        for (let s = 0; s < 6; s++) {
          x += (rng() - 0.5) * 40;
          y += (rng() - 0.5) * 40;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
    { repeat: [14, 14], aniso }
  );
}

/** Box UV helper: tiles the facade texture so one window cell keeps a constant real-world size */
function scaleBoxUV(geo, w, d, floors, bays, cells = 4) {
  const uv = geo.attributes.uv;
  for (let f = 0; f < 6; f++) {
    let su;
    let sv;
    if (f < 2) {
      su = Math.max(1, Math.round(d / BAY)) / cells;
      sv = floors / cells;
    } else if (f < 4) {
      su = w / 6;
      sv = d / 6;
    } else {
      su = bays / cells;
      sv = floors / cells;
    }
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
}

/** Building facade: colour map + emissive map (lit windows at dusk) + bump map (recessed glass) */
function windowTextures(wallHex, rng, aniso = 1) {
  const wr = (wallHex >> 16) & 255;
  const wg = (wallHex >> 8) & 255;
  const wb = wallHex & 255;
  const CELL = 64;
  const N = 4;
  const S = 1; // fast load & low VRAM across all devices
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const roll = rng();
    cells.push({
      lit: rng() < 0.5,
      balcony: rng() < 0.3,
      ac: rng() < 0.25,
      curtain: rng() < 0.55,
      stain: rng() < 0.5,
      tint: roll < 0.7 ? "#ffc66b" : roll < 0.85 ? "#bcd6ff" : "#ff9b4a"
    });
  }
  const scaled = (fn) => (ctx, w, h) => {
    ctx.save();
    ctx.scale(S, S);
    fn(ctx, w / S, h / S);
    ctx.restore();
  };

  const map = canvasTex(
    256 * S,
    256 * S,
    scaled((ctx, w, h) => {
      ctx.fillStyle = `rgb(${wr},${wg},${wb})`;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) {
        ctx.fillStyle = `rgba(0,0,0,${rng() * 0.06})`;
        ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 3);
      }
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = `rgba(255,255,255,${rng() * 0.04})`;
        ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1);
      }
      // floor slab lines
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      for (let r = 0; r < N; r++) ctx.fillRect(0, r * CELL, w, 3);
      cells.forEach((c, idx) => {
        const cx = idx % N;
        const cy = (idx / N) | 0;
        const x = cx * CELL;
        const y = cy * CELL;
        const wx = x + 13;
        const wy = y + 12;
        if (c.stain) {
          const sg = ctx.createLinearGradient(0, wy + 44, 0, wy + 64);
          sg.addColorStop(0, "rgba(40,30,20,0.2)");
          sg.addColorStop(1, "rgba(40,30,20,0)");
          ctx.fillStyle = sg;
          ctx.fillRect(wx + 2, wy + 44, 10, 20);
          ctx.fillRect(wx + 28, wy + 44, 6, 20);
        }
        ctx.fillStyle = "#f1ece2";
        ctx.fillRect(wx - 3, wy - 3, 44, 44);
        const g = ctx.createLinearGradient(0, wy, 0, wy + 38);
        if (c.lit) {
          g.addColorStop(0, "#ffd987");
          g.addColorStop(1, "#e89b3a");
        } else {
          g.addColorStop(0, "#6b7fa6");
          g.addColorStop(1, "#1f2b47");
        }
        ctx.fillStyle = g;
        ctx.fillRect(wx, wy, 38, 38);
        if (c.lit && c.curtain) {
          ctx.fillStyle = "rgba(150,70,40,0.45)";
          ctx.fillRect(wx, wy, 9, 38);
          ctx.fillRect(wx + 29, wy, 9, 38);
        }
        if (!c.lit) {
          // sky reflection streak on dark glass
          ctx.fillStyle = "rgba(255,190,150,0.16)";
          ctx.beginPath();
          ctx.moveTo(wx, wy + 22);
          ctx.lineTo(wx + 38, wy + 4);
          ctx.lineTo(wx + 38, wy + 12);
          ctx.lineTo(wx, wy + 32);
          ctx.fill();
        }
        ctx.fillStyle = "rgba(30,25,20,0.8)";
        ctx.fillRect(wx + 18, wy, 2, 38);
        ctx.fillRect(wx, wy + 18, 38, 2);
        ctx.fillStyle = "#cfc7b8";
        ctx.fillRect(wx - 5, wy + 41, 48, 4);
        ctx.fillStyle = "rgba(0,0,0,0.12)";
        ctx.fillRect(wx - 5, wy + 45, 48, 5);
        if (c.balcony) {
          ctx.fillStyle = "#9d9588";
          ctx.fillRect(x + 6, y + 54, 52, 5);
          ctx.fillStyle = "#4b4640";
          for (let k = 0; k < 9; k++) ctx.fillRect(x + 8 + k * 6, y + 46, 1.5, 8);
        }
        if (c.ac) {
          ctx.fillStyle = "#dcdad4";
          ctx.fillRect(x + 46, y + 4, 14, 9);
          ctx.fillStyle = "#6b6b6b";
          ctx.fillRect(x + 48, y + 7, 10, 2);
        }
      });
    }),
    { repeat: [1, 1], aniso }
  );

  const emissive = canvasTex(
    256 * S,
    256 * S,
    scaled((ctx, w, h) => {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      cells.forEach((c, idx) => {
        if (!c.lit) return;
        const x = (idx % N) * CELL + 13;
        const y = ((idx / N) | 0) * CELL + 12;
        const g = ctx.createLinearGradient(0, y, 0, y + 38);
        g.addColorStop(0, c.tint);
        g.addColorStop(1, "#7a3d0c");
        ctx.fillStyle = g;
        ctx.fillRect(x, y, 38, 38);
        if (c.curtain) {
          ctx.fillStyle = "rgba(0,0,0,0.55)";
          ctx.fillRect(x, y, 9, 38);
          ctx.fillRect(x + 29, y, 9, 38);
        }
        ctx.fillStyle = "#000";
        ctx.fillRect(x + 18, y, 2, 38);
        ctx.fillRect(x, y + 18, 38, 2);
      });
    }),
    { repeat: [1, 1], aniso }
  );

  const bump = canvasTex(
    256 * S,
    256 * S,
    scaled((ctx, w, h) => {
      ctx.fillStyle = "rgb(128,128,128)";
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1400; i++) {
        const v = 110 + rng() * 40;
        ctx.fillStyle = `rgba(${v | 0},${v | 0},${v | 0},0.5)`;
        ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 2);
      }
      ctx.fillStyle = "rgb(150,150,150)";
      for (let r = 0; r < N; r++) ctx.fillRect(0, r * CELL, w, 3);
      cells.forEach((c, idx) => {
        const x = (idx % N) * CELL;
        const y = ((idx / N) | 0) * CELL;
        const wx = x + 13;
        const wy = y + 12;
        ctx.fillStyle = "rgb(176,176,176)"; // frame proud of wall
        ctx.fillRect(wx - 3, wy - 3, 44, 44);
        ctx.fillStyle = "rgb(40,40,40)"; // recessed glass
        ctx.fillRect(wx, wy, 38, 38);
        ctx.fillStyle = "rgb(160,160,160)"; // mullions
        ctx.fillRect(wx + 18, wy, 2, 38);
        ctx.fillRect(wx, wy + 18, 38, 2);
        ctx.fillStyle = "rgb(210,210,210)"; // sill
        ctx.fillRect(wx - 5, wy + 41, 48, 4);
        if (c.balcony) {
          ctx.fillStyle = "rgb(205,205,205)";
          ctx.fillRect(x + 6, y + 54, 52, 5);
          ctx.fillStyle = "rgb(170,170,170)";
          for (let k = 0; k < 9; k++) ctx.fillRect(x + 8 + k * 6, y + 46, 1.5, 8);
        }
        if (c.ac) {
          ctx.fillStyle = "rgb(200,200,200)";
          ctx.fillRect(x + 46, y + 4, 14, 9);
        }
      });
    }),
    { repeat: [1, 1], srgb: false, aniso }
  );

  return { map, emissive, bump };
}

/** Curtain-wall glass tower: reflective panes, lit floors, spandrel bands */
function glassTowerTextures(tintHex, rng, aniso = 1) {
  const tint = [(tintHex >> 16) & 255, (tintHex >> 8) & 255, tintHex & 255];
  const N = 8;
  const S = 1;
  const lit = [];
  for (let i = 0; i < N * N; i++) lit.push(rng() < 0.4);
  const scaled = (fn) => (ctx, w, h) => {
    ctx.save();
    ctx.scale(S, S);
    fn(ctx, w / S, h / S);
    ctx.restore();
  };
  const map = canvasTex(
    256 * S,
    256 * S,
    scaled((ctx, w, h) => {
      const cell = w / N;
      const base = ctx.createLinearGradient(0, 0, 0, h);
      base.addColorStop(0, rgbk(tint, 0.5));
      base.addColorStop(1, rgbk(tint, 0.9));
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      lit.forEach((on, idx) => {
        const x = (idx % N) * cell;
        const y = ((idx / N) | 0) * cell;
        if (on) {
          const g = ctx.createLinearGradient(0, y, 0, y + cell);
          g.addColorStop(0, "#ffe2ae");
          g.addColorStop(1, "#f0a850");
          ctx.fillStyle = g;
        } else {
          ctx.fillStyle = rgbk(tint, 0.28 + rng() * 0.3);
        }
        ctx.fillRect(x + 1.5, y + 3, cell - 3, cell - 7);
      });
      ctx.fillStyle = "rgba(8,12,22,0.75)";
      for (let r = 0; r < N; r++) ctx.fillRect(0, r * cell + cell - 4, w, 4);
      ctx.fillStyle = "rgba(10,14,24,0.55)";
      for (let c = 0; c <= N; c++) ctx.fillRect(c * cell - 0.75, 0, 1.5, h);
      // sky reflection sweep
      const sw = ctx.createLinearGradient(0, 0, w, h);
      sw.addColorStop(0, "rgba(255,170,120,0.0)");
      sw.addColorStop(0.45, "rgba(255,190,140,0.16)");
      sw.addColorStop(0.55, "rgba(255,190,140,0.04)");
      sw.addColorStop(1, "rgba(255,170,120,0)");
      ctx.fillStyle = sw;
      ctx.fillRect(0, 0, w, h);
    }),
    { repeat: [1, 1], aniso }
  );
  const emissive = canvasTex(
    256 * S,
    256 * S,
    scaled((ctx, w, h) => {
      const cell = w / N;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      lit.forEach((on, idx) => {
        if (!on) return;
        const x = (idx % N) * cell;
        const y = ((idx / N) | 0) * cell;
        ctx.fillStyle = rng() < 0.2 ? "#cfe3ff" : "#ffc07a";
        ctx.fillRect(x + 1.5, y + 3, cell - 3, cell - 7);
      });
    }),
    { repeat: [1, 1], aniso }
  );
  return { map, emissive };
}

function shopSignTexture(text, bg, fg, aniso = 1) {
  return canvasTex(
    512,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = fg;
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      ctx.fillStyle = fg;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 58px Outfit, Arial, sans-serif";
      ctx.shadowColor = fg;
      ctx.shadowBlur = 14;
      ctx.fillText(text, w / 2, h / 2 + 2);
    },
    { aniso }
  );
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
  return canvasTex(8, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0.0, "#1d4ed8");
    g.addColorStop(0.25, "#3b82f6");
    g.addColorStop(0.45, "#93c5fd");
    g.addColorStop(0.52, "#e0f2fe");
    g.addColorStop(1.0, "#bae6fd");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function cloudTexture(rng) {
  return canvasTex(512, 256, (ctx, w, h) => {
    for (let i = 0; i < 46; i++) {
      const x = w * 0.15 + rng() * w * 0.7;
      const y = h * 0.5 + (rng() - 0.5) * h * 0.28;
      const r = 28 + rng() * 52;
      const g = ctx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, `rgba(255,236,218,${0.1 + rng() * 0.1})`);
      g.addColorStop(1, "rgba(255,236,218,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
}

/** Hazy far-away skyline silhouette (wraps a big cylinder around the whole scene) */
function skylineTexture(rng, far = false, aniso = 1) {
  return canvasTex(
    2048,
    256,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const top = far ? [104, 80, 118] : [66, 50, 92];
      const bot = far ? [226, 156, 130] : [160, 104, 108];
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, `rgb(${top})`);
      grad.addColorStop(1, `rgb(${bot})`);
      let x = 0;
      while (x < w) {
        const bw = 14 + rng() * 44;
        const bh = 34 + Math.pow(rng(), 1.9) * 190;
        ctx.fillStyle = grad;
        ctx.fillRect(x, h - bh, bw, bh);
        if (bh > 150 && rng() < 0.6) ctx.fillRect(x + bw / 2 - 1, h - bh - 20, 2, 20);
        if (rng() < 0.25) ctx.fillRect(x + 3, h - bh - 6, bw - 6, 6);
        for (let wy = h - bh + 8; wy < h - 6; wy += 9) {
          for (let wx = x + 4; wx < x + bw - 5; wx += 8) {
            if (rng() < (far ? 0.1 : 0.17)) {
              ctx.fillStyle = `rgba(255,${(185 + rng() * 45) | 0},125,${0.3 + rng() * 0.5})`;
              ctx.fillRect(wx, wy, 3, 4);
            }
          }
        }
        x += bw + rng() * 8 - 5;
      }
      ctx.globalCompositeOperation = "source-atop";
      const hz = ctx.createLinearGradient(0, h * 0.5, 0, h);
      hz.addColorStop(0, "rgba(240,160,125,0)");
      hz.addColorStop(1, `rgba(240,160,125,${far ? 0.7 : 0.5})`);
      ctx.fillStyle = hz;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
    },
    { repeat: [2, 1], aniso }
  );
}

/** Tiny scene that is only baked into a PMREM so metals / glass reflect the real dusk sky */
export function buildEnvScene() {
  const s = new THREE.Scene();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(60, 32, 24),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, toneMapped: false })
  );
  s.add(dome);
  const sunDir = new THREE.Vector3(-0.55, 0.11, -0.83).normalize();
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(5.5, 16, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 6, 3.2), toneMapped: false })
  );
  sun.position.copy(sunDir).multiplyScalar(52);
  s.add(sun);
  const sky = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 50),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.32, 0.4, 0.68), side: THREE.DoubleSide, toneMapped: false })
  );
  sky.position.set(0, 48, 0);
  sky.rotation.x = Math.PI / 2;
  s.add(sky);
  const bounce = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 20),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.8, 0.4), side: THREE.DoubleSide, toneMapped: false })
  );
  bounce.position.set(14, 8, 44);
  bounce.lookAt(0, 3, 0);
  s.add(bounce);
  return s;
}

function createSteamTexture() {
  return glowTexture([
    [0, "rgba(255,250,240,0.65)"],
    [0.5, "rgba(255,242,220,0.22)"],
    [1, "rgba(255,242,220,0)"]
  ]);
}

/* ------------------------------------------------------------------ */
/*  Dynamic canvases (data-driven — logic unchanged)                   */
/* ------------------------------------------------------------------ */

let _signPosterImg = null;
let _signPosterLoaded = false;
const _signPosterCallbacks = new Set();

function getSignPosterImage(onReady) {
  if (!_signPosterImg) {
    _signPosterImg = new Image();
    _signPosterImg.onload = () => {
      _signPosterLoaded = true;
      _signPosterCallbacks.forEach((cb) => cb());
      _signPosterCallbacks.clear();
    };
    _signPosterImg.src = `${import.meta.env.BASE_URL}stall-poster.jpg`;
  }
  if (_signPosterLoaded) return _signPosterImg;
  if (onReady) _signPosterCallbacks.add(onReady);
  return null;
}

function drawSignboardCanvas(canvas, vendorName, officeName, onImageReady) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "#78350f");
  grad.addColorStop(0.5, "#92400e");
  grad.addColorStop(1, "#451a03");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // subtle paint grain
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = `rgba(255,220,160,${Math.random() * 0.04})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 6, 1);
  }

  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, w - 28, h - 28);
  ctx.strokeStyle = "rgba(251,191,36,0.45)";
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, w - 56, h - 56);

  // Fit portrait photo neatly inside left side of signboard
  const img = getSignPosterImage(() => {
    drawSignboardCanvas(canvas, vendorName, officeName);
    onImageReady?.();
  });
  const px = 42;
  const py = 36;
  const pw = 96;
  const ph = 120;
  if (img) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(px, py, pw, ph);
    ctx.clip();
    // Cover-crop portrait inside frame
    const scale = Math.max(pw / img.width, ph / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
    ctx.restore();
  }
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 4;
  ctx.strokeRect(px, py, pw, ph);

  const textCenterX = (px + pw + w - 28) / 2;
  ctx.fillStyle = "#fef3c7";
  ctx.textAlign = "center";
  ctx.font = "bold 50px Outfit, sans-serif";
  const title = (vendorName || "Chai Stall").slice(0, 24);
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  ctx.fillText(`☕ ${title}`, textCenterX, 92);

  ctx.fillStyle = "#fcd34d";
  ctx.font = "600 26px Outfit, sans-serif";
  const sub = (officeName || "City Tea Counter").slice(0, 32);
  ctx.fillText(sub, textCenterX, 140);
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function drawPatiyuCanvas(canvas, data) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = "#1c2421";
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 18, 6);
  }

  ctx.strokeStyle = "#d97706";
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  ctx.textAlign = "center";
  ctx.fillStyle = "#fde68a";
  ctx.font = "bold 36px Outfit, sans-serif";
  ctx.fillText(data.lang === "en" ? "CHAI TALLY BOARD" : "ચા હિસાબ પાટિયું", w / 2, 62);

  ctx.fillStyle = "#a7f3d0";
  ctx.font = "600 24px Outfit, sans-serif";
  ctx.fillText(data.monthLabel, w / 2, 98);

  ctx.strokeStyle = "rgba(253, 230, 138, 0.35)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(36, 118);
  ctx.lineTo(w - 36, 118);
  ctx.stroke();

  ctx.textAlign = "left";
  const leftX = 42;
  const rightX = w - 42;

  const drawRow = (y, label, value, color = "#f8fafc") => {
    ctx.textAlign = "left";
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "600 26px Outfit, sans-serif";
    ctx.fillText(label, leftX, y);

    ctx.textAlign = "right";
    ctx.fillStyle = color;
    ctx.font = "bold 30px Outfit, sans-serif";
    ctx.fillText(value, rightX, y);
  };

  drawRow(168, data.lang === "en" ? "Today (Savar + Bopar)" : "આજની ચા", `${data.todayTotal} Cups`, "#fdba74");
  drawRow(220, data.lang === "en" ? "Morning Total" : "સવાર કુલ", `${data.morningTotal}`, "#fed7aa");
  drawRow(272, data.lang === "en" ? "Afternoon Total" : "બપોર કુલ", `${data.afternoonTotal}`, "#bae6fd");
  drawRow(324, data.lang === "en" ? "Month Total Cups" : "મહિનાના કુલ કપ", `${data.grandTotalCups}`, "#fde047");

  ctx.fillStyle = "rgba(16, 185, 129, 0.2)";
  ctx.fillRect(32, 354, w - 64, 96);
  ctx.strokeStyle = "#34d399";
  ctx.lineWidth = 3;
  ctx.strokeRect(32, 354, w - 64, 96);

  ctx.textAlign = "center";
  ctx.fillStyle = "#a7f3d0";
  ctx.font = "600 22px Outfit, sans-serif";
  ctx.fillText(
    `${data.lang === "en" ? "TOTAL BILL" : "કુલ બિલ"} (₹${data.ratePerCup}/cup)`,
    w / 2,
    388
  );

  ctx.fillStyle = "#6ee7b7";
  ctx.font = "bold 42px Outfit, sans-serif";
  ctx.fillText(`₹${data.grandTotalAmount.toLocaleString("en-IN")}`, w / 2, 434);
}

function drawMenuCanvas(canvas, { lang, ratePerCup }) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#f6e7c1";
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 400; i++) {
    ctx.fillStyle = `rgba(120,80,30,${Math.random() * 0.06})`;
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
/*  Characters                                                         */
/* ------------------------------------------------------------------ */

function makeChaiGlass(glassMat, teaMat) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.028, 0.085, 16, 1, true), glassMat);
  const tea = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.027, 0.06, 16), teaMat);
  tea.position.y = -0.01;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.029, 0.006, 16), glassMat);
  base.position.y = -0.0425;
  g.add(body, tea, base);
  return g;
}

/**
 * Stylised-but-proportioned human: pivoting hips/shoulders/elbows, face details,
 * optional vendor props (apron, topi, gamchha, moustache) and a chai glass in hand.
 */
function createPerson(opt, shared) {
  const {
    shirt = 0x3b82f6,
    pants = 0x1f2937,
    skin = 0xc68642,
    hair = 0x1c1917,
    apron = false,
    topi = false,
    gamchha = false,
    mustache = false,
    behavior = "idle",
    glass = false,
    sit = false,
    phase = 0
  } = opt;

  const g = new THREE.Group();
  const skinM = std(skin, 0.55);
  const shirtM = std(shirt, 0.85);
  const pantsM = std(pants, 0.9);
  const hairM = std(hair, 0.9);
  const shoeM = std(0x1a1512, 0.6);

  const mkLeg = (x) => {
    const p = new THREE.Group();
    p.position.set(x, 0.92, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.28, 4, 10), pantsM);
    thigh.position.y = -0.19;
    const knee = new THREE.Group();
    knee.position.y = -0.4;
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.078, 0.3, 4, 10), pantsM);
    shin.position.y = -0.2;
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.09, 0.29), shoeM);
    shoe.position.set(0, -0.46, 0.06);
    knee.add(shin, shoe);
    p.add(thigh, knee);
    p.userData.knee = knee;
    if (sit) {
      p.rotation.x = -Math.PI / 2;
      knee.rotation.x = Math.PI / 2;
    }
    g.add(p);
    return p;
  };
  const legL = mkLeg(-0.11);
  const legR = mkLeg(0.11);

  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.22, 16), pantsM);
  pelvis.position.y = 0.94;
  pelvis.scale.z = 0.75;
  g.add(pelvis);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.4, 6, 16), shirtM);
  torso.position.y = 1.2;
  torso.scale.set(1.12, 1, 0.78);
  g.add(torso);

  [-1, 1].forEach((s) => {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), shirtM);
    cap.position.set(s * 0.255, 1.5, 0);
    g.add(cap);
  });

  if (apron) {
    const apronM = std(0x9a3412, 0.8);
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.64, 0.035), apronM);
    a.position.set(0, 1.04, 0.15);
    g.add(a);
    const bib = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.03), apronM);
    bib.position.set(0, 1.46, 0.145);
    g.add(bib);
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.02), std(0x7c2d12, 0.85));
    pocket.position.set(0, 0.9, 0.175);
    g.add(pocket);
  }

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.13, 12), skinM);
  neck.position.y = 1.65;
  g.add(neck);

  const mkArm = (side) => {
    const sh = new THREE.Group();
    sh.position.set(side * 0.275, 1.5, 0);
    const up = new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.22, 4, 8), shirtM);
    up.position.y = -0.18;
    const el = new THREE.Group();
    el.position.y = -0.34;
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.047, 0.2, 4, 8), skinM);
    fore.position.y = -0.15;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), skinM);
    hand.position.y = -0.32;
    el.add(fore, hand);
    sh.add(up, el);
    sh.rotation.z = side * 0.08;
    g.add(sh);
    return { sh, el };
  };
  const armL = mkArm(-1);
  const armR = mkArm(1);

  let heldGlass = null;
  let glassArm = null;
  if (glass) {
    glassArm = glass === "L" ? armL : armR;
    heldGlass = makeChaiGlass(shared.glassMat, shared.teaMat);
    heldGlass.position.set(0, -0.36, 0.02);
    glassArm.el.add(heldGlass);
  }

  // Head
  const head = new THREE.Group();
  head.position.y = 1.8;
  g.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 18), skinM);
  skull.scale.set(0.92, 1.1, 1);
  head.add(skull);
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.178, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), hairM);
  hairCap.scale.set(0.93, 1.1, 1.02);
  hairCap.position.set(0, 0.012, -0.012);
  head.add(hairCap);
  [-1, 1].forEach((s) => {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), skinM);
    ear.position.set(s * 0.158, -0.005, 0);
    ear.scale.set(0.6, 1, 0.8);
    head.add(ear);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 8), std(0x0b0b0b, 0.3));
    eye.position.set(s * 0.058, 0.025, 0.152);
    head.add(eye);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.01, 0.012), hairM);
    brow.position.set(s * 0.058, 0.062, 0.15);
    head.add(brow);
  });
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), skinM);
  nose.position.set(0, -0.015, 0.168);
  nose.scale.set(0.9, 1.1, 1);
  head.add(nose);
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.008, 0.01), std(0x5a2a22, 0.6));
  mouth.position.set(0, -0.07, 0.15);
  head.add(mouth);
  if (mustache) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.022, 0.03), hairM);
    m.position.set(0, -0.045, 0.158);
    head.add(m);
  }
  if (topi) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.162, 0.1, 28), std(0xf5f5f0, 0.85));
    t.position.set(0, 0.145, 0);
    t.rotation.x = -0.12;
    head.add(t);
  }

  if (gamchha) {
    const checks = canvasTex(64, 64, (ctx, w, h) => {
      ctx.fillStyle = "#f97316";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#fff7ed";
      ctx.lineWidth = 4;
      for (let i = 0; i <= w; i += 16) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, h);
        ctx.moveTo(0, i);
        ctx.lineTo(w, i);
        ctx.stroke();
      }
    });
    const scarfM = new THREE.MeshStandardMaterial({ map: checks, roughness: 0.9 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.04, 8, 24), scarfM);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 1.585, 0.005);
    g.add(ring);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.4, 0.02), scarfM);
    tail.position.set(0.07, 1.4, 0.17);
    tail.rotation.z = 0.05;
    g.add(tail);
  }

  /* relaxed default pose */
  armL.sh.rotation.x = 0.02;
  armR.sh.rotation.x = 0.02;

  const kettleArm = armR; // arm that is closer to the kettle for the vendor
  const otherArm = armL;

  const update = (t) => {
    const s = Math.sin(t * 2.2 + phase);
    if (behavior === "vendor") {
      kettleArm.sh.rotation.x = -1.0 + s * 0.07;
      kettleArm.el.rotation.x = -0.75 + s * 0.09;
      otherArm.sh.rotation.x = -0.8;
      otherArm.el.rotation.x = -1.0 + Math.sin(t * 1.3) * 0.08;
      head.rotation.y = Math.sin(t * 0.7 + phase) * 0.25;
      head.rotation.x = 0.08;
      torso.rotation.y = Math.sin(t * 0.9) * 0.05;
    } else if (behavior === "sip") {
      const sipping = Math.max(0, Math.sin(t * 0.5 + phase));
      if (glassArm) {
        glassArm.sh.rotation.x = -0.85 - sipping * 0.25;
        glassArm.el.rotation.x = -1.55 - sipping * 0.45;
      }
      head.rotation.y = Math.sin(t * 0.8 + phase) * 0.2;
      head.rotation.x = -sipping * 0.12;
    } else if (behavior === "walk") {
      const w = Math.sin(t * 4 + phase);
      legL.rotation.x = w * 0.55;
      legR.rotation.x = -w * 0.55;
      armL.sh.rotation.x = -w * 0.5;
      armR.sh.rotation.x = w * 0.5;
      g.children.forEach(() => { });
      head.rotation.y = Math.sin(t * 0.6 + phase) * 0.1;
    } else {
      head.rotation.y = Math.sin(t * 0.6 + phase) * 0.15;
      torso.scale.y = 1 + Math.sin(t * 1.6 + phase) * 0.008;
    }
    if (heldGlass && glassArm) {
      heldGlass.rotation.x = -(glassArm.sh.rotation.x + glassArm.el.rotation.x);
    }
  };
  update(0);

  const setMode = (mode, hasCup = true, t = 0) => {
    if (heldGlass) heldGlass.visible = hasCup;
    if (mode === "walk") {
      const w = Math.sin(t * 4.5 + phase);
      legL.rotation.x = w * 0.52;
      legR.rotation.x = -w * 0.52;
      legL.userData.knee.rotation.x = 0.08;
      legR.userData.knee.rotation.x = 0.08;
      armL.sh.rotation.x = -w * 0.42;
      if (hasCup && glassArm === armR) {
        armR.sh.rotation.x = -0.65;
        armR.el.rotation.x = -0.9;
      } else {
        armR.sh.rotation.x = w * 0.42;
        armR.el.rotation.x = 0;
      }
      head.rotation.y = Math.sin(t * 0.7 + phase) * 0.1;
      head.rotation.x = 0;
    } else if (mode === "wait") {
      legL.rotation.x = 0;
      legR.rotation.x = 0;
      legL.userData.knee.rotation.x = 0;
      legR.userData.knee.rotation.x = 0;
      armL.sh.rotation.x = 0.05;
      armR.sh.rotation.x = hasCup ? -0.75 : -0.35 + Math.sin(t * 2 + phase) * 0.08;
      armR.el.rotation.x = hasCup ? -1.1 : -0.5;
      head.rotation.y = Math.sin(t * 0.8 + phase) * 0.18;
      head.rotation.x = 0;
    } else if (mode === "sit") {
      legL.rotation.x = -Math.PI / 2;
      legR.rotation.x = -Math.PI / 2;
      legL.userData.knee.rotation.x = Math.PI / 2;
      legR.userData.knee.rotation.x = Math.PI / 2;
      armL.sh.rotation.x = -0.25;
      const sipping = Math.max(0, Math.sin(t * 0.9 + phase));
      if (glassArm) {
        glassArm.sh.rotation.x = -0.85 - sipping * 0.25;
        glassArm.el.rotation.x = -1.55 - sipping * 0.45;
      }
      head.rotation.y = Math.sin(t * 0.7 + phase) * 0.18;
      head.rotation.x = -sipping * 0.12;
    }
    if (heldGlass && glassArm) {
      heldGlass.rotation.x = -(glassArm.sh.rotation.x + glassArm.el.rotation.x);
    }
  };

  return { group: g, head, update, setMode };
}

/* ------------------------------------------------------------------ */
/*  Vehicles                                                           */
/* ------------------------------------------------------------------ */

function makeVehicles(wheelGeo, glowTex) {
  const tyre = std(0x111111, 0.9);
  const hub = std(0x9aa0a6, 0.4, { metalness: 0.8 });
  const lampOn = new THREE.MeshStandardMaterial({ color: 0xfff2c4, emissive: 0xffe6a0, emissiveIntensity: 4 });
  const lampRed = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff1a10, emissiveIntensity: 1.8 });

  const glowWhite = new THREE.SpriteMaterial({ map: glowTex, color: 0xfff1c8, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85 });
  const glowRed = new THREE.SpriteMaterial({ map: glowTex, color: 0xff3a2a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.75 });
  const addGlow = (grp, x, y, z, m, s) => {
    const sp = new THREE.Sprite(m);
    sp.position.set(x, y, z);
    sp.scale.set(s, s, 1);
    grp.add(sp);
  };

  const addWheel = (grp, x, y, z, r = 1) => {
    const w = new THREE.Mesh(wheelGeo, tyre);
    w.position.set(x, y, z);
    w.scale.setScalar(r);
    const h = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * r, 0.1 * r, 0.2 * r, 10), hub);
    h.rotation.x = Math.PI / 2;
    h.position.set(x, y, z);
    grp.add(w, h);
  };

  const makeAuto = (bodyColor) => {
    const g = new THREE.Group();
    const body = std(bodyColor, 0.45, { metalness: 0.25 });
    const black = std(0x151515, 0.6);
    const glassM = std(0x9ec5e8, 0.1, { transparent: true, opacity: 0.4, metalness: 0.1 });
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 1.25), body);
    lower.position.set(-0.25, 0.62, 0);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.62, 0.7), body);
    nose.position.set(0.85, 0.7, 0);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.07, 1.4), black);
    roof.position.set(-0.1, 1.6, 0);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 1.0), black);
    seat.position.set(-0.7, 0.95, 0);
    g.add(lower, nose, roof, seat);
    [
      [0.6, 0.65],
      [0.6, -0.65],
      [-0.95, 0.65],
      [-0.95, -0.65]
    ].forEach(([x, z]) => {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 6), black);
      p.position.set(x, 1.1, z);
      g.add(p);
    });
    const ws = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.85, 1.3), glassM);
    ws.position.set(0.65, 1.18, 0);
    ws.rotation.z = -0.28;
    g.add(ws);
    addWheel(g, -0.65, 0.27, 0.66);
    addWheel(g, -0.65, 0.27, -0.66);
    addWheel(g, 1.15, 0.27, 0);
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), lampOn);
    hl.position.set(1.23, 0.78, 0);
    g.add(hl);
    addGlow(g, 1.32, 0.78, 0, glowWhite, 1.5);
    addGlow(g, -1.15, 0.7, -0.4, glowRed, 0.6);
    addGlow(g, -1.15, 0.7, 0.4, glowRed, 0.6);
    [-0.4, 0.4].forEach((z) => {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.16), lampRed);
      tl.position.set(-1.12, 0.7, z);
      g.add(tl);
    });
    return enableShadows(g, false, false);
  };

  const makeCar = (color) => {
    const g = new THREE.Group();
    const paint = std(color, 0.3, { metalness: 0.5 });
    const glassM = std(0x1d232d, 0.1, { metalness: 0.6 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.55, 1.15), paint);
    body.position.y = 0.58;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.5, 1.05), glassM);
    cabin.position.set(-0.1, 1.1, 0);
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.05, 1.08), paint);
    top.position.set(-0.1, 1.37, 0);
    g.add(body, cabin, top);
    [
      [0.8, 0.55],
      [0.8, -0.55],
      [-0.8, 0.55],
      [-0.8, -0.55]
    ].forEach(([x, z]) => addWheel(g, x, 0.3, z, 1.1));
    [-0.38, 0.38].forEach((z) => {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.22), lampOn);
      hl.position.set(1.26, 0.66, z);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.1, 0.22), lampRed);
      tl.position.set(-1.26, 0.66, z);
      g.add(hl, tl);
      addGlow(g, 1.34, 0.66, z, glowWhite, 1.1);
      addGlow(g, -1.34, 0.66, z, glowRed, 0.7);
    });
    return enableShadows(g, false, false);
  };

  return { makeAuto, makeCar };
}

/* ------------------------------------------------------------------ */
/*  Camera presets                                                     */
/* ------------------------------------------------------------------ */

const CAMERA_PRESETS = {
  stall: { pos: [3.8, 3.1, 6.8], target: [0.3, 1.35, 0] },
  vendor: { pos: [-0.2, 2.3, 3.3], target: [-0.55, 1.55, -0.1] },
  patiyu: { pos: [2.65, 2.05, 3.3], target: [2.35, 1.65, 0.25] },
  office: { pos: [-2.4, 2.1, 3.8], target: [-1.1, 1.3, 1.45] },
  aerial: { pos: [2.5, 12, 15.5], target: [0, 1.2, 0] },
  city: { pos: [1.0, 2.6, 14.5], target: [-3, 9, -14] }
};

/* ------------------------------------------------------------------ */
/*  The whole 3D world (renderer-independent so it can be tested)      */
/* ------------------------------------------------------------------ */

const F = 0.12; // stall floor height
const BAY = 2.2;
const FLOOR_H = 3.0;

export function buildStallWorld({ signTex, patiyuTex, menuTex, aniso = 4, mobile = false }) {
  const rng = makeRng(20261214);
  const scene = new THREE.Scene();
  const updaters = [];
  const tmp = new THREE.Object3D();

  const fogColor = 0xc7e2f8;
  scene.background = new THREE.Color(fogColor);
  scene.fog = new THREE.FogExp2(fogColor, LOOK.fogDensity);

  /* ---------------- Sky dome ---------------- */
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(500, 32, 24),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false })
  );
  sky.renderOrder = -10;
  sky.userData.noPick = true;
  scene.add(sky);

  const sunDir = new THREE.Vector3(-0.55, 0.11, -0.83).normalize();
  const sunHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture([
        [0, "rgba(255,226,170,0.95)"],
        [0.25, "rgba(255,170,90,0.45)"],
        [1, "rgba(255,120,60,0)"]
      ]),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      transparent: true,
      toneMapped: false
    })
  );
  sunHalo.position.copy(sunDir).multiplyScalar(470);
  sunHalo.scale.set(300, 300, 1);
  const sunCore = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture([
        [0, "rgba(255,255,240,1)"],
        [0.55, "rgba(255,236,190,0.95)"],
        [1, "rgba(255,210,140,0)"]
      ]),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      transparent: true,
      toneMapped: false
    })
  );
  sunCore.position.copy(sunDir).multiplyScalar(465);
  sunCore.scale.set(46, 46, 1);
  sunHalo.renderOrder = -9;
  sunCore.renderOrder = -9;
  scene.add(sunHalo, sunCore);

  // clouds
  const cloudGroup = new THREE.Group();
  scene.add(cloudGroup);
  {
    const ct = cloudTexture(rng);
    for (let i = 0; i < 10; i++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: ct,
          color: 0xffffff,
          transparent: true,
          opacity: 0.65 + rng() * 0.25,
          depthWrite: false,
          fog: false,
          toneMapped: false
        })
      );
      const az = rng() * Math.PI * 2;
      const el = 0.1 + rng() * 0.38;
      sp.position.set(Math.cos(az) * Math.cos(el) * 400, Math.sin(el) * 400, Math.sin(az) * Math.cos(el) * 400);
      sp.scale.set(190 + rng() * 120, 70 + rng() * 40, 1);
      sp.renderOrder = -8;
      cloudGroup.add(sp);
    }
  }
  updaters.push((t, dt) => {
    cloudGroup.rotation.y += dt * 0.0025;
  });

  /* ---------------- Lights (Bright Daylight) ---------------- */
  scene.add(new THREE.HemisphereLight(0xdbeafe, 0x78716c, LOOK.hemi));

  const sun = new THREE.DirectionalLight(0xfffbeb, 2.8);
  sun.position.set(-14, 22, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024);
  sun.shadow.camera.left = -9.5;
  sun.shadow.camera.right = 9.5;
  sun.shadow.camera.top = 9.5;
  sun.shadow.camera.bottom = -9.5;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 55;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const fill = new THREE.DirectionalLight(0xe0f2fe, 0.95);
  fill.position.set(8, 10, 14);
  scene.add(fill);

  const coolRim = new THREE.DirectionalLight(0xbae6fd, 0.45);
  coolRim.position.set(10, 6, -8);
  scene.add(coolRim);

  const bulbLight = new THREE.PointLight(0xffd28a, 1.5, 6.5, 2);
  bulbLight.position.set(0, 2.6, 0.8);
  scene.add(bulbLight);

  const innerLight = new THREE.PointLight(0xffe4b5, 1.2, 4.5, 2);
  innerLight.position.set(0, 2.3, -0.4);
  scene.add(innerLight);

  const flameLight = new THREE.PointLight(0x7cc0ff, 1.0, 2.4, 2);
  flameLight.position.set(-0.8, 1.35, 0.62);
  scene.add(flameLight);

  const patiyuLight = new THREE.PointLight(0xfff0a0, 3.5, 4.5, 2);
  patiyuLight.position.set(2.35, 2.7, 1.4);
  scene.add(patiyuLight);

  updaters.push((t) => {
    bulbLight.intensity = 8.5 + Math.sin(t * 9) * 0.2 + Math.sin(t * 23) * 0.12;
    flameLight.intensity = 1.0 + Math.sin(t * 14) * 0.18;
  });

  /* ---------------- Ground: plaza, ring road, sidewalk ---------------- */
  const paver = paverTexture(rng, aniso);
  const paverNormal = normalFromTexture(paver, 2.4);
  const plazaMats = [
    std(0x8a8178, 0.95),
    std(0xffffff, 0.88, { map: paver, normalMap: paverNormal, normalScale: new THREE.Vector2(0.85, 0.85) }),
    std(0x555555, 1)
  ];
  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 12.5, 0.4, 96), plazaMats);
  plaza.position.y = -0.2;
  plaza.receiveShadow = true;
  scene.add(plaza);

  const asphaltTex = asphaltTexture(rng, aniso);
  const asphaltNormal = normalFromTexture(asphaltTex, 1.8);
  const roadMat = std(0xffffff, 0.92, { map: asphaltTex, normalMap: asphaltNormal, normalScale: new THREE.Vector2(0.6, 0.6) });
  const road = new THREE.Mesh(new THREE.RingGeometry(12.5, 19.5, 128, 1), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.position.y = -0.14;
  road.receiveShadow = true;
  scene.add(road);

  // lane markings
  const paint = new THREE.MeshStandardMaterial({ color: 0xf3efe0, roughness: 0.8 });
  {
    const count = 72;
    const dashes = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.01, 0.13), paint, count);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      tmp.position.set(Math.cos(a) * 16.1, -0.13, Math.sin(a) * 16.1);
      tmp.rotation.set(0, -(a + Math.PI / 2), 0);
      tmp.updateMatrix();
      dashes.setMatrixAt(i, tmp.matrix);
    }
    scene.add(dashes);

    [
      [12.75, 12.85],
      [19.15, 19.25]
    ].forEach(([a, b]) => {
      const ring = new THREE.Mesh(new THREE.RingGeometry(a, b, 128, 1), paint);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -0.135;
      scene.add(ring);
    });

    // zebra crossings
    const zebra = new THREE.InstancedMesh(new THREE.BoxGeometry(0.55, 0.012, 6.4), paint, 24);
    let zi = 0;
    [Math.PI / 2, (3 * Math.PI) / 2].forEach((a0) => {
      for (let k = -5; k < 7; k++) {
        const a = a0 + (k * 0.9) / 16 - 0.25 / 16;
        tmp.position.set(Math.cos(a) * 16, -0.128, Math.sin(a) * 16);
        tmp.rotation.set(0, -a, 0);
        tmp.updateMatrix();
        zebra.setMatrixAt(zi++, tmp.matrix);
      }
    });
    scene.add(zebra);
  }

  // outer sidewalk (lathe with kerbs)
  {
    const pts = [new THREE.Vector2(19.5, -0.14), new THREE.Vector2(19.5, 0), new THREE.Vector2(30, 0), new THREE.Vector2(30, -0.12)];
    const side = new THREE.Mesh(new THREE.LatheGeometry(pts, 128), std(0x7c746b, 0.95, { side: THREE.DoubleSide }));
    side.receiveShadow = true;
    scene.add(side);
  }
  const groundFar = new THREE.Mesh(new THREE.CircleGeometry(480, 64), std(0x2c2724, 1));
  groundFar.rotation.x = -Math.PI / 2;
  groundFar.position.y = -0.13;
  scene.add(groundFar);

  // 4 Outgoing City Avenues from the Circle (North, South, East, West)
  {
    const aveLen = 95;
    const aveW = 7.2;
    const addAvenue = (x, z, rotY) => {
      const ag = new THREE.Group();
      const surf = new THREE.Mesh(new THREE.PlaneGeometry(aveW, aveLen), roadMat);
      surf.rotation.x = -Math.PI / 2;
      surf.position.y = 0.012;
      surf.receiveShadow = true;
      ag.add(surf);
      // Dashed center line
      for (let d = -aveLen / 2 + 3; d < aveLen / 2 - 2; d += 4.5) {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.015, 2.0), paint);
        dash.position.set(0, 0.018, d);
        ag.add(dash);
      }
      // Side kerbs
      for (const sx of [-aveW / 2 - 0.15, aveW / 2 + 0.15]) {
        const kerb = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, aveLen), std(0x8c847b, 0.9));
        kerb.position.set(sx, 0.03, 0);
        ag.add(kerb);
      }
      // Zebra crossing near circle entrance
      for (let zx = -2.7; zx <= 2.7; zx += 0.9) {
        const zb = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.016, 2.4), paint);
        zb.position.set(zx, 0.019, -aveLen / 2 + 2.2);
        ag.add(zb);
      }
      ag.position.set(x, 0, z);
      ag.rotation.y = rotY;
      scene.add(ag);
    };
    const mid = 19.3 + aveLen / 2;
    addAvenue(0, mid, 0); // South (+z)
    addAvenue(0, -mid, Math.PI); // North (-z)
    addAvenue(mid, 0, Math.PI / 2); // East (+x)
    addAvenue(-mid, 0, -Math.PI / 2); // West (-x)
  }

  /* ---------------- City ---------------- */
  const palette = [0xe9dcc0, 0xcf8e6b, 0xb9c7cc, 0xe6aaa4, 0xa39a90, 0xe8bd55, 0x93b8a4, 0xd9d2c5];
  const roofMat = std(0x6b6560, 0.95);
  const faceMats = (m) => [m, m, roofMat, roofMat, m, m];
  const facadeFaces = palette.map((c) => {
    const { map, emissive, bump } = windowTextures(c, rng, aniso);
    return faceMats(
      new THREE.MeshStandardMaterial({
        map,
        bumpMap: bump,
        bumpScale: 1.5,
        emissiveMap: emissive,
        emissive: 0xffffff,
        emissiveIntensity: LOOK.windowGlow,
        roughness: 0.85
      })
    );
  });
  const towerFaces = [0x7fa6c9, 0x6fb3b0, 0xc9a37a, 0x8c97c9].map((tint) => {
    const { map, emissive } = glassTowerTextures(tint, rng, aniso);
    return faceMats(
      new THREE.MeshStandardMaterial({
        map,
        emissiveMap: emissive,
        emissive: 0xffffff,
        emissiveIntensity: LOOK.windowGlow,
        roughness: 0.22,
        metalness: 0.7
      })
    );
  });

  const tankGeo = new THREE.CylinderGeometry(0.9, 0.9, 1.4, 12);
  const tankMat = std(0x24527a, 0.6);
  const roomGeo = new THREE.BoxGeometry(2.2, 1.6, 2.2);
  const antennaGeo = new THREE.CylinderGeometry(0.04, 0.04, 3, 5);
  const antennaMat = std(0x333333, 0.6);
  const blinkMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff2a2a, emissiveIntensity: 2 });
  const blinkGeo = new THREE.SphereGeometry(0.22, 8, 6);
  const blinkers = [];

  const signSpecs = [
    ["HOTEL SUNRISE", "#16213e", "#ffd166"],
    ["MEDICAL", "#0b3d2e", "#7dffb2"],
    ["SWEETS", "#4a0e2e", "#ff9ecf"],
    ["BAKERY", "#3a1c0a", "#ffbf69"],
    ["સાડી હાઉસ", "#2b1055", "#ffa8ff"],
    ["MOBILE HUB", "#0a2a4a", "#7fd1ff"],
    ["TEA HOUSE", "#2e1503", "#ffc857"],
    ["BOOK STORE", "#142a1a", "#b9ff9a"]
  ];
  const signMats = signSpecs.map(([t, bg, fg]) => new THREE.MeshBasicMaterial({ map: shopSignTexture(t, bg, fg, aniso) }));
  let signIdx = 0;

  const layers = [
    { r0: 33, r1: 38, bays: [3, 6], floors: [3, 6], gap: [0.8, 2.6], depth: [6, 10], signs: true },
    { r0: 50, r1: 60, bays: [4, 8], floors: [6, 14], gap: [1, 3], depth: [8, 12], tiers: true, glass: 0.15 },
    { r0: 76, r1: 130, bays: [5, 10], floors: [10, 26], gap: [1, 4], depth: [10, 16], tiers: true, glass: 0.35 },
    { r0: 150, r1: 235, bays: [6, 12], floors: [18, 50], gap: [3, 9], depth: [16, 26], tiers: true, glass: 0.75 }
  ];
  const lerpR = (a, b) => a + rng() * (b - a);
  const addBlock = (parent, mats, w, h, d, floors, bays, y0, cells = 4) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    scaleBoxUV(geo, w, d, floors, bays, cells);
    const m = new THREE.Mesh(geo, mats);
    m.position.y = y0 + h / 2;
    parent.add(m);
    return m;
  };

  layers.forEach((L) => {
    let theta = rng() * 0.3;
    const end = theta + Math.PI * 2;
    while (theta < end) {
      const bays = Math.round(lerpR(L.bays[0], L.bays[1]));
      const floors = Math.round(lerpR(L.floors[0], L.floors[1]));
      const w = bays * BAY;
      const h = floors * FLOOR_H;
      const d = lerpR(L.depth[0], L.depth[1]);
      const r = lerpR(L.r0, L.r1);
      const bx = Math.cos(theta) * r;
      const bz = Math.sin(theta) * r;
      const onRoad = r < 118 && (Math.abs(bx) < 6.8 || Math.abs(bz) < 6.8);
      const inPark = r < 56 && bx > 7 && bz < -7;
      const inMall = r < 52 && bx < -7 && bz < -7;
      const inShops = r < 46 && bx < -7 && bz > 7;
      if (onRoad || inPark || inMall || inShops) {
        theta += (w + lerpR(L.gap[0], L.gap[1])) / r;
        continue;
      }

      const b = new THREE.Group();
      const baseFaces = facadeFaces[(rng() * facadeFaces.length) | 0];
      let roof = { x: 0, w, d, y: h - 0.1 };

      if (L.tiers && floors >= 9) {
        // podium + slimmer tower (reads like a real mid/high-rise)
        const podF = 3 + Math.round(rng() * 2);
        addBlock(b, baseFaces, w, podF * FLOOR_H, d, podF, bays, -0.1);
        const tBays = Math.max(2, Math.round(bays * (0.55 + rng() * 0.25)));
        const tw = tBays * BAY;
        const td = d * (0.7 + rng() * 0.2);
        const glass = rng() < L.glass;
        const tf = floors - podF;
        const th = tf * FLOOR_H;
        const tower = addBlock(b, glass ? towerFaces[(rng() * towerFaces.length) | 0] : baseFaces, tw, th, td, tf, tBays, podF * FLOOR_H - 0.1, glass ? 8 : 4);
        tower.position.x = (rng() - 0.5) * (w - tw) * 0.6;
        roof = { x: tower.position.x, w: tw, d: td, y: h - 0.1 };
        if (rng() < 0.5) {
          const cw = tw * 0.62;
          const crown = new THREE.Mesh(new THREE.BoxGeometry(cw, 2 * FLOOR_H, td * 0.62), roofMat);
          crown.position.set(roof.x, h + FLOOR_H - 0.1, 0);
          b.add(crown);
          roof.y = h + 2 * FLOOR_H - 0.1;
        }
      } else {
        addBlock(b, baseFaces, w, h, d, floors, bays, -0.1);
      }

      b.position.set(Math.cos(theta) * r, 0, Math.sin(theta) * r);
      b.rotation.y = Math.atan2(-Math.cos(theta), -Math.sin(theta));

      const rx = () => roof.x + (rng() - 0.5) * Math.max(0.5, roof.w - 3);
      const rz = () => (rng() - 0.5) * Math.max(0.5, roof.d - 3);
      if (rng() < 0.55) {
        const tank = new THREE.Mesh(tankGeo, tankMat);
        tank.position.set(rx(), roof.y + 0.7, rz());
        b.add(tank);
      }
      if (rng() < 0.4) {
        const room = new THREE.Mesh(roomGeo, roofMat);
        room.position.set(rx(), roof.y + 0.8, rz());
        b.add(room);
      }
      if (rng() < 0.35) {
        const an = new THREE.Mesh(antennaGeo, antennaMat);
        an.position.set(roof.x + (rng() - 0.5) * roof.w * 0.6, roof.y + 1.5, (rng() - 0.5) * roof.d * 0.6);
        b.add(an);
      }
      if (floors > 16) {
        const bl = new THREE.Mesh(blinkGeo, blinkMat);
        bl.position.set(roof.x, roof.y + 0.5, 0);
        b.add(bl);
        blinkers.push(bl);
      }
      if (L.signs && rng() < 0.55) {
        const sg = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(w - 1, 5.4), 1.35), signMats[signIdx++ % signMats.length]);
        sg.position.set(0, 3.3, d / 2 + 0.06);
        b.add(sg);
      }
      scene.add(b);
      // static city: freeze matrices (cheaper per frame)
      b.traverse((o) => {
        o.updateMatrix();
        o.matrixAutoUpdate = false;
      });

      theta += (w + lerpR(L.gap[0], L.gap[1])) / r;
    }
  });
  updaters.push((t) => {
    const on = Math.sin(t * 2.2) > -0.2;
    blinkMat.emissiveIntensity = on ? 3.2 : 0.1;
  });

  /* ---------------- Custom City Zones: Mall, Park/Garden & Market Shops ---------------- */
  {
    // 1) CITY CENTRAL MALL (North-West Quadrant)
    const mall = new THREE.Group();
    const mallBody = new THREE.Mesh(new THREE.BoxGeometry(17, 9.5, 11), std(0xe2e8f0, 0.5));
    mallBody.position.y = 4.75;
    mall.add(mallBody);
    const mallGlass = new THREE.Mesh(
      new THREE.BoxGeometry(13.5, 7.2, 0.35),
      std(0x38bdf8, 0.15, { metalness: 0.75, transparent: true, opacity: 0.85 })
    );
    mallGlass.position.set(0, 4.6, 5.55);
    mall.add(mallGlass);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.45, 3.2), std(0x0f172a, 0.4));
    canopy.position.set(0, 2.8, 6.8);
    mall.add(canopy);
    const mallSign = new THREE.Mesh(
      new THREE.PlaneGeometry(11, 2.1),
      new THREE.MeshBasicMaterial({ map: shopSignTexture("CITY CENTRAL MALL", "#0f172a", "#38bdf8", aniso) })
    );
    mallSign.position.set(0, 9.8, 5.6);
    mall.add(mallSign);
    mall.position.set(-25, 0, -24);
    mall.rotation.y = Math.PI / 4;
    scene.add(enableShadows(mall));

    // 2) CITY PARK & GARDEN (North-East Quadrant)
    const park = new THREE.Group();
    const lawn = new THREE.Mesh(new THREE.BoxGeometry(22, 0.14, 20), std(0x2d7a34, 0.92));
    lawn.position.y = 0.07;
    park.add(lawn);
    const pathMat = std(0xd6d3d1, 0.85);
    const pathH = new THREE.Mesh(new THREE.BoxGeometry(21, 0.16, 2.2), pathMat);
    pathH.position.y = 0.08;
    const pathV = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.16, 19), pathMat);
    pathV.position.y = 0.08;
    park.add(pathH, pathV);
    // Park gazebo in center
    const gazBase = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 0.3, 12), pathMat);
    gazBase.position.y = 0.25;
    park.add(gazBase);
    for (let p = 0; p < 6; p++) {
      const ang = (p / 6) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.6, 8), std(0x78350f, 0.7));
      post.position.set(Math.cos(ang) * 1.8, 1.5, Math.sin(ang) * 1.8);
      park.add(post);
    }
    const gazRoof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.2, 12), std(0xb91c1c, 0.65));
    gazRoof.position.y = 3.3;
    park.add(gazRoof);
    // Park trees & benches
    const pkTrunk = std(0x5c3a21, 0.9);
    const pkLeaf = std(0x16a34a, 0.82);
    [[-7, -6], [7, -6], [-7, 6], [7, 6], [-4, -8], [5, 7]].forEach(([tx, tz]) => {
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 2.4, 8), pkTrunk);
      tr.position.set(tx, 1.2, tz);
      const cr = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 1), pkLeaf);
      cr.position.set(tx, 3.2, tz);
      park.add(tr, cr);
    });
    park.position.set(24, 0, -24);
    park.rotation.y = -Math.PI / 4;
    scene.add(enableShadows(park));

    // 3) MARKET SHOPS ROW (South-West Quadrant)
    const shopsRow = new THREE.Group();
    const shopDefs = [
      { title: "FRESH BAKERY", bg: "#451a03", fg: "#fbbf24", wall: 0xfef3c7, awn: 0xd97706 },
      { title: "CITY MEDICAL", bg: "#064e3b", fg: "#6ee7b7", wall: 0xe0f2fe, awn: 0x059669 },
      { title: "MOBILE HUB", bg: "#1e1b4b", fg: "#38bdf8", wall: 0xf1f5f9, awn: 0x2563eb },
      { title: "ROYAL SWEETS", bg: "#500724", fg: "#f9a8d4", wall: 0xffe4e6, awn: 0xdb2777 }
    ];
    shopDefs.forEach((sd, idx) => {
      const sg = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(4.4, 4.2, 4.8), std(sd.wall, 0.82));
      body.position.y = 2.1;
      sg.add(body);
      const awn = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.22, 1.2), std(sd.awn, 0.6));
      awn.position.set(0, 2.4, 2.8);
      awn.rotation.x = 0.25;
      sg.add(awn);
      const board = new THREE.Mesh(
        new THREE.PlaneGeometry(3.8, 0.95),
        new THREE.MeshBasicMaterial({ map: shopSignTexture(sd.title, sd.bg, sd.fg, aniso) })
      );
      board.position.set(0, 3.6, 2.45);
      sg.add(board);
      sg.position.set(-7.2 + idx * 4.8, 0, 0);
      shopsRow.add(sg);
    });
    shopsRow.position.set(-24, 0, 23);
    shopsRow.rotation.y = (3 * Math.PI) / 4;
    scene.add(enableShadows(shopsRow));
  }

  /* distant hazy skyline wrapped around the horizon */
  [
    { R: 440, H: 170, far: true, order: -7 },
    { R: 380, H: 125, far: false, order: -6 }
  ].forEach(({ R, H, far, order }) => {
    const tex = skylineTexture(rng, far, aniso);
    tex.repeat.set(2, 1);
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(R, R, H, 96, 1, true),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    ring.position.y = H / 2 - 0.5;
    ring.renderOrder = order;
    ring.userData.noPick = true;
    scene.add(ring);
  });

  /* ---------------- Street furniture ---------------- */
  const poleMat = std(0x2a2a2e, 0.6, { metalness: 0.5 });
  const lampBulbMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.1 });
  const lampGlowTex = glowTexture([
    [0, "rgba(255,214,150,0.9)"],
    [0.35, "rgba(255,170,90,0.35)"],
    [1, "rgba(255,150,70,0)"]
  ]);
  const lampTops = [];
  const makeLamp = (x, z, rot = 0) => {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 4.4, 10), poleMat);
    pole.position.y = 2.2;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.3, 10), poleMat);
    base.position.y = 0.15;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.07, 0.07), poleMat);
    arm.position.set(0.4, 4.35, 0);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.24, 0.16, 12), poleMat);
    head.position.set(0.8, 4.32, 0);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), lampBulbMat);
    bulb.position.set(0.8, 4.2, 0);
    g.add(pole, base, arm, head, bulb);
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    scene.add(enableShadows(g, true, false));
    lampTops.push(new THREE.Vector3(x + Math.cos(rot) * 0.05, 4.3, z - Math.sin(rot) * 0.05));
    return g;
  };
  const lampA = makeLamp(-6.2, 2.6, Math.PI, true);
  const lampB = makeLamp(6.4, 2.2, 0, true);
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 + 0.35;
    makeLamp(Math.cos(a) * 11.6, Math.sin(a) * 11.6, -a + Math.PI, false);
  }
  void lampA;
  void lampB;

  /* trees */
  const trunkMat = std(0x4a3222, 0.95);
  const leafMats = [std(0x2f5d2a, 0.9), std(0x3a6b2e, 0.9), std(0x27502a, 0.9)];
  const leafGeo = new THREE.IcosahedronGeometry(1, 1);
  const trees = [];
  const makeTree = (x, z, s = 1) => {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14 * s, 0.26 * s, 2.8 * s, 8), trunkMat);
    trunk.position.y = 1.4 * s;
    g.add(trunk);
    const canopy = new THREE.Group();
    canopy.position.y = 3.1 * s;
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(leafGeo, leafMats[i % 3]);
      const a = (i / 7) * Math.PI * 2;
      const rr = i === 0 ? 0 : 1.1 * s;
      leaf.position.set(Math.cos(a) * rr, (i === 0 ? 0.9 : 0.1 + rng() * 0.8) * s, Math.sin(a) * rr);
      leaf.scale.setScalar((i === 0 ? 1.6 : 1.15 + rng() * 0.3) * s);
      canopy.add(leaf);
    }
    g.add(canopy);
    g.position.set(x, 0, z);
    scene.add(enableShadows(g, true, false));
    trees.push({ canopy, phase: rng() * 6 });
  };
  makeTree(-6.2, -4.4, 0.85);
  makeTree(6.8, -4.8, 0.8);
  updaters.push((t) => {
    trees.forEach((tr) => {
      tr.canopy.rotation.z = Math.sin(t * 0.7 + tr.phase) * 0.012;
      tr.canopy.rotation.x = Math.cos(t * 0.6 + tr.phase) * 0.01;
    });
  });

  /* bunting removed */

  /* ---------------- Sidewalk life: lamps, trees, parked bikes, poles & wires, dust ---------------- */
  {
    for (let k = 0; k < 20; k++) {
      const a = (k / 20) * Math.PI * 2 + 0.08;
      makeLamp(Math.cos(a) * 21.4, Math.sin(a) * 21.4, Math.PI - a, false);
    }
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.35 + rng() * 0.2;
      makeTree(Math.cos(a) * 25.8, Math.sin(a) * 25.8, 0.75 + rng() * 0.22);
    }

    // parked motorbikes (very Indian street)
    const bikeWheelGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.09, 18);
    bikeWheelGeo.rotateX(Math.PI / 2);
    const bikeHubGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.11, 10);
    bikeHubGeo.rotateX(Math.PI / 2);
    const bikeTyre = std(0x141414, 0.9);
    const bikeChrome = std(0xbfc5cc, 0.25, { metalness: 0.9 });
    const bikeDark = std(0x1b1b1b, 0.6);
    const makeBike = (color) => {
      const g = new THREE.Group();
      const paint = std(color, 0.35, { metalness: 0.45 });
      [-0.55, 0.55].forEach((x) => {
        const wh = new THREE.Mesh(bikeWheelGeo, bikeTyre);
        wh.position.set(x, 0.27, 0);
        const hub = new THREE.Mesh(bikeHubGeo, bikeChrome);
        hub.position.set(x, 0.27, 0);
        g.add(wh, hub);
      });
      const engine = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.2), bikeDark);
      engine.position.set(0, 0.38, 0);
      const tank = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.26), paint);
      tank.position.set(0.12, 0.67, 0);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.08, 0.24), bikeDark);
      seat.position.set(-0.28, 0.64, 0);
      const fender = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.03, 0.2), paint);
      fender.position.set(-0.62, 0.5, 0);
      g.add(engine, tank, seat, fender);
      g.add(strut([-0.55, 0.27, 0], [-0.05, 0.62, 0], 0.016, paint));
      g.add(strut([0.55, 0.27, 0], [0.42, 0.92, 0], 0.018, bikeChrome));
      g.add(strut([0.42, 0.98, -0.3], [0.42, 0.98, 0.3], 0.014, bikeDark));
      g.add(strut([-0.1, 0.3, 0.14], [-0.74, 0.4, 0.15], 0.03, bikeChrome));
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), lampBulbMat);
      hl.position.set(0.5, 0.88, 0);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.05, 0.1), new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff1a10, emissiveIntensity: 1.5 }));
      tl.position.set(-0.83, 0.52, 0);
      g.add(hl, tl);
      return g;
    };
    const bikeColors = [0xb91c1c, 0x1d4ed8, 0x111827, 0xe5e7eb, 0x15803d, 0xf59e0b];
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2 + 0.4 + rng() * 0.15;
      const rr = 22.8 + rng() * 1.2;
      const bk = makeBike(bikeColors[k % bikeColors.length]);
      bk.position.set(Math.cos(a) * rr, 0, Math.sin(a) * rr);
      bk.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a)) + (rng() < 0.5 ? 0 : Math.PI);
      scene.add(enableShadows(bk, false, false));
    }

    // utility poles with sagging overhead wires
    const poleCount = 18;
    const poleR = 28.6;
    const woodPole = std(0x6a5a4a, 0.95);
    const wirePts = [];
    const offsets = [-0.65, 0, 0.65];
    for (let i = 0; i < poleCount; i++) {
      const a = (i / poleCount) * Math.PI * 2 + 0.17;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.13, 7.6, 8), woodPole);
      pole.position.set(Math.cos(a) * poleR, 3.8, Math.sin(a) * poleR);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.08), woodPole);
      arm.position.set(Math.cos(a) * poleR, 7.1, Math.sin(a) * poleR);
      arm.rotation.y = -a;
      scene.add(pole, arm);
      const a2 = ((i + 1) / poleCount) * Math.PI * 2 + 0.17;
      offsets.forEach((off) => {
        const p0 = new THREE.Vector3(Math.cos(a) * (poleR + off), 7.2, Math.sin(a) * (poleR + off));
        const p1 = new THREE.Vector3(Math.cos(a2) * (poleR + off), 7.2, Math.sin(a2) * (poleR + off));
        const seg = 10;
        for (let s = 0; s < seg; s++) {
          const t0 = s / seg;
          const t1 = (s + 1) / seg;
          const q0 = p0.clone().lerp(p1, t0);
          const q1 = p0.clone().lerp(p1, t1);
          q0.y -= 0.6 * 4 * t0 * (1 - t0);
          q1.y -= 0.6 * 4 * t1 * (1 - t1);
          wirePts.push(q0, q1);
        }
      });
    }
    scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(wirePts), new THREE.LineBasicMaterial({ color: 0x15151a })));
  }

  /* ================================================================ */
  /*  THE TEA STALL ("TAPRI")                                          */
  /* ================================================================ */
  const stall = new THREE.Group();
  scene.add(stall);

  const woodTex = woodTexture(rng, [122, 74, 40], aniso);
  woodTex.repeat.set(2, 1);
  const woodNormal = normalFromTexture(woodTex, 2.0);
  const woodMat = std(0xffffff, 0.78, { map: woodTex, normalMap: woodNormal, normalScale: new THREE.Vector2(0.75, 0.75) });
  const darkWood = std(0x3a1f10, 0.82);
  const steel = std(0xdfe4ea, 0.22, { metalness: 0.92, envMapIntensity: 0.85 });
  const darkSteel = std(0x9aa1a8, 0.36, { metalness: 0.85, envMapIntensity: 0.7 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.3,
    roughness: 0.04,
    metalness: 0,
    clearcoat: 0.95,
    clearcoatRoughness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const teaMat = std(0xb86a2a, 0.25, { emissive: 0x2a1004 });
  const shared = { glassMat, teaMat };

  // platform
  const platform = new THREE.Mesh(new THREE.BoxGeometry(4.0, F, 2.3), woodMat);
  platform.position.set(0, F / 2, 0.05);
  stall.add(platform);

  // posts
  const postMat = std(0x7c2d12, 0.7);
  [
    [-1.72, -0.9, 3.1],
    [1.72, -0.9, 3.1],
    [-1.72, 0.98, 2.8],
    [1.72, 0.98, 2.8]
  ].forEach(([x, z, hgt]) => {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, hgt - F, 0.12), postMat);
    post.position.set(x, F + (hgt - F) / 2, z);
    stall.add(post);
  });

  // corrugated roof
  const roofTex = corrugatedTexture(rng, aniso);
  const roofNormal = normalFromTexture(roofTex, 2.6);
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(4.1, 0.06, 2.2),
    std(0xffffff, 0.52, { map: roofTex, normalMap: roofNormal, normalScale: new THREE.Vector2(0.9, 0.9), metalness: 0.42 })
  );
  roof.position.set(0, 2.97, 0.05);
  roof.rotation.x = 0.157;
  stall.add(roof);
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.14, 0.06), darkWood);
  fascia.position.set(0, 2.76, 1.04);
  stall.add(fascia);

  // striped canvas awning + scalloped valance
  const awning = new THREE.Mesh(
    new THREE.PlaneGeometry(3.9, 0.95),
    new THREE.MeshStandardMaterial({ map: awningTexture(rng, aniso), roughness: 0.95, side: THREE.DoubleSide })
  );
  awning.rotation.x = -Math.PI / 2 + 0.468;
  awning.position.set(0, 2.565, 1.43);
  stall.add(awning);
  const valance = new THREE.Mesh(
    new THREE.PlaneGeometry(3.9, 0.3),
    new THREE.MeshStandardMaterial({ map: valanceTexture(aniso), roughness: 0.95, alphaTest: 0.5, side: THREE.DoubleSide })
  );
  valance.position.set(0, 2.2, 1.86);
  stall.add(valance);

  // signboard on roof
  const signFrame = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.86, 0.1), darkWood);
  signFrame.position.set(0, 3.4, 0.55);
  stall.add(signFrame);
  const signFace = new THREE.Mesh(
    new THREE.PlaneGeometry(3.14, 0.72),
    new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.28 })
  );
  signFace.position.set(0, 3.4, 0.606);
  stall.add(signFace);
  [-1.1, 1.1].forEach((x) => {
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.08), darkWood);
    bracket.position.set(x, 2.98, 0.55);
    stall.add(bracket);
  });
  const lampShadeGeo = new THREE.ConeGeometry(0.1, 0.12, 12, 1, true);
  [-1.2, 0, 1.2].forEach((x) => {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.34), poleMat);
    arm.position.set(x, 3.88, 0.72);
    const shade = new THREE.Mesh(lampShadeGeo, std(0x222222, 0.5, { side: THREE.DoubleSide }));
    shade.position.set(x, 3.84, 0.88);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), lampBulbMat);
    b.position.set(x, 3.8, 0.88);
    stall.add(arm, shade, b);
  });

  // back wall + shelves + side panels
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.7, 0.08), woodMat);
  backWall.position.set(0, F + 1.35, -0.9);
  stall.add(backWall);
  const sidePanel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.9, 1.8), std(0xffffff, 0.6, { map: roofTex, metalness: 0.3 }));
  sidePanel.position.set(-1.76, F + 1.4, 0);
  stall.add(sidePanel);
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 1.8), darkWood);
  rail.position.set(1.76, F + 1.0, 0);
  stall.add(rail);

  const shelfY = [1.85, 2.4];
  shelfY.forEach((y) => {
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.05, 0.3), darkWood);
    board.position.set(0, y, -0.74);
    stall.add(board);
  });
  const jarLids = [0xdc2626, 0xf59e0b, 0x16a34a, 0x2563eb, 0xf4f4f5];
  const jarGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.26, 14);
  const lidGeo = new THREE.CylinderGeometry(0.105, 0.105, 0.04, 14);
  const tinGeo = new THREE.BoxGeometry(0.2, 0.28, 0.14);
  shelfY.forEach((y, row) => {
    for (let i = 0; i < 8; i++) {
      const x = -1.45 + i * 0.4 + (row ? 0.1 : 0);
      if ((i + row) % 3 === 0) {
        const tin = new THREE.Mesh(tinGeo, std(jarLids[(i + row) % 5], 0.45, { metalness: 0.3 }));
        tin.position.set(x, y + 0.165, -0.74);
        stall.add(tin);
      } else {
        const jar = new THREE.Mesh(jarGeo, glassMat);
        jar.position.set(x, y + 0.155, -0.74);
        const fillM = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.17, 12), std([0x8b5a2b, 0xd2a15a, 0x6b3b1d][(i + row) % 3], 0.9));
        fillM.position.set(x, y + 0.115, -0.74);
        const lid = new THREE.Mesh(lidGeo, std(jarLids[(i * 2 + row) % 5], 0.4));
        lid.position.set(x, y + 0.3, -0.74);
        stall.add(jar, fillM, lid);
      }
    }
  });
  const menu = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.72), new THREE.MeshStandardMaterial({ map: menuTex, roughness: 0.85 }));
  menu.position.set(1.05, 1.42, -0.84);
  stall.add(menu);
  const menuFrame = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.78, 0.03), darkWood);
  menuFrame.position.set(1.05, 1.42, -0.865);
  stall.add(menuFrame);

  // back work-table
  const backTable = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.9, 0.4), woodMat);
  backTable.position.set(0, F + 0.45, -0.62);
  stall.add(backTable);
  const thermos = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 14), std(0x1d4ed8, 0.35, { metalness: 0.6 }));
  thermos.position.set(0.7, F + 1.15, -0.62);
  const thermosCap = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.1, 0.08, 14), darkSteel);
  thermosCap.position.set(0.7, F + 1.44, -0.62);
  stall.add(thermos, thermosCap);

  // front counter
  const counter = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.0, 0.58), woodMat);
  counter.position.set(0, F + 0.5, 0.62);
  stall.add(counter);
  [-1.15, 0, 1.15].forEach((x) => {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.62, 0.02), std(0x2e1708, 0.85));
    panel.position.set(x, F + 0.5, 0.915);
    stall.add(panel);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.68, 0.015), std(0xc2873f, 0.5, { metalness: 0.3 }));
    trim.position.set(x, F + 0.5, 0.905);
    stall.add(trim);
  });
  const counterTop = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.06, 0.78), steel);
  counterTop.position.set(0, F + 1.03, 0.62);
  stall.add(counterTop);
  const TOP = F + 1.06; // y of counter surface

  const sootMat = std(0x8a8f96, 0.4, { metalness: 0.9 });

  // chai kettle (kitli)
  const kettle = new THREE.Group();
  {
    const bodyPts = [
      [0, 0],
      [0.24, 0],
      [0.27, 0.04],
      [0.3, 0.18],
      [0.28, 0.34],
      [0.22, 0.42],
      [0.17, 0.46],
      [0.0, 0.46]
    ].map(([x, y]) => new THREE.Vector2(x, y));
    kettle.add(new THREE.Mesh(new THREE.LatheGeometry(bodyPts, 32), sootMat));
    const lidPts = [
      [0.17, 0],
      [0.15, 0.03],
      [0.08, 0.06],
      [0, 0.07]
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const lid = new THREE.Mesh(new THREE.LatheGeometry(lidPts, 24), steel);
    lid.position.y = 0.46;
    kettle.add(lid);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), darkWood);
    knob.position.y = 0.55;
    kettle.add(knob);
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.07, 0.3, 12), sootMat);
    spout.position.set(-0.34, 0.3, 0);
    spout.rotation.z = 0.9;
    kettle.add(spout);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.22, 0.42, 0),
      new THREE.Vector3(0.44, 0.38, 0),
      new THREE.Vector3(0.46, 0.14, 0),
      new THREE.Vector3(0.29, 0.1, 0)
    ]);
    kettle.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.022, 8, false), std(0x1a1a1a, 0.6)));
  }
  kettle.position.set(-0.45, TOP, 0.62);
  kettle.rotation.y = 0.2;
  stall.add(kettle);

  // Outdoor Side Bhatti Stand (outside the stall on the left) & Live Chai-Making Process
  {
    const bx = -2.85;
    const bz = 0.45;
    const bTop = 0.92;
    const bhattiGroup = new THREE.Group();
    const bFrame = new THREE.Mesh(new THREE.BoxGeometry(1.05, bTop, 0.82), darkSteel);
    bFrame.position.set(bx, bTop / 2, bz);
    bhattiGroup.add(bFrame);

    const flameMat = new THREE.MeshBasicMaterial({ color: 0x5ab4ff });
    const flameTipMat = new THREE.MeshBasicMaterial({ color: 0xffa733 });
    const flames = [];
    const trivet = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.014, 6, 20), darkSteel);
    trivet.rotation.x = Math.PI / 2;
    trivet.position.set(bx, bTop + 0.14, bz);
    bhattiGroup.add(trivet);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.11, 6), i % 3 === 0 ? flameTipMat : flameMat);
      cone.position.set(bx + Math.cos(a) * 0.13, bTop + 0.07, bz + Math.sin(a) * 0.13);
      bhattiGroup.add(cone);
      flames.push({ cone, phase: rng() * 6 });
    }

    const tapela = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.27, 0.28, 28, 1, true), sootMat);
    tapela.position.set(bx, bTop + 0.28, bz);
    bhattiGroup.add(tapela);
    const tapelaBottom = new THREE.Mesh(new THREE.CircleGeometry(0.27, 24), sootMat);
    tapelaBottom.rotation.x = -Math.PI / 2;
    tapelaBottom.position.set(bx, bTop + 0.14, bz);
    bhattiGroup.add(tapelaBottom);

    const tapelaLiquidMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.22 });
    const tapelaLiquid = new THREE.Mesh(new THREE.CircleGeometry(0.29, 24), tapelaLiquidMat);
    tapelaLiquid.rotation.x = -Math.PI / 2;
    tapelaLiquid.position.set(bx, bTop + 0.36, bz);
    bhattiGroup.add(tapelaLiquid);

    // Milk can pouring milk
    const milkCan = new THREE.Group();
    milkCan.add(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.28, 16), steel));
    const milkStream = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.32, 10), std(0xf8fafc, 0.15));
    milkStream.position.set(0.12, -0.14, 0);
    milkStream.rotation.z = -0.35;
    milkCan.add(milkStream);
    milkCan.position.set(bx - 0.28, bTop + 0.78, bz);
    bhattiGroup.add(milkCan);

    // Sugar / Chai Patti spoon
    const spiceSpoon = new THREE.Group();
    const spHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.34, 8), steel);
    spHandle.rotation.z = 0.6;
    spiceSpoon.add(spHandle);
    const spBowl = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), std(0x451a03, 0.8));
    spBowl.position.set(0.1, -0.12, 0);
    spiceSpoon.add(spBowl);
    spiceSpoon.position.set(bx, bTop + 0.7, bz);
    bhattiGroup.add(spiceSpoon);

    // Stirring Ladle (Kadchhi)
    const stirLadle = new THREE.Group();
    const ldRod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.48, 8), steel);
    ldRod.position.y = 0.12;
    stirLadle.add(ldRod);
    const ldCup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.04, 0.06, 14), steel);
    ldCup.position.y = -0.12;
    stirLadle.add(ldCup);
    stirLadle.position.set(bx, bTop + 0.48, bz);
    bhattiGroup.add(stirLadle);

    // Strainer (Galni) + Chai Strain Stream into spare kettle beside tapela
    const spareKettle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.26, 20), sootMat);
    spareKettle.position.set(bx + 0.38, bTop + 0.13, bz + 0.15);
    bhattiGroup.add(spareKettle);

    const strainer = new THREE.Group();
    const stRing = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.012, 8, 20), steel);
    stRing.rotation.x = Math.PI / 2;
    const stMesh = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.08, 16, 1, true), std(0x9ca3af, 0.7, { wireframe: true }));
    stMesh.rotation.x = Math.PI;
    stMesh.position.y = -0.04;
    strainer.add(stRing, stMesh);
    strainer.position.set(bx + 0.38, bTop + 0.38, bz + 0.15);
    bhattiGroup.add(strainer);

    const chaiStream = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.22, 10), std(0xb86a2a, 0.2));
    chaiStream.position.set(bx + 0.38, bTop + 0.28, bz + 0.15);
    bhattiGroup.add(chaiStream);

    // Pouring stream from inside-stall Kettle to Counter Glass
    const cupStream = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.2, 8), std(0xc67835, 0.2));
    cupStream.position.set(-0.1, TOP + 0.12, 0.72);
    stall.add(cupStream);

    scene.add(enableShadows(bhattiGroup));

    const cMilk = new THREE.Color(0xf8fafc);
    const cChai = new THREE.Color(0xb86a2a);
    updaters.push((t) => {
      flames.forEach((f) => {
        f.cone.scale.y = 0.8 + Math.sin(t * 16 + f.phase) * 0.28;
      });
      const cycle = t % 16;
      const pMilk = cycle < 3.5;
      milkCan.visible = pMilk;
      milkStream.visible = pMilk && cycle > 0.6 && cycle < 3.0;
      if (pMilk) milkCan.rotation.z = -0.55 - Math.sin((cycle / 3.5) * Math.PI) * 0.35;

      const pSpice = cycle >= 3.5 && cycle < 6.5;
      spiceSpoon.visible = pSpice;
      if (pSpice) {
        const s = cycle - 3.5;
        spiceSpoon.position.y = bTop + 0.66 + Math.sin(s * 5) * 0.08;
        spiceSpoon.rotation.z = Math.sin(s * 4) * 0.35;
      }

      const pStir = cycle >= 6.5 && cycle < 9.5;
      stirLadle.visible = pStir;
      if (pStir) {
        const a = (cycle - 6.5) * 5.2;
        stirLadle.position.set(bx + Math.cos(a) * 0.14, bTop + 0.48, bz + Math.sin(a) * 0.14);
      }

      const brewRatio = Math.min(1, Math.max(0, (cycle - 3.8) / 4.5));
      tapelaLiquidMat.color.lerpColors(cMilk, cChai, cycle < 1.0 ? 0 : brewRatio);
      tapelaLiquid.position.y = bTop + 0.28 + (cycle < 3.5 ? (cycle / 3.5) * 0.1 : 0.1);

      const pStrain = cycle >= 9.5 && cycle < 13.0;
      strainer.visible = pStrain;
      chaiStream.visible = pStrain;

      const pPour = cycle >= 13.0;
      cupStream.visible = pPour;
      kettle.rotation.z = pPour ? -0.45 : 0;
      kettle.position.set(pPour ? -0.32 : -0.45, pPour ? TOP + 0.12 : TOP, 0.62);
    });
  }

  // glasses tray, kulhads, biscuit jars, cash box
  const tray = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.03, 0.42), steel);
  tray.position.set(0.55, TOP + 0.015, 0.66);
  stall.add(tray);
  for (let i = 0; i < 6; i++) {
    const gl = makeChaiGlass(glassMat, teaMat);
    gl.position.set(0.28 + (i % 3) * 0.17, TOP + 0.075, 0.57 + ((i / 3) | 0) * 0.17);
    stall.add(gl);
  }
  const kulhadPts = [
    [0, 0],
    [0.042, 0],
    [0.065, 0.1],
    [0.07, 0.12],
    [0.062, 0.12],
    [0.04, 0.02],
    [0, 0.02]
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const kulhadGeo = new THREE.LatheGeometry(kulhadPts, 16);
  const clayMat = std(0xb5532a, 0.95);
  for (let i = 0; i < 5; i++) {
    const k = new THREE.Mesh(kulhadGeo, clayMat);
    k.position.set(1.05, TOP + i * 0.07, 0.72);
    k.scale.setScalar(1.2);
    stall.add(k);
  }
  for (let i = 0; i < 4; i++) {
    const k = new THREE.Mesh(kulhadGeo, clayMat);
    k.position.set(1.05 + 0.2, TOP + i * 0.07, 0.72);
    k.scale.setScalar(1.2);
    stall.add(k);
  }
  [1.45, 1.67].forEach((x, ji) => {
    const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.3, 16), glassMat);
    jar.position.set(x, TOP + 0.15, 0.55);
    const content = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.2, 14), std(ji ? 0xc58a42 : 0xe0b36a, 0.9));
    content.position.set(x, TOP + 0.11, 0.55);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.108, 0.04, 16), std(ji ? 0xdc2626 : 0xf59e0b, 0.4));
    lid.position.set(x, TOP + 0.32, 0.55);
    stall.add(jar, content, lid);
  });
  const cashBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.2), std(0x1f3a5f, 0.5, { metalness: 0.5 }));
  cashBox.position.set(0.05, TOP + 0.07, 0.8);
  stall.add(cashBox);

  // hanging Edison bulbs
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xf59e0b, emissiveIntensity: 4 });
  const wireGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.3, 6);
  [-1.2, -0.4, 0.4, 1.2].forEach((bx) => {
    const wire = new THREE.Mesh(wireGeo, darkWood);
    wire.position.set(bx, 2.62, 0.9);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), bulbMat);
    bulb.position.set(bx, 2.44, 0.9);
    const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.05, 8), darkSteel);
    sock.position.set(bx, 2.52, 0.9);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: lampGlowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 })
    );
    halo.position.set(bx, 2.44, 0.9);
    halo.scale.set(0.8, 0.8, 1);
    stall.add(wire, bulb, sock, halo);
  });

  // nimbu-mirchi charm
  {
    const g = new THREE.Group();
    g.position.set(1.35, 2.7, 1.02);
    const str = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.2, 4), darkWood);
    str.position.y = 0.1;
    const lemon = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), std(0xe9d63a, 0.6));
    lemon.scale.y = 1.2;
    lemon.position.y = -0.04;
    g.add(str, lemon);
    for (let i = 0; i < 5; i++) {
      const chili = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.1, 6), std(0x22a05a, 0.6));
      chili.position.set((i - 2) * 0.026, -0.14 - (i % 2) * 0.02, 0);
      chili.rotation.x = Math.PI;
      g.add(chili);
    }
    stall.add(g);
  }

  // LPG cylinder, water matka, stools, bench
  {
    const redM = std(0xb91c1c, 0.45, { metalness: 0.3 });
    const cylPts = [
      [0, 0],
      [0.25, 0],
      [0.27, 0.05],
      [0.27, 0.52],
      [0.22, 0.64],
      [0.1, 0.7],
      [0.07, 0.72],
      [0, 0.72]
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const lpg = new THREE.Mesh(new THREE.LatheGeometry(cylPts, 28), redM);
    lpg.position.set(-1.42, F, -0.4);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.018, 8, 16), darkSteel);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(-1.42, F + 0.74, -0.4);
    stall.add(lpg, collar);

    const matkaPts = [
      [0, 0],
      [0.12, 0],
      [0.22, 0.12],
      [0.26, 0.28],
      [0.2, 0.44],
      [0.1, 0.5],
      [0.12, 0.56],
      [0.1, 0.58]
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const matka = new THREE.Mesh(new THREE.LatheGeometry(matkaPts, 24), clayMat);
    matka.position.set(2.0, 0.62, -0.5);
    stall.add(matka);
    [0, 2.1, 4.2].forEach((a) => {
      const leg = strut([2.0 + Math.cos(a) * 0.28, 0, -0.5 + Math.sin(a) * 0.28], [2.0 + Math.cos(a) * 0.12, 0.64, -0.5 + Math.sin(a) * 0.12], 0.018, darkSteel);
      stall.add(leg);
    });
    const tumbler = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.1, 12), steel);
    tumbler.position.set(2.0, 1.25, -0.5);
    stall.add(tumbler);
  }

  // hanging snack / biscuit packets (classic tapri detail)
  {
    const pktGeo = new THREE.BoxGeometry(0.11, 0.17, 0.012);
    const pktCols = [0xef4444, 0xf59e0b, 0x22c55e, 0x3b82f6, 0xeab308, 0xec4899];
    const stringM = std(0x222222, 0.8);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.03), darkWood);
    bar.position.set(1.58, 2.5, 0.95);
    stall.add(bar);
    [1.44, 1.58, 1.72].forEach((x) => {
      const str = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.78, 4), stringM);
      str.position.set(x, 2.1, 0.95);
      stall.add(str);
      for (let i = 0; i < 4; i++) {
        const pk = new THREE.Mesh(pktGeo, std(pktCols[(rng() * pktCols.length) | 0], 0.5, { metalness: 0.25 }));
        pk.position.set(x, 2.38 - i * 0.18, 0.95);
        pk.rotation.y = (rng() - 0.5) * 0.7;
        stall.add(pk);
      }
    });
  }

  // Ground contact shadow decals under stall, tally board, bench & bicycle for physical grounding
  const aoTex = glowTexture([
    [0, "rgba(10, 6, 4, 0.55)"],
    [0.55, "rgba(10, 6, 4, 0.22)"],
    [1, "rgba(10, 6, 4, 0)"]
  ]);
  const addContactShadow = (x, z, sx, sz) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(sx, sz),
      new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.008, z);
    scene.add(m);
  };
  addContactShadow(0, 0.05, 5.2, 3.2);
  addContactShadow(2.35, 0.25, 2.1, 1.3);
  addContactShadow(1.95, 2.3, 1.8, 0.95);
  addContactShadow(-3.7, 0.9, 1.8, 0.9);

  scene.add(enableShadows(stall, true, true));
  enableShadows; // eslint (kept for clarity)

  /* bench + stools */
  {
    const bench = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 0.38), woodMat);
    seat.position.y = 0.46;
    bench.add(seat);
    [
      [-0.55, -0.14],
      [0.55, -0.14],
      [-0.55, 0.14],
      [0.55, 0.14]
    ].forEach(([x, z]) => {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.06), darkWood);
      l.position.set(x, 0.23, z);
      bench.add(l);
    });
    const paper = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.012, 0.24), std(0xe8e2d0, 0.95));
    paper.position.set(0.25, 0.5, 0);
    paper.rotation.y = 0.3;
    bench.add(paper);
    bench.position.set(1.95, 0, 2.3);
    bench.rotation.y = -0.3;
    scene.add(enableShadows(bench));

    [
      [-2.0, 1.9],
      [-2.5, 1.35]
    ].forEach(([x, z]) => {
      const st = new THREE.Group();
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 16), woodMat);
      top.position.y = 0.4;
      st.add(top);
      [0, 2.1, 4.2].forEach((a) => {
        st.add(strut([Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16], [Math.cos(a) * 0.1, 0.4, Math.sin(a) * 0.1], 0.02, darkWood));
      });
      st.position.set(x, 0, z);
      scene.add(enableShadows(st));
    });
  }

  /* ---------------- Patiyu (tally board) ---------------- */
  {
    const g = new THREE.Group();
    g.position.set(2.35, 0, 0.25);
    g.rotation.y = -0.35;
    scene.add(g);
    const legGeo = new THREE.BoxGeometry(0.1, 2.25, 0.1);
    const l1 = new THREE.Mesh(legGeo, darkWood);
    l1.position.set(-0.72, 1.125, 0);
    const l2 = new THREE.Mesh(legGeo, darkWood);
    l2.position.set(0.72, 1.125, 0);
    g.add(l1, l2);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.56, 1.48, 0.08), darkWood);
    frame.position.set(0, 1.68, 0);
    g.add(frame);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 1.35), new THREE.MeshStandardMaterial({ map: patiyuTex, roughness: 0.55 }));
    face.position.set(0, 1.68, 0.045);
    g.add(face);
    // little gable roof + ledge + chalk
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.34), std(0x9a3412, 0.7));
    cap.position.set(0, 2.5, 0.08);
    cap.rotation.x = 0.18;
    g.add(cap);
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 0.14), darkWood);
    ledge.position.set(0, 0.92, 0.1);
    g.add(ledge);
    [-0.3, 0.1, 0.35].forEach((x, i) => {
      const chalk = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.07, 6), std([0xffffff, 0xfde68a, 0xa7f3d0][i], 0.9));
      chalk.rotation.z = Math.PI / 2;
      chalk.position.set(x, 0.96, 0.1);
      g.add(chalk);
    });
    // foot blocks
    [-0.72, 0.72].forEach((x) => {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.4), darkWood);
      foot.position.set(x, 0.03, 0);
      g.add(foot);
    });
    scene.add(enableShadows(g));
  }

  /* ---------------- Bicycle with milk cans ---------------- */
  {
    const bike = new THREE.Group();
    const frameM = std(0x1f2937, 0.4, { metalness: 0.6 });
    const tyreM = std(0x111111, 0.9);
    const rimM = std(0xb8bec6, 0.3, { metalness: 0.9 });
    const wheel = (x) => {
      const w = new THREE.Group();
      w.add(new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.028, 8, 28), tyreM));
      w.add(new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.01, 6, 28), rimM));
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI;
        w.add(strut([Math.cos(a) * 0.33, Math.sin(a) * 0.33, 0], [-Math.cos(a) * 0.33, -Math.sin(a) * 0.33, 0], 0.004, rimM, 4));
      }
      w.position.set(x, 0.38, 0);
      return w;
    };
    bike.add(wheel(-0.62), wheel(0.62));
    bike.add(strut([-0.62, 0.38, 0], [-0.1, 0.4, 0], 0.016, frameM));
    bike.add(strut([-0.1, 0.4, 0], [0.12, 0.78, 0], 0.016, frameM));
    bike.add(strut([-0.62, 0.38, 0], [-0.2, 0.82, 0], 0.016, frameM));
    bike.add(strut([-0.2, 0.82, 0], [0.12, 0.78, 0], 0.016, frameM));
    bike.add(strut([0.12, 0.78, 0], [0.62, 0.38, 0], 0.016, frameM));
    bike.add(strut([0.12, 0.78, 0], [0.18, 0.92, 0], 0.016, frameM));
    bike.add(strut([0.18, 0.92, -0.2], [0.18, 0.92, 0.2], 0.014, frameM));
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, 0.1), std(0x2a2a2a, 0.7));
    seat.position.set(-0.22, 0.86, 0);
    bike.add(seat);
    const rack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 0.2), frameM);
    rack.position.set(-0.7, 0.66, 0);
    bike.add(rack);
    const canM = std(0xcfd4da, 0.3, { metalness: 0.9 });
    [-0.15, 0.15].forEach((z) => {
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.5, 14), canM);
      can.position.set(-0.78, 0.9, z);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.07, 14), canM);
      lid.position.set(-0.78, 1.17, z);
      bike.add(can, lid);
    });
    bike.position.set(-4.6, 0, 1.3);
    bike.rotation.y = 0.9;
    bike.rotation.z = 0.06;
    scene.add(enableShadows(bike));
  }

  /* ---------------- People ---------------- */
  const vendor = createPerson(
    { shirt: 0xf59e0b, pants: 0x334155, skin: 0xb9794a, apron: true, topi: true, gamchha: true, mustache: true, behavior: "vendor", glass: "L", phase: 0.4 },
    shared
  );
  vendor.group.position.set(-0.35, F, -0.1);
  scene.add(enableShadows(vendor.group));

  const helper = createPerson(
    { shirt: 0x16a34a, pants: 0x1f2937, skin: 0xc68642, apron: true, behavior: "vendor", phase: 1.8 },
    shared
  );
  helper.group.position.set(-2.85, 0, -0.35);
  scene.add(enableShadows(helper.group));

  const cust1 = createPerson({ shirt: 0x0284c7, pants: 0x1e293b, skin: 0xc68642, behavior: "sip", glass: "R", phase: 0 }, shared);
  const cust2 = createPerson({ shirt: 0xe5e7eb, pants: 0x334155, skin: 0xd99b72, hair: 0x2a2018, behavior: "sip", glass: "R", phase: 2.1 }, shared);
  const cust3 = createPerson({ shirt: 0x9f1239, pants: 0x3f3f46, skin: 0xa86b3c, behavior: "sip", glass: "R", phase: 4.0, mustache: true }, shared);
  [cust1, cust2, cust3].forEach((c) => scene.add(enableShadows(c.group)));

  // Live Customer Lifecycle: Walk to stall -> Wait & get chai -> Walk to bench -> Sit & sip -> Stand & walk away
  {
    const slots = [
      { person: cust1, offset: 0, spawn: [-3.4, 5.4], counter: [-0.4, 1.55], bench: [1.55, 2.18] },
      { person: cust2, offset: 7, spawn: [0.4, 6.0], counter: [0.25, 1.6], bench: [1.95, 2.3] },
      { person: cust3, offset: 14, spawn: [4.2, 5.2], counter: [0.9, 1.55], bench: [2.35, 2.42] }
    ];
    const lerp = (a, b, k) => a + (b - a) * k;
    updaters.push((t) => {
      helper.update(t);
      slots.forEach(({ person, offset, spawn, counter, bench }) => {
        const u = ((t + offset) % 21) / 21; // 21s cycle
        const g = person.group;
        if (u < 0.2) {
          // Walk in to counter
          const k = u / 0.2;
          g.position.set(lerp(spawn[0], counter[0], k), 0, lerp(spawn[1], counter[1], k));
          g.rotation.y = Math.atan2(counter[0] - spawn[0], counter[1] - spawn[1]);
          person.setMode("walk", false, t);
        } else if (u < 0.36) {
          // Wait at counter & receive chai
          g.position.set(counter[0], 0, counter[1]);
          g.rotation.y = Math.PI;
          const gotChai = u > 0.28;
          person.setMode("wait", gotChai, t);
        } else if (u < 0.48) {
          // Walk from counter to bench with chai
          const k = (u - 0.36) / 0.12;
          g.position.set(lerp(counter[0], bench[0], k), 0, lerp(counter[1], bench[1], k));
          g.rotation.y = Math.atan2(bench[0] - counter[0], bench[1] - counter[1]);
          person.setMode("walk", true, t);
        } else if (u < 0.82) {
          // Sit on bench & sip chai
          g.position.set(bench[0], -0.42, bench[1]);
          g.rotation.y = Math.PI - 0.3;
          person.setMode("sit", true, t);
        } else {
          // Stand up from bench & walk away
          const k = (u - 0.82) / 0.18;
          g.position.set(lerp(bench[0], spawn[0], k), 0, lerp(bench[1], spawn[1], k));
          g.rotation.y = Math.atan2(spawn[0] - bench[0], spawn[1] - bench[1]);
          person.setMode("walk", false, t);
        }
      });
    });
  }

  /* ---------------- Extra Stalls (Cold Drink & Samosa) + Park Chowk ---------------- */
  {
    const makeMiniSign = (title, sub, bg, fg) =>
      canvasTex(256, 96, (ctx, w, h) => {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = fg;
        ctx.lineWidth = 5;
        ctx.strokeRect(5, 5, w - 10, h - 10);
        ctx.fillStyle = fg;
        ctx.font = "900 26px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(title, w / 2, 42);
        ctx.font = "700 14px system-ui, sans-serif";
        ctx.fillStyle = "#ffffff";
        ctx.fillText(sub, w / 2, 72);
      });

    // 1) Cold Drink & Soda Stall
    const coldStall = new THREE.Group();
    const csBody = std(0x0369a1, 0.55);
    const csTrim = std(0x0284c7, 0.4);
    const csBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.95, 1.15), csBody);
    csBase.position.y = 0.475;
    coldStall.add(csBase);
    const csTop = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.08, 1.3), std(0xe2e8f0, 0.35, { metalness: 0.4 }));
    csTop.position.y = 0.99;
    coldStall.add(csTop);
    for (const px of [-1.2, 1.2]) {
      for (const pz of [-0.5, 0.5]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), csTrim);
        post.position.set(px, 1.25, pz);
        coldStall.add(post);
      }
    }
    const csRoof = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.1, 1.6), csTrim);
    csRoof.position.set(0, 2.4, 0.05);
    csRoof.rotation.x = 0.12;
    coldStall.add(csRoof);
    const csSign = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.55, 0.08),
      new THREE.MeshStandardMaterial({ map: makeMiniSign("COOL SODA", "COLD DRINKS • LASSI", "#082f49", "#38bdf8"), roughness: 0.4 })
    );
    csSign.position.set(0, 2.75, 0.65);
    coldStall.add(csSign);
    // Glass fridge & colorful soda bottles
    const fridge = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.1, 0.55), std(0xe0f2fe, 0.18, { transparent: true, opacity: 0.65 }));
    fridge.position.set(-0.7, 1.56, -0.2);
    coldStall.add(fridge);
    const bottleCols = [0xef4444, 0x22c55e, 0xf97316, 0x3b82f6, 0xfacc15];
    for (let b = 0; b < 5; b++) {
      const bot = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.24, 10), std(bottleCols[b], 0.25));
      bot.position.set(0.1 + b * 0.16, 1.15, 0.28);
      coldStall.add(bot);
    }
    const csLight = new THREE.PointLight(0x38bdf8, 1.6, 5.5);
    csLight.position.set(0, 2.15, 0.3);
    coldStall.add(csLight);

    const csVendor = createPerson({ shirt: 0x0ea5e9, pants: 0x1e293b, skin: 0xb9794a, topi: true, behavior: "vendor", glass: "L", phase: 1.2 }, shared);
    csVendor.group.position.set(0.1, 0, -0.35);
    coldStall.add(csVendor.group);
    const csCust1 = createPerson({ shirt: 0xf43f5e, pants: 0x334155, skin: 0xd99b72, behavior: "sip", glass: "R", phase: 0.5 }, shared);
    csCust1.group.position.set(-0.55, 0, 1.15);
    csCust1.group.rotation.y = Math.PI - 0.2;
    coldStall.add(csCust1.group);
    const csCust2 = createPerson({ shirt: 0x22c55e, pants: 0x1f2937, skin: 0xc68642, behavior: "idle", phase: 2.0 }, shared);
    csCust2.group.position.set(0.65, 0, 1.2);
    csCust2.group.rotation.y = Math.PI + 0.25;
    coldStall.add(csCust2.group);

    coldStall.position.set(-5.8, 0, 2.2);
    coldStall.rotation.y = 0.88;
    scene.add(enableShadows(coldStall));
    updaters.push((t) => {
      csVendor.update(t);
      csCust1.update(t);
      csCust2.update(t);
    });

    // 2) Garam Samosa & Snacks Stall
    const snackStall = new THREE.Group();
    const ssBody = std(0x9a3412, 0.65);
    const ssWood = std(0x78350f, 0.72);
    const ssBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.95, 1.15), ssBody);
    ssBase.position.y = 0.475;
    snackStall.add(ssBase);
    const ssTop = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.08, 1.3), ssWood);
    ssTop.position.y = 0.99;
    snackStall.add(ssTop);
    for (const px of [-1.2, 1.2]) {
      for (const pz of [-0.5, 0.5]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 0.1), ssWood);
        post.position.set(px, 1.25, pz);
        snackStall.add(post);
      }
    }
    const ssRoof = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.1, 1.6), std(0xd97706, 0.5));
    ssRoof.position.set(0, 2.4, 0.05);
    ssRoof.rotation.x = 0.12;
    snackStall.add(ssRoof);
    const ssSign = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.55, 0.08),
      new THREE.MeshStandardMaterial({ map: makeMiniSign("GARAM SAMOSA", "VADA PAV • KACHORI", "#431407", "#fbbf24"), roughness: 0.4 })
    );
    ssSign.position.set(0, 2.75, 0.65);
    snackStall.add(ssSign);
    // Glass display with samosas
    const caseGlass = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.45, 0.5), std(0xffffff, 0.15, { transparent: true, opacity: 0.4 }));
    caseGlass.position.set(0.45, 1.26, 0.25);
    snackStall.add(caseGlass);
    for (let s = 0; s < 5; s++) {
      const sam = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.14, 3), std(0xd97706, 0.78));
      sam.position.set(0.15 + s * 0.15, 1.12, 0.25);
      snackStall.add(sam);
    }
    const ssLight = new THREE.PointLight(0xffb74d, 1.8, 5.5);
    ssLight.position.set(0, 2.15, 0.3);
    snackStall.add(ssLight);

    const ssVendor = createPerson({ shirt: 0xfacc15, pants: 0x334155, skin: 0xa86b3c, apron: true, mustache: true, behavior: "vendor", phase: 2.3 }, shared);
    ssVendor.group.position.set(-0.1, 0, -0.35);
    snackStall.add(ssVendor.group);
    const ssCust1 = createPerson({ shirt: 0x8b5cf6, pants: 0x1e293b, skin: 0xc68642, behavior: "idle", phase: 1.1 }, shared);
    ssCust1.group.position.set(-0.45, 0, 1.15);
    ssCust1.group.rotation.y = Math.PI - 0.15;
    snackStall.add(ssCust1.group);
    const ssCust2 = createPerson({ shirt: 0xf97316, pants: 0x27272a, skin: 0xd99b72, behavior: "idle", phase: 3.1 }, shared);
    ssCust2.group.position.set(0.6, 0, 1.22);
    ssCust2.group.rotation.y = Math.PI + 0.3;
    snackStall.add(ssCust2.group);

    snackStall.position.set(5.6, 0, -2.0);
    snackStall.rotation.y = -0.92;
    scene.add(enableShadows(snackStall));
    updaters.push((t) => {
      ssVendor.update(t);
      ssCust1.update(t);
      ssCust2.update(t);
    });

    // 3) Park Benches & Chowk Fountain (lawns removed)
    const curbMat = std(0xd6d3d1, 0.85);
    const gardenSpots = [
      [-5.2, -5.6, 0.65],
      [4.2, 6.2, -0.55],
      [-5.8, 7.2, 0.45],
      [7.2, 3.2, -1.1]
    ];
    gardenSpots.forEach(([gx, gz, rot]) => {
      const pb = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.07, 0.45), std(0x78350f, 0.7));
      seat.position.y = 0.45;
      const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.36, 0.06), std(0x78350f, 0.7));
      back.position.set(0, 0.72, -0.2);
      pb.add(seat, back);
      for (const lx of [-0.62, 0.62]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.42), std(0x1f2937, 0.6));
        leg.position.set(lx, 0.225, 0);
        pb.add(leg);
      }
      pb.position.set(gx, 0, gz);
      pb.rotation.y = rot;
      scene.add(enableShadows(pb));
    });

    // Chowk Water Fountain
    const ftn = new THREE.Group();
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.6, 0.36, 28), curbMat);
    basin.position.y = 0.18;
    ftn.add(basin);
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(1.3, 1.3, 0.06, 28),
      std(0x0ea5e9, 0.12, { metalness: 0.25, emissive: 0x0369a1, emissiveIntensity: 0.35 })
    );
    water.position.y = 0.35;
    ftn.add(water);
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 0.95, 16), curbMat);
    pillar.position.y = 0.65;
    ftn.add(pillar);
    const upperBowl = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.28, 0.22, 20), curbMat);
    upperBowl.position.y = 1.15;
    ftn.add(upperBowl);
    const jet = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.55, 12),
      std(0xe0f2fe, 0.15, { transparent: true, opacity: 0.72, emissive: 0x38bdf8, emissiveIntensity: 0.4 })
    );
    jet.position.y = 1.5;
    ftn.add(jet);
    ftn.position.set(-0.2, 0, -5.8);
    scene.add(enableShadows(ftn));
    updaters.push((t) => {
      jet.scale.y = 0.88 + Math.sin(t * 6) * 0.16;
    });
  }

  // passers-by: plaza loop + sidewalk strollers
  const walkSpecs = [
    { o: { shirt: 0x15803d, pants: 0x1f2937, skin: 0xc68642, phase: 0 }, a: 0.4, dir: 1, r: 8.2 },
    { o: { shirt: 0xc2410c, pants: 0x27272a, skin: 0xa86b3c, phase: 1.2 }, a: 2.4, dir: -1, r: 8.2 },
    { o: { shirt: 0x6d28d9, pants: 0x3f3f46, skin: 0xd99b72, phase: 2.4 }, a: 4.4, dir: 1, r: 8.2 },
    { o: { shirt: 0xfacc15, pants: 0x334155, skin: 0xb9794a, phase: 3.1 }, a: 1.0, dir: 1, r: 23.9 },
    { o: { shirt: 0xe11d48, pants: 0x1f2937, skin: 0xc68642, phase: 0.7, hair: 0x2a2018 }, a: 3.3, dir: -1, r: 24.4 },
    { o: { shirt: 0x0ea5e9, pants: 0x3f3f46, skin: 0xa86b3c, phase: 1.9, mustache: true }, a: 5.2, dir: 1, r: 23.6 }
  ];
  const walkers = walkSpecs.map((s) => ({
    p: createPerson({ ...s.o, behavior: "walk" }, shared),
    a: s.a,
    dir: s.dir,
    r: s.r
  }));
  walkers.forEach((w) => scene.add(enableShadows(w.p.group)));

  /* ---------------- Vehicles on the ring road ---------------- */
  const wheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.18, 16);
  wheelGeo.rotateX(Math.PI / 2);
  const { makeAuto, makeCar } = makeVehicles(wheelGeo, lampGlowTex);
  const vehicles = [
    { obj: makeAuto(0xf6c90e), r: 14.7, a: 0.3, dir: 1, speed: 2.6 },
    { obj: makeCar(0xe5e7eb), r: 14.7, a: 1.8, dir: 1, speed: 2.6 },
    { obj: makeAuto(0x16a34a), r: 14.7, a: 3.4, dir: 1, speed: 2.6 },
    { obj: makeAuto(0xf6c90e), r: 14.7, a: 5.0, dir: 1, speed: 2.6 },
    { obj: makeCar(0xb91c1c), r: 17.7, a: 1.2, dir: -1, speed: 2.9 },
    { obj: makeAuto(0xf6c90e), r: 17.7, a: 2.6, dir: -1, speed: 2.9 },
    { obj: makeCar(0x1e3a8a), r: 17.7, a: 4.0, dir: -1, speed: 2.9 },
    { obj: makeAuto(0x2563eb), r: 17.7, a: 5.4, dir: -1, speed: 2.9 }
  ];
  vehicles.forEach((v) => scene.add(v.obj));

  // Straight-road traffic on the 4 outgoing city avenues
  {
    const aveVehicles = [
      { obj: makeCar(0x3b82f6), axis: "z", lane: 1.8, pos: 35, dir: 1, speed: 6.5, min: 21, max: 95 },
      { obj: makeAuto(0xf6c90e), axis: "z", lane: -1.8, pos: 75, dir: -1, speed: 5.5, min: 21, max: 95 },
      { obj: makeCar(0xe5e7eb), axis: "z", lane: -1.8, pos: -38, dir: -1, speed: 6.8, min: -95, max: -21 },
      { obj: makeAuto(0x16a34a), axis: "x", lane: 1.8, pos: 40, dir: 1, speed: 5.8, min: 21, max: 95 },
      { obj: makeCar(0xef4444), axis: "x", lane: -1.8, pos: -45, dir: -1, speed: 6.2, min: -95, max: -21 }
    ];
    aveVehicles.forEach((av) => {
      if (av.axis === "z") {
        av.obj.rotation.y = av.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
      } else {
        av.obj.rotation.y = av.dir > 0 ? 0 : Math.PI;
      }
      scene.add(av.obj);
    });
    updaters.push((_t, dt) => {
      aveVehicles.forEach((av) => {
        av.pos += av.dir * av.speed * dt;
        if (av.pos > av.max) av.pos = av.min;
        if (av.pos < av.min) av.pos = av.max;
        if (av.axis === "z") av.obj.position.set(av.lane, 0, av.pos);
        else av.obj.position.set(av.pos, 0, av.lane);
      });
    });
  }

  // Drive-in Customer: Drives car along avenue -> Parks beside plaza -> Walks to stall & drinks chai -> Drives away
  {
    const driveCar = makeCar(0x10b981);
    scene.add(driveCar);
    const driverCust = createPerson({ shirt: 0x0ea5e9, pants: 0x1e293b, skin: 0xc68642, glass: "R", phase: 1.4 }, shared);
    scene.add(enableShadows(driverCust.group));
    const lerp = (a, b, k) => a + (b - a) * k;
    const ease = (k) => k * k * (3 - 2 * k);

    updaters.push((t) => {
      const u = (t % 48) / 48; // 48s relaxed cycle
      if (u < 0.22) {
        // Drive in slowly on South avenue toward circle
        const k = ease(u / 0.22);
        driveCar.position.set(-1.8, 0, lerp(52, 16.5, k));
        driveCar.rotation.y = Math.PI / 2;
        driverCust.group.visible = false;
      } else if (u < 0.30) {
        // Smoothly slow down & park beside plaza
        const k = ease((u - 0.22) / 0.08);
        driveCar.position.set(lerp(-1.8, 3.8, k), 0, lerp(16.5, 11.4, k));
        driveCar.rotation.y = lerp(Math.PI / 2, 0.2, k);
        driverCust.group.visible = false;
      } else if (u < 0.35) {
        // Calmly step out & stand beside car door
        driveCar.position.set(3.8, 0, 11.4);
        driveCar.rotation.y = 0.2;
        driverCust.group.visible = true;
        driverCust.group.position.set(3.8, 0, 10.5);
        driverCust.group.rotation.y = Math.PI;
        driverCust.setMode("wait", false, t);
      } else if (u < 0.46) {
        // Walk calmly to chai stall
        driveCar.position.set(3.8, 0, 11.4);
        driveCar.rotation.y = 0.2;
        const k = (u - 0.35) / 0.11;
        driverCust.group.visible = true;
        driverCust.group.position.set(lerp(3.8, 0.85, k), 0, lerp(10.5, 1.85, k));
        driverCust.group.rotation.y = Math.atan2(0.85 - 3.8, 1.85 - 10.5);
        driverCust.setMode("walk", false, t);
      } else if (u < 0.74) {
        // Relaxedly drink chai at the stall
        driveCar.position.set(3.8, 0, 11.4);
        driveCar.rotation.y = 0.2;
        driverCust.group.visible = true;
        driverCust.group.position.set(0.85, 0, 1.85);
        driverCust.group.rotation.y = Math.PI;
        driverCust.setMode("wait", u > 0.52, t);
      } else if (u < 0.84) {
        // Walk calmly back to parked car
        driveCar.position.set(3.8, 0, 11.4);
        driveCar.rotation.y = 0.2;
        const k = (u - 0.74) / 0.1;
        driverCust.group.visible = true;
        driverCust.group.position.set(lerp(0.85, 3.8, k), 0, lerp(1.85, 10.5, k));
        driverCust.group.rotation.y = Math.atan2(3.8 - 0.85, 10.5 - 1.85);
        driverCust.setMode("walk", false, t);
      } else if (u < 0.87) {
        // Brief pause before getting into car
        driveCar.position.set(3.8, 0, 11.4);
        driveCar.rotation.y = 0.2;
        driverCust.group.visible = true;
        driverCust.group.position.set(3.8, 0, 10.5);
        driverCust.group.rotation.y = 0;
        driverCust.setMode("wait", false, t);
      } else if (u < 0.92) {
        // Pull out gently from parking onto South avenue
        const k = ease((u - 0.87) / 0.05);
        driveCar.position.set(lerp(3.8, 1.8, k), 0, lerp(11.4, 16.5, k));
        driveCar.rotation.y = lerp(0.2, -Math.PI / 2, k);
        driverCust.group.visible = false;
      } else {
        // Drive away smoothly along South avenue
        const k = ease((u - 0.92) / 0.08);
        driveCar.position.set(1.8, 0, lerp(16.5, 56, k));
        driveCar.rotation.y = -Math.PI / 2;
        driverCust.group.visible = false;
      }
    });
  }

  /* ---------------- Birds ---------------- */
  const birds = [];
  {
    const wingGeo = new THREE.PlaneGeometry(0.55, 0.14);
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x1a1218, side: THREE.DoubleSide });
    for (let i = 0; i < 8; i++) {
      const g = new THREE.Group();
      const wl = new THREE.Mesh(wingGeo, birdMat);
      wl.position.x = -0.27;
      const wr = new THREE.Mesh(wingGeo, birdMat);
      wr.position.x = 0.27;
      const lp = new THREE.Group();
      lp.add(wl);
      const rp = new THREE.Group();
      rp.add(wr);
      g.add(lp, rp);
      scene.add(g);
      birds.push({ g, lp, rp, a: rng() * 6.28, r: 24 + rng() * 22, h: 26 + rng() * 14, s: 0.08 + rng() * 0.05, ph: rng() * 6 });
    }
  }

  /* ---------------- Steam ---------------- */
  const steamTex = createSteamTexture();
  const steamParticles = [];
  const steamSources = [
    { x: -1.1, y: TOP + 0.55, z: 0.62, n: 10, spread: 0.18 },
    { x: -0.78, y: TOP + 0.62, z: 0.62, n: 6, spread: 0.07 }
  ];
  steamSources.forEach((src) => {
    for (let i = 0; i < src.n; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTex, transparent: true, opacity: 0, depthWrite: false }));
      sp.userData = { phase: i / src.n, speed: 0.3 + rng() * 0.2, angle: rng() * Math.PI * 2, src };
      stall.add(sp);
      steamParticles.push(sp);
    }
  });

  /* ---------------- Per-frame update ---------------- */
  const update = (t, dt, reduced) => {
    if (reduced) {
      // still render a static, gently lit world
      return;
    }
    updaters.forEach((u) => u(t, dt));

    vendor.update(t);

    walkers.forEach((w) => {
      w.a += w.dir * dt * (0.62 / w.r);
      w.p.group.position.set(Math.cos(w.a) * w.r, 0, Math.sin(w.a) * w.r);
      w.p.group.rotation.y = w.dir > 0 ? -w.a : Math.PI - w.a;
      w.p.update(t * 1.0);
      w.p.group.position.y = Math.abs(Math.sin(t * 4 + w.p.group.id)) * 0.012;
    });

    vehicles.forEach((v) => {
      v.a += (v.dir * v.speed * dt) / v.r;
      v.obj.position.set(Math.cos(v.a) * v.r, 0, Math.sin(v.a) * v.r);
      v.obj.rotation.y = v.dir > 0 ? -(v.a + Math.PI / 2) : Math.PI / 2 - v.a;
    });

    birds.forEach((b) => {
      b.a += b.s * dt;
      b.g.position.set(Math.cos(b.a) * b.r, b.h + Math.sin(t * 0.5 + b.ph) * 1.2, Math.sin(b.a) * b.r);
      b.g.rotation.y = -b.a - Math.PI / 2 + Math.PI;
      const f = Math.sin(t * 7 + b.ph) * 0.55;
      b.lp.rotation.z = f;
      b.rp.rotation.z = -f;
    });

    for (const s of steamParticles) {
      const d = s.userData;
      d.phase = (d.phase + dt * d.speed) % 1;
      const p = d.phase;
      s.position.set(
        d.src.x + Math.cos(d.angle + t) * p * d.src.spread,
        d.src.y + p * 0.95,
        d.src.z + Math.sin(d.angle + t) * p * d.src.spread
      );
      const sc = 0.26 + p * 0.55;
      s.scale.set(sc, sc, 1);
      s.material.opacity = Math.sin(p * Math.PI) * 0.4;
    }
  };

  const dispose = () => {
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      mats.forEach((m) => {
        Object.keys(m).forEach((k) => {
          if (m[k] && m[k].isTexture) m[k].dispose();
        });
        m.dispose();
      });
    });
  };

  return { scene, update, dispose };
}

/* ------------------------------------------------------------------ */
/*  React component (props / data flow unchanged)                      */
/* ------------------------------------------------------------------ */

const PRESET_BUTTONS = [
  { id: "stall", en: "Full Stall", gu: "આખો સ્ટોલ" },
  { id: "patiyu", en: "Tally Board", gu: "હિસાબ બોર્ડ" },
  { id: "aerial", en: "Aerial", gu: "ઉપરથી" },
  { id: "city", en: "City View", gu: "શહેર" }
];

const getFullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;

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
      drawSignboardCanvas(signboardCanvasRef.current, vendorName, officeName);
      signboardTexRef.current.needsUpdate = true;
    }
  }, [vendorName, officeName]);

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
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  const selectPreset = (key) => {
    setActivePreset(key);
    presetKeyRef.current = key;
    flightRef.current = CAMERA_PRESETS[key];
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
    const usePost = false; // direct WebGL rendering for smooth 60fps on all PCs & mobile devices
    const dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.25 : 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LOOK.exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    renderer.domElement.style.touchAction = "none";

    const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy?.() || 1);

    // data-driven textures (same logic as before)
    const P = latestRef.current;
    const signCanvas = document.createElement("canvas");
    signCanvas.width = 768;
    signCanvas.height = 192;
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    signTex.anisotropy = aniso;
    drawSignboardCanvas(signCanvas, P.vendorName, P.officeName, () => {
      signTex.needsUpdate = true;
    });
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
    menuCanvasRef.current = menuCanvas;
    menuTexRef.current = menuTex;

    // web fonts may load after first paint → redraw canvases once they are ready
    let fontsCancelled = false;
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (fontsCancelled) return;
        const L = latestRef.current;
        drawSignboardCanvas(signCanvas, L.vendorName, L.officeName);
        drawPatiyuCanvas(patiyuCanvas, L);
        drawMenuCanvas(menuCanvas, L);
        signTex.needsUpdate = true;
        patiyuTex.needsUpdate = true;
        menuTex.needsUpdate = true;
      });
    }

    const world = buildStallWorld({ signTex, patiyuTex, menuTex, aniso, mobile: coarse });
    const { scene } = world;

    // image-based lighting baked from the actual dusk sky → believable metal, glass & glaze reflections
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
    camera.position.set(11, 6.5, 17); // intro: fly in to the stall
    flightRef.current = CAMERA_PRESETS.stall;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.8, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.rotateSpeed = 0.7;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.8;
    controls.minDistance = 1.2;
    controls.maxDistance = 34;
    controls.minPolarAngle = 0.05;
    controls.maxPolarAngle = Math.PI - 0.05;
    controls.autoRotateSpeed = 0.55;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

    let resumeAutoAt = performance.now() + 5000;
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

    /* double-tap / double-click anywhere → fly in and inspect that spot */
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let downPt = { x: 0, y: 0 };
    let lastTap = { t: 0, x: 0, y: 0 };
    const focusAt = (clientX, clientY) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(scene.children, true).find((h) => {
        if (!h.object.isMesh || h.object.userData.noPick || h.distance > 80) return false;
        const m = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
        return !(m && m.transparent);
      });
      if (!hit) return;
      const dir = camera.position.clone().sub(hit.point).normalize();
      const dist = THREE.MathUtils.clamp(camera.position.distanceTo(hit.point) * 0.45, 1.8, 6);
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

    /* post-processing: MSAA + bloom (lamps, windows, sun glow) — skipped on phones */
    let composer = null;
    let bloomPass = null;
    if (usePost) {
      try {
        const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
        composer = new EffectComposer(renderer, rt);
        composer.setPixelRatio(dpr);
        composer.setSize(width, height);
        composer.addPass(new RenderPass(scene, camera));
        bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), LOOK.bloomStrength, LOOK.bloomRadius, LOOK.bloomThreshold);
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
      } catch {
        composer = null;
      }
    }

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          if (composer) composer.setSize(w, h);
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

      controls.autoRotate =
        !prefersReducedMotion &&
        autoRotateRef.current &&
        !flightRef.current &&
        presetKeyRef.current !== "city" &&
        performance.now() > resumeAutoAt;
      controls.update();

      // keep the viewer inside the plaza / street and above the ground
      const tg = controls.target;
      const tr = Math.hypot(tg.x, tg.z);
      if (tr > 22) {
        tg.x *= 22 / tr;
        tg.z *= 22 / tr;
      }
      tg.y = THREE.MathUtils.clamp(tg.y, 0.2, 18);
      const cr = Math.hypot(camera.position.x, camera.position.z);
      if (cr > 27.5) {
        camera.position.x *= 27.5 / cr;
        camera.position.z *= 27.5 / cr;
      }
      if (camera.position.y < 0.45) camera.position.y = 0.45;

      world.update(t, dt, prefersReducedMotion);
      if (composer) composer.render(dt);
      else renderer.render(scene, camera);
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
      if (bloomPass) bloomPass.dispose();
      if (composer) composer.dispose();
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
              {lang === "en" ? "3D CITY TEA STALL • SHOWCASE" : "3D ચા સ્ટોલ • શોકેસ"}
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
          className={`pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-36 sm:bottom-32 max-w-[92%] px-3.5 py-2 rounded-2xl bg-stone-950/75 backdrop-blur-md border border-amber-500/25 text-[11px] sm:text-xs font-semibold text-amber-100/90 text-center shadow-lg transition-opacity duration-700 ${
            hintVisible ? "opacity-100" : "opacity-0"
          }`}
        >
          {lang === "en"
            ? "Drag to rotate • Scroll / pinch to zoom • Right-drag or two fingers to move • Double-tap to focus"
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
                className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                  activePreset === p.id ? "bg-amber-500 text-stone-950 shadow-md" : "text-amber-100/85 hover:bg-white/10"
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
