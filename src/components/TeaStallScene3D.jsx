import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Camera, Coffee, Edit3, Eye, Maximize2, RotateCcw, X } from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Small helpers                                                      */
/* ------------------------------------------------------------------ */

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

/** Building facade: colour map + matching emissive map (lit windows at dusk) */
function windowTextures(wallHex, rng, aniso = 1) {
  const wr = (wallHex >> 16) & 255;
  const wg = (wallHex >> 8) & 255;
  const wb = wallHex & 255;
  const CELL = 64;
  const N = 4;
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const roll = rng();
    cells.push({
      lit: rng() < 0.5,
      balcony: rng() < 0.3,
      ac: rng() < 0.25,
      tint: roll < 0.7 ? "#ffc66b" : roll < 0.85 ? "#bcd6ff" : "#ff9b4a"
    });
  }

  const map = canvasTex(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = `rgb(${wr},${wg},${wb})`;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1800; i++) {
        ctx.fillStyle = `rgba(0,0,0,${rng() * 0.05})`;
        ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 2, 1 + rng() * 3);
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
    },
    { repeat: [1, 1], aniso }
  );

  const emissive = canvasTex(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      cells.forEach((c, idx) => {
        if (!c.lit) return;
        const x = (idx % N) * CELL + 13;
        const y = (((idx / N) | 0) * CELL) + 12;
        const g = ctx.createLinearGradient(0, y, 0, y + 38);
        g.addColorStop(0, c.tint);
        g.addColorStop(1, "#7a3d0c");
        ctx.fillStyle = g;
        ctx.fillRect(x, y, 38, 38);
        ctx.fillStyle = "#000";
        ctx.fillRect(x + 18, y, 2, 38);
        ctx.fillRect(x, y + 18, 38, 2);
      });
    },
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
    g.addColorStop(0.0, "#0e1535");
    g.addColorStop(0.18, "#1d2a5c");
    g.addColorStop(0.34, "#4b3f7a");
    g.addColorStop(0.43, "#9a5a85");
    g.addColorStop(0.475, "#e7806a");
    g.addColorStop(0.5, "#ffb066");
    g.addColorStop(0.52, "#f2b27d");
    g.addColorStop(1.0, "#c9906e");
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

function drawSignboardCanvas(canvas, vendorName, officeName) {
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

  ctx.fillStyle = "#fef3c7";
  ctx.textAlign = "center";
  ctx.font = "bold 54px Outfit, sans-serif";
  const title = (vendorName || "Chai Stall").slice(0, 26);
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  ctx.fillText(`☕ ${title}`, w / 2, 92);

  ctx.fillStyle = "#fcd34d";
  ctx.font = "600 28px Outfit, sans-serif";
  const sub = (officeName || "City Tea Counter").slice(0, 34);
  ctx.fillText(sub, w / 2, 142);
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
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.62, 4, 10), pantsM);
    leg.position.y = -0.4;
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.09, 0.29), shoeM);
    shoe.position.set(0, -0.86, 0.06);
    p.add(leg, shoe);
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
    } else if (behavior === "sit") {
      legL.rotation.x = -1.35;
      legR.rotation.x = -1.35;
      const sipping = Math.max(0, Math.sin(t * 0.65 + phase));
      if (glassArm) {
        glassArm.sh.rotation.x = -0.85 - sipping * 0.25;
        glassArm.el.rotation.x = -1.55 - sipping * 0.45;
      }
      head.rotation.y = Math.sin(t * 0.7 + phase) * 0.22;
      head.rotation.x = -sipping * 0.1;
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

  return { group: g, head, update };
}

/* ------------------------------------------------------------------ */
/*  Vehicles                                                           */
/* ------------------------------------------------------------------ */

function makeVehicles(wheelGeo) {
  const tyre = std(0x111111, 0.9);
  const hub = std(0x9aa0a6, 0.4, { metalness: 0.8 });
  const lampOn = new THREE.MeshStandardMaterial({ color: 0xfff2c4, emissive: 0xffe6a0, emissiveIntensity: 2.2 });
  const lampRed = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff1a10, emissiveIntensity: 1.8 });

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
  city: { pos: [1.2, 2.4, 6.2], target: [-2, 11, -40] }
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

  const fogColor = 0xd8a083;
  scene.background = new THREE.Color(fogColor);
  scene.fog = new THREE.FogExp2(fogColor, 0.0078);

  /* ---------------- Sky dome ---------------- */
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(500, 32, 24),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false })
  );
  sky.renderOrder = -10;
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
  scene.add(sunHalo, sunCore);

  // stars
  {
    const n = 280;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const az = rng() * Math.PI * 2;
      const el = 0.35 + rng() * 1.1;
      pos[i * 3] = Math.cos(az) * Math.cos(el) * 480;
      pos[i * 3 + 1] = Math.sin(el) * 480;
      pos[i * 3 + 2] = Math.sin(az) * Math.cos(el) * 480;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    scene.add(
      new THREE.Points(
        geo,
        new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.55, fog: false, depthWrite: false, toneMapped: false })
      )
    );
  }

  // clouds
  const cloudGroup = new THREE.Group();
  scene.add(cloudGroup);
  {
    const ct = cloudTexture(rng);
    for (let i = 0; i < 10; i++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: ct,
          color: i % 2 ? 0xffb89a : 0xe9a5b5,
          transparent: true,
          opacity: 0.55 + rng() * 0.25,
          depthWrite: false,
          fog: false,
          toneMapped: false
        })
      );
      const az = rng() * Math.PI * 2;
      const el = 0.1 + rng() * 0.38;
      sp.position.set(Math.cos(az) * Math.cos(el) * 400, Math.sin(el) * 400, Math.sin(az) * Math.cos(el) * 400);
      sp.scale.set(190 + rng() * 120, 70 + rng() * 40, 1);
      cloudGroup.add(sp);
    }
  }
  updaters.push((t, dt) => {
    cloudGroup.rotation.y += dt * 0.0025;
  });

  /* ---------------- Lights ---------------- */
  scene.add(new THREE.HemisphereLight(0xffc9a0, 0x3d2f45, 0.75));

  const sun = new THREE.DirectionalLight(0xffa860, 2.6);
  sun.position.set(-10, 5.5, -12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  sun.shadow.camera.left = -9;
  sun.shadow.camera.right = 9;
  sun.shadow.camera.top = 9;
  sun.shadow.camera.bottom = -9;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 45;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const fill = new THREE.DirectionalLight(0xffd2a0, 1.1);
  fill.position.set(5, 6, 11);
  scene.add(fill);

  const coolRim = new THREE.DirectionalLight(0x8aa4ff, 0.45);
  coolRim.position.set(10, 4, -3);
  scene.add(coolRim);

  const bulbLight = new THREE.PointLight(0xffb45e, 14, 8, 2);
  bulbLight.position.set(0, 2.6, 0.8);
  scene.add(bulbLight);

  const innerLight = new THREE.PointLight(0xffa94d, 5, 5, 2);
  innerLight.position.set(0, 2.3, -0.4);
  scene.add(innerLight);

  const flameLight = new THREE.PointLight(0x7cc0ff, 1.4, 2.6, 2);
  flameLight.position.set(-0.8, 1.35, 0.62);
  scene.add(flameLight);

  const patiyuLight = new THREE.PointLight(0xfff0a0, 6, 5, 2);
  patiyuLight.position.set(2.35, 2.7, 1.4);
  scene.add(patiyuLight);

  updaters.push((t) => {
    bulbLight.intensity = 14 + Math.sin(t * 9) * 0.25 + Math.sin(t * 23) * 0.15;
    flameLight.intensity = 1.4 + Math.sin(t * 14) * 0.25;
  });

  /* ---------------- Ground: natural street-side footpath + straight road ---------------- */
  const paver = paverTexture(rng, aniso);
  const footpathMat = std(0xffffff, 0.92, { map: paver, bumpMap: paver, bumpScale: 0.5 });
  const footpath = new THREE.Mesh(new THREE.BoxGeometry(26, 0.16, 11), footpathMat);
  footpath.position.set(0, -0.08, -1.2);
  footpath.receiveShadow = true;
  scene.add(footpath);

  // Granite street curb along front edge of footpath (z = 4.3)
  const curb = new THREE.Mesh(new THREE.BoxGeometry(26, 0.18, 0.24), std(0x9a9187, 0.88));
  curb.position.set(0, -0.08, 4.35);
  curb.receiveShadow = true;
  curb.castShadow = true;
  scene.add(curb);

  // Straight neighborhood asphalt road in front of the stall
  const roadMat = std(0xffffff, 0.95, { map: asphaltTexture(rng, aniso) });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(52, 8.5), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, -0.15, 8.6);
  road.receiveShadow = true;
  scene.add(road);

  // Subtle dashed center lane markings on straight road
  const paint = new THREE.MeshStandardMaterial({ color: 0xf3efe0, roughness: 0.8 });
  {
    const count = 18;
    const dashes = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.01, 0.12), paint, count);
    for (let i = 0; i < count; i++) {
      tmp.position.set(-24 + i * 2.8, -0.14, 8.6);
      tmp.rotation.set(0, 0, 0);
      tmp.updateMatrix();
      dashes.setMatrixAt(i, tmp.matrix);
    }
    scene.add(dashes);
  }

  // Opposite footpath across the street
  const farSidewalk = new THREE.Mesh(new THREE.BoxGeometry(52, 0.16, 12), std(0x6e665e, 0.95));
  farSidewalk.position.set(0, -0.08, 18.8);
  farSidewalk.receiveShadow = true;
  scene.add(farSidewalk);

  // Warm plastered office compound wall behind the tea stall (authentic tapri backdrop)
  const wallMat = std(0xd9c7ad, 0.92);
  const wallTrimMat = std(0x8c5a3c, 0.85);
  const compoundWall = new THREE.Mesh(new THREE.BoxGeometry(22, 2.35, 0.35), wallMat);
  compoundWall.position.set(0, 1.175, -3.1);
  compoundWall.receiveShadow = true;
  compoundWall.castShadow = true;
  scene.add(compoundWall);

  const compoundWallCoping = new THREE.Mesh(new THREE.BoxGeometry(22.2, 0.12, 0.45), wallTrimMat);
  compoundWallCoping.position.set(0, 2.38, -3.1);
  compoundWallCoping.castShadow = true;
  scene.add(compoundWallCoping);

  const groundFar = new THREE.Mesh(new THREE.CircleGeometry(260, 48), std(0x3b4d2b, 1));
  groundFar.rotation.x = -Math.PI / 2;
  groundFar.position.y = -0.17;
  scene.add(groundFar);

  /* ---------------- Nature + Semi-Urban Town ("Gaam + City") Background ---------------- */
  // Rolling green hills in the distance (nature)
  const hillGeo = new THREE.SphereGeometry(1, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.5);
  const hillMats = [std(0x3a5a2c, 0.95), std(0x476b34, 0.95), std(0x2f4b24, 0.95)];
  [
    [-45, -48, 36, 11, 22],
    [15, -56, 44, 14, 24],
    [65, -44, 34, 10, 20],
    [-65, 38, 38, 12, 24],
    [55, 45, 42, 13, 24]
  ].forEach(([hx, hz, sx, sy, sz], i) => {
    const hill = new THREE.Mesh(hillGeo, hillMats[i % hillMats.length]);
    hill.position.set(hx, -0.2, hz);
    hill.scale.set(sx, sy, sz);
    scene.add(hill);
  });

  // Low-rise town shops & village houses (Gaam + City blend, no suffocating skyscraper ring)
  const palette = [0xe9dcc0, 0xcf8e6b, 0xb9c7cc, 0xe6aaa4, 0xe8bd55, 0x93b8a4];
  const roofMat = std(0x8b4513, 0.9);
  const buildingMats = palette.map((c) => {
    const { map, emissive } = windowTextures(c, rng, aniso);
    const m = new THREE.MeshStandardMaterial({
      map,
      emissiveMap: emissive,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.85
    });
    return [m, m, roofMat, roofMat, m, m];
  });

  const signSpecs = [
    ["HOTEL SUNRISE", "#16213e", "#ffd166"],
    ["MEDICAL", "#0b3d2e", "#7dffb2"],
    ["SWEETS & FARSAN", "#4a0e2e", "#ff9ecf"],
    ["BAKERY", "#3a1c0a", "#ffbf69"],
    ["સાડી હાઉસ", "#2b1055", "#ffa8ff"],
    ["MOBILE HUB", "#0a2a4a", "#7fd1ff"]
  ];
  const signMats = signSpecs.map(([t, bg, fg]) => new THREE.MeshBasicMaterial({ map: shopSignTexture(t, bg, fg, aniso) }));

  // Row of charming 1-3 story town buildings across the street & behind the compound wall
  const townSpecs = [
    { x: -16, z: 22, w: 8, h: 6.5, d: 6, rot: Math.PI, sign: 0 },
    { x: -5, z: 23, w: 7, h: 9, d: 6, rot: Math.PI, sign: 1 },
    { x: 6, z: 22.5, w: 8, h: 6, d: 6, rot: Math.PI, sign: 2 },
    { x: 17, z: 23.5, w: 7.5, h: 8.5, d: 6, rot: Math.PI, sign: 3 },
    { x: -18, z: -15, w: 9, h: 7.5, d: 7, rot: 0, sign: 4 },
    { x: 16, z: -16, w: 8.5, h: 9.5, d: 7, rot: 0, sign: 5 }
  ];
  townSpecs.forEach((sp) => {
    const b = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sp.w, sp.h, sp.d), buildingMats[sp.sign % buildingMats.length]);
    mesh.position.y = sp.h / 2 - 0.1;
    b.add(mesh);

    // Pitched terracotta-style roof on shorter village/town houses
    if (sp.h < 7) {
      const pitched = new THREE.Mesh(new THREE.ConeGeometry(sp.w * 0.65, 2.2, 4), roofMat);
      pitched.rotation.y = Math.PI / 4;
      pitched.position.y = sp.h + 0.95;
      b.add(pitched);
    }

    const sg = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(sp.w - 1.2, 4.8), 1.15), signMats[sp.sign % signMats.length]);
    sg.position.set(0, 3.0, sp.d / 2 + 0.06);
    b.add(sg);

    b.position.set(sp.x, 0, sp.z);
    b.rotation.y = sp.rot;
    scene.add(b);
  });

  /* ---------------- Street furniture ---------------- */
  const poleMat = std(0x2a2a2e, 0.6, { metalness: 0.5 });
  const lampBulbMat = new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffc27a, emissiveIntensity: 3 });
  const lampGlowTex = glowTexture([
    [0, "rgba(255,214,150,0.9)"],
    [0.35, "rgba(255,170,90,0.35)"],
    [1, "rgba(255,150,70,0)"]
  ]);
  const lampTops = [];
  const makeLamp = (x, z, rot = 0, real = false) => {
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
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: lampGlowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85 })
    );
    glow.position.set(0.8, 4.2, 0);
    glow.scale.set(2.8, 2.8, 1);
    g.add(pole, base, arm, head, bulb, glow);
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    scene.add(enableShadows(g, true, false));
    if (real) {
      const pl = new THREE.PointLight(0xffc27a, 18, 12, 2);
      pl.position.set(Math.cos(rot) * 0.8 + x, 4.1, z - Math.sin(rot) * 0.8);
      scene.add(pl);
    }
    lampTops.push(new THREE.Vector3(x + Math.cos(rot) * 0.05, 4.3, z - Math.sin(rot) * 0.05));
    return g;
  };
  makeLamp(-8.2, 3.85, -Math.PI / 2, true);
  makeLamp(8.4, 3.85, -Math.PI / 2, true);

  /* ---------------- Neighboring Street Stalls (Street-View Context) ---------------- */
  const makeSideStall = ({ x, z, canopyColor, signText, signBg, signFg, accentColor }) => {
    const g = new THREE.Group();
    const wMat = std(0x6b3e21, 0.82);
    const frameMat = std(0x2d241e, 0.7);

    // Base & Counter
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.95, 1.15), wMat);
    base.position.y = 0.475;
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.08, 1.28), std(0xd6d3d1, 0.4, { metalness: 0.3 }));
    top.position.y = 0.99;
    g.add(base, top);

    // Posts
    [
      [-1.18, 1.35, -0.52],
      [1.18, 1.35, -0.52],
      [-1.18, 1.35, 0.52],
      [1.18, 1.35, 0.52]
    ].forEach(([px, py, pz]) => {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.7, 0.08), frameMat);
      post.position.set(px, py, pz);
      g.add(post);
    });

    // Canopy
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.1, 1.55), std(canopyColor, 0.75));
    canopy.position.set(0, 2.72, 0.05);
    canopy.rotation.x = 0.08;
    g.add(canopy);

    // Signboard
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.35, 0.55),
      new THREE.MeshBasicMaterial({ map: shopSignTexture(signText, signBg, signFg, aniso) })
    );
    sign.position.set(0, 2.98, 0.62);
    g.add(sign);

    // Display glass box / jars on counter
    const glassBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.42, 0.48),
      new THREE.MeshStandardMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.35, roughness: 0.1 })
    );
    glassBox.position.set(-0.45, 1.24, 0.1);
    g.add(glassBox);

    // Accent snacks / jars inside
    for (let i = 0; i < 4; i++) {
      const item = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), std(accentColor, 0.55));
      item.position.set(-0.72 + i * 0.18, 1.12, 0.1);
      g.add(item);
    }

    // Hanging warm bulb
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), lampBulbMat);
    bulb.position.set(0, 2.52, 0.35);
    g.add(bulb);

    g.position.set(x, 0, z);
    scene.add(enableShadows(g, true, true));
  };

  makeSideStall({
    x: -5.3,
    z: -0.35,
    canopyColor: 0x15803d,
    signText: "GARAM SAMOSA & FARSAN",
    signBg: "#14532d",
    signFg: "#fde047",
    accentColor: 0xd97706
  });

  makeSideStall({
    x: 5.6,
    z: -0.35,
    canopyColor: 0x0369a1,
    signText: "COLD DRINKS & SNACKS",
    signBg: "#0c4a6e",
    signFg: "#bae6fd",
    accentColor: 0xef4444
  });

  /* bunting removed for clean street view */

  /* ================================================================ */
  /*  THE TEA STALL ("TAPRI")                                          */
  /* ================================================================ */
  const stall = new THREE.Group();
  scene.add(stall);

  const woodTex = woodTexture(rng, [122, 74, 40], aniso);
  woodTex.repeat.set(2, 1);
  const woodMat = std(0xffffff, 0.8, { map: woodTex });
  const darkWood = std(0x3a1f10, 0.85);
  const steel = std(0xdfe4ea, 0.28, { metalness: 0.9 });
  const darkSteel = std(0x9aa1a8, 0.4, { metalness: 0.85 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.28,
    roughness: 0.04,
    metalness: 0,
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
  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.06, 2.2), std(0xffffff, 0.6, { map: roofTex, metalness: 0.35 }));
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

  // marigold garlands
  {
    const beadGeo = new THREE.SphereGeometry(0.052, 8, 6);
    const count = 3 * 34;
    const garland = new THREE.InstancedMesh(beadGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), count);
    const col = new THREE.Color();
    const x0 = -1.95;
    const sw = 3.9 / 3;
    let k = 0;
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < 34; i++) {
        const t = i / 33;
        tmp.position.set(x0 + s * sw + t * sw, 2.2 - Math.sin(t * Math.PI) * 0.2 - 0.06, 1.88);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.setScalar(0.9 + rng() * 0.3);
        tmp.updateMatrix();
        garland.setMatrixAt(k, tmp.matrix);
        garland.setColorAt(k, col.setHex(rng() < 0.68 ? 0xff8a00 : 0xffc400));
        k++;
      }
    }
    tmp.scale.setScalar(1);
    stall.add(garland);
  }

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

  // stove, burner, flames
  const stove = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.52), darkSteel);
  stove.position.set(-0.8, TOP + 0.04, 0.62);
  stall.add(stove);
  const flameMat = new THREE.MeshBasicMaterial({ color: 0x5ab4ff });
  const flameTipMat = new THREE.MeshBasicMaterial({ color: 0xffa733 });
  const flames = [];
  [-1.1, -0.45].forEach((fx) => {
    const trivet = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.012, 6, 20), darkSteel);
    trivet.rotation.x = Math.PI / 2;
    trivet.position.set(fx, TOP + 0.2, 0.62);
    stall.add(trivet);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.1, 6), i % 3 === 0 ? flameTipMat : flameMat);
      cone.position.set(fx + Math.cos(a) * 0.12, TOP + 0.13, 0.62 + Math.sin(a) * 0.12);
      stall.add(cone);
      flames.push({ cone, phase: rng() * 6 });
    }
  });
  updaters.push((t) => {
    flames.forEach((f) => {
      f.cone.scale.y = 0.8 + Math.sin(t * 16 + f.phase) * 0.28;
    });
  });

  // big chai pot (tapeli)
  const sootMat = std(0x8a8f96, 0.4, { metalness: 0.9 });
  const potPts = [
    [0, 0],
    [0.28, 0],
    [0.31, 0.03],
    [0.37, 0.28],
    [0.39, 0.34],
    [0.35, 0.34],
    [0.33, 0.3],
    [0.3, 0.06],
    [0, 0.06]
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const pot = new THREE.Mesh(new THREE.LatheGeometry(potPts, 36), sootMat);
  pot.position.set(-1.1, TOP + 0.24, 0.62);
  stall.add(pot);
  const potChai = new THREE.Mesh(new THREE.CircleGeometry(0.33, 28), std(0xb86a2a, 0.2, { emissive: 0x2a1004 }));
  potChai.rotation.x = -Math.PI / 2;
  potChai.position.set(-1.1, TOP + 0.24 + 0.27, 0.62);
  stall.add(potChai);
  [-1, 1].forEach((s) => {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.05), darkWood);
    ear.position.set(-1.1 + s * 0.4, TOP + 0.24 + 0.28, 0.62);
    stall.add(ear);
  });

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
  kettle.position.set(-0.45, TOP + 0.24, 0.62);
  kettle.rotation.y = 0.2;
  stall.add(kettle);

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
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xf59e0b, emissiveIntensity: 2.4 });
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
    bike.position.set(-3.7, 0, 0.9);
    bike.rotation.y = 0.9;
    bike.rotation.z = 0.06;
    scene.add(enableShadows(bike));
  }

  /* ---------------- People ---------------- */
  const vendor = createPerson(
    { shirt: 0xf59e0b, pants: 0x334155, skin: 0xb9794a, apron: true, topi: true, gamchha: true, mustache: true, behavior: "vendor", glass: "L", phase: 0.4 },
    shared
  );
  vendor.group.position.set(-0.6, F, -0.1);
  scene.add(enableShadows(vendor.group));

  const cust1 = createPerson({ shirt: 0x0284c7, pants: 0x1e293b, skin: 0xc68642, behavior: "sip", glass: "R", phase: 0 }, shared);
  cust1.group.position.set(-0.95, 0, 1.45);
  cust1.group.rotation.y = 2.65;
  const cust2 = createPerson({ shirt: 0xe5e7eb, pants: 0x334155, skin: 0xd99b72, hair: 0x2a2018, behavior: "sip", glass: "R", phase: 2.1 }, shared);
  cust2.group.position.set(0.15, 0, 1.68);
  cust2.group.rotation.y = -2.85;
  const cust3 = createPerson({ shirt: 0x9f1239, pants: 0x3f3f46, skin: 0xa86b3c, behavior: "sip", glass: "R", phase: 4.0, mustache: true }, shared);
  cust3.group.position.set(1.0, 0, 1.55);
  cust3.group.rotation.y = 3.5;
  // People sitting on the bench drinking chai
  const benchSitter1 = createPerson({ shirt: 0x0f766e, pants: 0x1e293b, skin: 0xc68642, behavior: "sit", glass: "R", phase: 0.7 }, shared);
  benchSitter1.group.position.set(1.62, -0.33, 2.25);
  benchSitter1.group.rotation.y = -0.3;

  const benchSitter2 = createPerson({ shirt: 0xb45309, pants: 0x334155, skin: 0xd99b72, behavior: "sit", glass: "L", phase: 2.3 }, shared);
  benchSitter2.group.position.set(2.3, -0.33, 2.46);
  benchSitter2.group.rotation.y = -0.3;

  // Customers visiting the neighboring Samosa & Cold Drink stalls
  const sideCust1 = createPerson({ shirt: 0x4f46e5, pants: 0x1e293b, skin: 0xc68642, behavior: "sip", glass: "R", phase: 1.4 }, shared);
  sideCust1.group.position.set(-5.6, 0, 1.15);
  sideCust1.group.rotation.y = Math.PI - 0.25;

  const sideCust2 = createPerson({ shirt: 0xbe123c, pants: 0x27272a, skin: 0xa86b3c, behavior: "idle", phase: 0.5 }, shared);
  sideCust2.group.position.set(-4.7, 0, 1.25);
  sideCust2.group.rotation.y = Math.PI + 0.3;

  const sideCust3 = createPerson({ shirt: 0x0369a1, pants: 0x334155, skin: 0xd99b72, behavior: "sip", glass: "R", phase: 3.1 }, shared);
  sideCust3.group.position.set(5.4, 0, 1.15);
  sideCust3.group.rotation.y = Math.PI + 0.15;

  const sideCust4 = createPerson({ shirt: 0x65a30d, pants: 0x1e293b, skin: 0xc68642, behavior: "idle", phase: 1.9 }, shared);
  sideCust4.group.position.set(6.2, 0, 1.22);
  sideCust4.group.rotation.y = Math.PI - 0.25;

  // Customer walking up to the tea stall, sipping chai, and walking away
  const stallVisitorWalk = createPerson({ shirt: 0x0d9488, pants: 0x1e293b, skin: 0xd99b72, behavior: "walk", glass: "R", phase: 0.3 }, shared);

  [cust1, cust2, cust3, benchSitter1, benchSitter2, sideCust1, sideCust2, sideCust3, sideCust4, stallVisitorWalk].forEach((c) =>
    scene.add(enableShadows(c.group))
  );

  // passers-by walking along the street footpath
  const walkers = [
    { p: createPerson({ shirt: 0x15803d, pants: 0x1f2937, skin: 0xc68642, behavior: "walk", phase: 0 }, shared), a: 0.4, dir: 1 },
    { p: createPerson({ shirt: 0xc2410c, pants: 0x27272a, skin: 0xa86b3c, behavior: "walk", phase: 1.2 }, shared), a: 2.4, dir: -1 },
    { p: createPerson({ shirt: 0x6d28d9, pants: 0x3f3f46, skin: 0xd99b72, behavior: "walk", phase: 2.4 }, shared), a: 4.4, dir: 1 }
  ];
  walkers.forEach((w) => scene.add(enableShadows(w.p.group)));

  /* ---------------- Vehicles on the straight neighborhood road ---------------- */
  const wheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.18, 16);
  wheelGeo.rotateX(Math.PI / 2);
  const { makeAuto, makeCar } = makeVehicles(wheelGeo);
  const vehicles = [
    { obj: makeAuto(0xf6c90e), z: 6.6, x: -16, dir: 1, speed: 3.1 },
    { obj: makeCar(0xe5e7eb), z: 6.6, x: 4, dir: 1, speed: 3.8 },
    { obj: makeAuto(0x16a34a), z: 10.4, x: 14, dir: -1, speed: 2.9 },
    { obj: makeCar(0xb91c1c), z: 10.4, x: -6, dir: -1, speed: 3.6 }
  ];
  vehicles.forEach((v) => {
    v.obj.rotation.y = v.dir > 0 ? 0 : Math.PI;
    scene.add(v.obj);
  });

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
    cust1.update(t);
    cust2.update(t);
    cust3.update(t);
    benchSitter1.update(t);
    benchSitter2.update(t);
    sideCust1.update(t);
    sideCust2.update(t);
    sideCust3.update(t);
    sideCust4.update(t);

    // Visitor cycle: walk in -> pause at tea stall -> walk out
    const cycle = (t * 0.085) % 1;
    if (cycle < 0.35) {
      const u = cycle / 0.35;
      stallVisitorWalk.group.position.set(-9.5 + u * 8.1, 0, 2.05);
      stallVisitorWalk.group.rotation.y = Math.PI / 2;
      stallVisitorWalk.update(t);
    } else if (cycle < 0.65) {
      stallVisitorWalk.group.position.set(-1.4, 0, 1.75);
      stallVisitorWalk.group.rotation.y = Math.PI - 0.35;
      stallVisitorWalk.update(0); // calm standing sip pause
    } else {
      const u = (cycle - 0.65) / 0.35;
      stallVisitorWalk.group.position.set(-1.4 + u * 11.2, 0, 2.15);
      stallVisitorWalk.group.rotation.y = Math.PI / 2;
      stallVisitorWalk.update(t);
    }

    walkers.forEach((w, idx) => {
      w.a += w.dir * dt * 0.45;
      const wx = ((w.a * 4 + 12) % 24) - 12;
      const wz = 3.15 + (idx % 2) * 0.45;
      w.p.group.position.set(wx, 0, wz);
      w.p.group.rotation.y = w.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      w.p.update(t * 1.0);
      w.p.group.position.y = Math.abs(Math.sin(t * 4 + w.p.group.id)) * 0.012;
    });

    vehicles.forEach((v) => {
      v.x += v.dir * v.speed * dt;
      if (v.x > 24) v.x = -24;
      if (v.x < -24) v.x = 24;
      v.obj.position.set(v.x, -0.14, v.z);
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
/*  React component (props / HUD / data flow unchanged)                */
/* ------------------------------------------------------------------ */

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
  onSwitchToEntry,
  compact = false,
  fullscreen = false,
  onOpenFull,
  onClose
}) {
  const mountRef = useRef(null);
  const signboardTexRef = useRef(null);
  const signboardCanvasRef = useRef(null);
  const patiyuTexRef = useRef(null);
  const patiyuCanvasRef = useRef(null);
  const menuTexRef = useRef(null);
  const menuCanvasRef = useRef(null);
  const presetTargetRef = useRef(null);

  const [webglSupported] = useState(() => isWebGLAvailable());
  const [activePreset, setActivePreset] = useState("stall");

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
    if (!fullscreen || !onClose) return;
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen, onClose]);

  const selectPreset = (key) => {
    setActivePreset(key);
    presetTargetRef.current = CAMERA_PRESETS[key];
  };

  useEffect(() => {
    if (!webglSupported) return;
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 520;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.autoUpdate = true;
    container.appendChild(renderer.domElement);

    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy?.() || 1);

    // data-driven textures (same logic as before)
    const signCanvas = document.createElement("canvas");
    signCanvas.width = 768;
    signCanvas.height = 192;
    drawSignboardCanvas(signCanvas, vendorName, officeName);
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    signTex.anisotropy = aniso;
    signboardCanvasRef.current = signCanvas;
    signboardTexRef.current = signTex;

    const patiyuCanvas = document.createElement("canvas");
    patiyuCanvas.width = 512;
    patiyuCanvas.height = 480;
    drawPatiyuCanvas(patiyuCanvas, {
      lang,
      monthLabel,
      todayTotal: todayMorning + todayAfternoon,
      morningTotal,
      afternoonTotal,
      grandTotalCups,
      grandTotalAmount,
      ratePerCup
    });
    const patiyuTex = new THREE.CanvasTexture(patiyuCanvas);
    patiyuTex.colorSpace = THREE.SRGBColorSpace;
    patiyuTex.anisotropy = aniso;
    patiyuCanvasRef.current = patiyuCanvas;
    patiyuTexRef.current = patiyuTex;

    const menuCanvas = document.createElement("canvas");
    menuCanvas.width = 256;
    menuCanvas.height = 280;
    drawMenuCanvas(menuCanvas, { lang, ratePerCup });
    const menuTex = new THREE.CanvasTexture(menuCanvas);
    menuTex.colorSpace = THREE.SRGBColorSpace;
    menuCanvasRef.current = menuCanvas;
    menuTexRef.current = menuTex;

    const world = buildStallWorld({ signTex, patiyuTex, menuTex, aniso, mobile: coarse });
    const { scene } = world;

    // soft image-based lighting → realistic metal & glass reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    if ("environmentIntensity" in scene) {
      scene.environmentIntensity = 0.55;
    } else {
      scene.traverse((o) => {
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        ms.forEach((m) => {
          if ("envMapIntensity" in m) m.envMapIntensity = 0.55;
        });
      });
    }

    const fovFor = (w, h) => (w / h < 0.85 ? 62 : w / h < 1.2 ? 50 : 42);
    const camera = new THREE.PerspectiveCamera(fovFor(width, height), width / height, 0.1, 1200);
    camera.position.set(...CAMERA_PRESETS.stall.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.stall.target);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.minPolarAngle = 0.35;
    controls.minDistance = 2.2;
    controls.maxDistance = fullscreen ? 16 : 11;
    controls.screenSpacePanning = false;
    controls.rotateSpeed = 0.7;
    controls.zoomSpeed = 0.8;
    controls.autoRotate = !prefersReducedMotion;
    controls.autoRotateSpeed = compact ? 0.9 : 0.5;
    controls.enableZoom = fullscreen;      // inline: page scroll must stay smooth
    controls.enablePan = fullscreen;
    if (!fullscreen) renderer.domElement.style.touchAction = "pan-y";
    const panLimit = new THREE.Box3(new THREE.Vector3(-6, 0.3, -6), new THREE.Vector3(6, 4.5, 6));
    let idleTimer = 0;
    const stopAuto = () => { controls.autoRotate = false; clearTimeout(idleTimer); idleTimer = setTimeout(() => { controls.autoRotate = !prefersReducedMotion; }, 6000); };
    renderer.domElement.addEventListener("pointerdown", stopAuto);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = entry.contentRect.width;
        const h = entry.contentRect.height;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          camera.fov = fovFor(w, h);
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
    let rafId = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible || document.hidden) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.getElapsedTime();

      if (presetTargetRef.current) {
        const targetPos = new THREE.Vector3(...presetTargetRef.current.pos);
        const targetLook = new THREE.Vector3(...presetTargetRef.current.target);
        camera.position.lerp(targetPos, 0.08);
        controls.target.lerp(targetLook, 0.08);
        if (camera.position.distanceTo(targetPos) < 0.04) {
          presetTargetRef.current = null;
        }
      }

      controls.target.clamp(panLimit.min, panLimit.max);
      controls.update();
      world.update(t, dt, prefersReducedMotion);
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      io.disconnect();
      clearTimeout(idleTimer);
      renderer.domElement.removeEventListener("pointerdown", stopAuto);
      controls.dispose();
      world.dispose();
      envTex.dispose();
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

  return (
    <div
      className={`relative w-full overflow-hidden bg-stone-950 no-print ${
        fullscreen
          ? "h-full rounded-none"
          : compact
          ? "h-[340px] sm:h-[440px] rounded-3xl border border-amber-700/50 shadow-[0_24px_60px_rgba(28,25,23,0.45)]"
          : "h-[74vh] min-h-[480px] max-h-[780px] rounded-3xl border border-amber-700/50 shadow-[0_24px_60px_rgba(28,25,23,0.45)]"
      }`}
    >
      {webglSupported ? (
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center text-amber-200 gap-3 p-6 text-center">
          <Coffee className="w-12 h-12 text-amber-400" />
          <p className="text-sm font-semibold">WebGL is unavailable in this browser. Use the Entry View to manage your tea tally.</p>
        </div>
      )}

      {/* cinematic vignette */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(12,8,6,0.55)_100%)]" />

      {/* Top HUD: Read-Only Showcase Badge + Switch to Entry Button */}
      <div className="pointer-events-none absolute top-4 left-4 right-4 flex flex-wrap items-center justify-between gap-3">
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

        {fullscreen && onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="pointer-events-auto flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-stone-950/85 backdrop-blur-md border border-amber-500/40 text-amber-100 text-xs sm:text-sm font-black shadow-xl hover:bg-stone-900 active:scale-95"
          >
            <X className="w-4 h-4" />
            <span>{lang === "en" ? "Close" : "બંધ કરો"}</span>
          </button>
        ) : onOpenFull ? (
          <button
            type="button"
            onClick={onOpenFull}
            className="pointer-events-auto flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-stone-950 text-xs sm:text-sm font-black shadow-xl transition-transform hover:scale-[1.02] active:scale-95"
          >
            <Maximize2 className="w-4 h-4" />
            <span>{lang === "en" ? "Full View" : "ફુલ વ્યૂ"}</span>
          </button>
        ) : onSwitchToEntry && (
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

      {/* Bottom HUD: Camera Presets */}
      {webglSupported && !compact && (
        <div className="pointer-events-none absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-center gap-2">
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-stone-950/80 backdrop-blur-md border border-amber-500/30 shadow-xl">
            <span className="px-2 text-[11px] font-bold text-amber-300 flex items-center gap-1">
              <Camera className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{lang === "en" ? "Camera:" : "કેમેરા:"}</span>
            </span>
            {[
              { id: "stall", en: "Full Stall", gu: "આખો સ્ટોલ" },
              { id: "vendor", en: "Vendor & Kettle", gu: "ચા વાળા & કિટલી" },
              { id: "patiyu", en: "Tally Board (Patiyu)", gu: "હિસાબ પાટિયું" },
              { id: "office", en: "Office Boys", gu: "ઓફિસ બોય" },
              { id: "city", en: "City View", gu: "શહેર" }
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => selectPreset(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${activePreset === p.id ? "bg-amber-500 text-stone-950 shadow-md" : "text-amber-100/85 hover:bg-white/10"
                  }`}
              >
                {lang === "en" ? p.en : p.gu}
              </button>
            ))}
            <button
              type="button"
              onClick={() => selectPreset("stall")}
              className="p-1.5 rounded-xl text-amber-300 hover:bg-white/10 transition"
              title="Reset Camera"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}