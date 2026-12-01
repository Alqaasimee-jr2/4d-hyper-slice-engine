// ============================================================================
// Interactive 2D Equilateral Barycentric Morph Pad (Touch-First 44px+ Target)
// Mixes Tesseract (Top), Clifford Torus (Bottom-Left), and Quaternion Julia (Bottom-Right).
// ============================================================================

import type { HyperSliceRenderer } from '../engine/Renderer';
import { normalizeBarycentric, type StateStore } from '../engine/State';

export class TriangleMorphPad {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private store: StateStore;
  private renderer: HyperSliceRenderer;
  private dragging = false;
  private isBaselineTier = true;

  constructor(canvas: HTMLCanvasElement, store: StateStore, renderer: HyperSliceRenderer) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for TriangleMorphPad');
    this.ctx = ctx;
    this.store = store;
    this.renderer = renderer;

    this.bindPointerEvents();
    this.store.subscribe(() => this.draw());
    window.addEventListener('resize', () => this.draw());
    this.draw();
  }

  public setBaselineExperimentalBadge(isBaseline: boolean): void {
    if (this.isBaselineTier !== isBaseline) {
      this.isBaselineTier = isBaseline;
      this.draw();
    }
  }

  private getVertices(w: number, h: number): {
    vT: [number, number];
    vC: [number, number];
    vJ: [number, number];
  } {
    const padX = 34;
    const topY = 26;
    const botY = h - 26;
    return {
      vT: [w * 0.5, topY],        // Top: Tesseract
      vC: [padX, botY],           // Bottom-Left: Clifford Torus
      vJ: [w - padX, botY],       // Bottom-Right: Quaternion Julia
    };
  }

  private pointToWeights(px: number, py: number, w: number, h: number): [number, number, number] {
    const { vT, vC, vJ } = this.getVertices(w, h);
    // Solve barycentric coordinates of P with respect to (vT, vJ, vC)
    const det = (vJ[1] - vC[1]) * (vT[0] - vC[0]) + (vC[0] - vJ[0]) * (vT[1] - vC[1]);
    let wT = ((vJ[1] - vC[1]) * (px - vC[0]) + (vC[0] - vJ[0]) * (py - vC[1])) / det;
    let wJ = ((vC[1] - vT[1]) * (px - vC[0]) + (vT[0] - vC[0]) * (py - vC[1])) / det;
    let wC = 1 - wT - wJ;

    // Project outside points smoothly onto simplex edges/corners (including corner snap within 4% for clean early-outs!)
    wT = Math.max(0, wT);
    wJ = Math.max(0, wJ);
    wC = Math.max(0, wC);
    const norm = normalizeBarycentric([wT, wJ, wC]);

    // Snap near-zero weights (< 0.015) to exact 0.0 so morph-weight early-out triggers cleanly at edges/corners
    const snapped: [number, number, number] = [
      norm[0] < 0.018 ? 0 : norm[0],
      norm[1] < 0.018 ? 0 : norm[1],
      norm[2] < 0.018 ? 0 : norm[2],
    ];
    return normalizeBarycentric(snapped);
  }

  private bindPointerEvents(): void {
    const updateFromEvent = (e: PointerEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const weights = this.pointToWeights(x, y, rect.width, rect.height);
      this.store.update({
        autoCinema: false,
        weights,
      });
      this.renderer.invalidateAccumulation();
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.canvas.setPointerCapture(e.pointerId);
      this.dragging = true;
      this.renderer.setInteracting(true);
      updateFromEvent(e);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      e.preventDefault();
      e.stopPropagation();
      updateFromEvent(e);
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.dragging) return;
      e.preventDefault();
      this.dragging = false;
      this.renderer.setInteracting(false);
    };

    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }

  public draw(): void {
    const cssW = Math.max(220, this.canvas.clientWidth || 268);
    const cssH = Math.max(165, this.canvas.clientHeight || 178);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (this.canvas.width !== Math.round(cssW * dpr) || this.canvas.height !== Math.round(cssH * dpr)) {
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const { vT, vC, vJ } = this.getVertices(cssW, cssH);
    const [wT, wJ, wC] = this.store.state.weights;

    // Subtle recessed optical instrument surface inside triangle
    const grad = ctx.createLinearGradient(0, vT[1], 0, vC[1]);
    grad.addColorStop(0, 'rgba(76, 195, 217, 0.12)');
    grad.addColorStop(1, 'rgba(232, 168, 86, 0.10)');

    ctx.beginPath();
    ctx.moveTo(vT[0], vT[1]);
    ctx.lineTo(vJ[0], vJ[1]);
    ctx.lineTo(vC[0], vC[1]);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(220, 228, 238, 0.24)';
    ctx.stroke();

    // Centroid & median hairlines
    const cx = (vT[0] + vC[0] + vJ[0]) / 3;
    const cy = (vT[1] + vC[1] + vJ[1]) / 3;
    ctx.strokeStyle = 'rgba(220, 228, 238, 0.08)';
    ctx.lineWidth = 1;
    for (const v of [vT, vC, vJ]) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(v[0], v[1]);
      ctx.stroke();
    }

    // Active puck coordinates
    const px = wT * vT[0] + wJ * vJ[0] + wC * vC[0];
    const py = wT * vT[1] + wJ * vJ[1] + wC * vC[1];

    // Active tether lines to non-zero vertices
    const verts: Array<{ pos: [number, number]; w: number; color: string }> = [
      { pos: vT, w: wT, color: '#dce4ee' },
      { pos: vC, w: wC, color: '#4cc3d9' },
      { pos: vJ, w: wJ, color: '#e8a856' },
    ];

    for (const item of verts) {
      if (item.w > 0.005) {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(item.pos[0], item.pos[1]);
        ctx.strokeStyle = `rgba(220, 228, 238, ${(0.14 + item.w * 0.45).toFixed(2)})`;
        ctx.lineWidth = 1 + item.w * 1.4;
        ctx.stroke();
      }

      // Vertex node dot
      ctx.beginPath();
      ctx.arc(item.pos[0], item.pos[1], item.w > 0.005 ? 4.5 : 3.0, 0, Math.PI * 2);
      ctx.fillStyle = item.w > 0.005 ? item.color : 'rgba(148, 163, 184, 0.35)';
      ctx.fill();
    }

    // Vertex typography + percentage readouts
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';

    // Top: Tesseract
    ctx.textAlign = 'center';
    ctx.fillStyle = wT > 0.005 ? '#f1f5f9' : 'rgba(160, 174, 192, 0.65)';
    ctx.fillText(`TESSERACT ${Math.round(wT * 100)}%`, vT[0], vT[1] - 13);

    // Bottom-Left: Clifford
    ctx.textAlign = 'left';
    ctx.fillStyle = wC > 0.005 ? '#7ddbf0' : 'rgba(160, 174, 192, 0.65)';
    ctx.fillText(`CLIFFORD ${Math.round(wC * 100)}%`, 6, vC[1] + 15);

    // Bottom-Right: Julia (+ EXP flag on Baseline Tier 0)
    ctx.textAlign = 'right';
    ctx.fillStyle = wJ > 0.005 ? '#f3be78' : 'rgba(160, 174, 192, 0.65)';
    const juliaSuffix = this.isBaselineTier ? ' [EXP]' : '';
    ctx.fillText(`JULIA${juliaSuffix} ${Math.round(wJ * 100)}%`, cssW - 6, vJ[1] + 15);

    // Glowing liquid-mercury touch puck (visual radius 11px, full canvas touch-captured >=44px)
    const halo = ctx.createRadialGradient(px, py, 2, px, py, 22);
    halo.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    halo.addColorStop(0.45, 'rgba(76, 195, 217, 0.45)');
    halo.addColorStop(1, 'rgba(76, 195, 217, 0.0)');
    ctx.beginPath();
    ctx.arc(px, py, 22, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#090b0f';
    ctx.stroke();

    ctx.restore();
  }
}
