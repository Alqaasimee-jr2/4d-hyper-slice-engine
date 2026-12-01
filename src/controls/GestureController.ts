// ============================================================================
// Multi-Touch & Pointer Gesture Controller with Dominant-Gesture Lock
// Specifically tuned for Xiaomi Redmi Pad 2 (2560x1600 touchscreen) & Desktop:
// - 1-Finger Drag: 3D Camera Orbit (or 4D XW/YW Sculpt) with smooth inertia
// - Double-Tap: Manual Zen Fullscreen toggle (<280ms, <26 CSS px, zero zoom)
// - 2-Finger Dominant-Gesture Lock: Measures pinch, twist arc, and pan in
//   CSS-pixel units over an 11px threshold window and locks exclusively to one.
// ============================================================================

import type { HyperSliceRenderer } from '../engine/Renderer';
import type { StateStore } from '../engine/State';

export type GestureLockState = 'none' | 'pending' | 'pinch' | 'twist' | 'pan';

interface PointerTrack {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  downTime: number;
}

function shortestAngleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class GestureController {
  private canvas: HTMLCanvasElement;
  private store: StateStore;
  private renderer: HyperSliceRenderer;

  private pointers = new Map<number, PointerTrack>();
  private lockState: GestureLockState = 'none';
  private onLockChange?: (lock: GestureLockState) => void;

  // 1-finger drag & inertia state
  private prevSingleX = 0;
  private prevSingleY = 0;
  private velX = 0;
  private velY = 0;
  private inertiaRaf: number | null = null;
  private maxMoveDuringTap = 0;
  private hadMultiTouchInGesture = false;

  // Manual double-tap state
  private lastTapTime = 0;
  private lastTapX = 0;
  private lastTapY = 0;

  // 2-finger lock anchor & incremental state
  private anchorDist = 1;
  private anchorAngle = 0;
  private anchorCx = 0;
  private anchorCy = 0;

  private prevDist = 1;
  private prevAngle = 0;
  private prevCx = 0;
  private prevCy = 0;

  constructor(
    canvas: HTMLCanvasElement,
    store: StateStore,
    renderer: HyperSliceRenderer,
    onLockChange?: (lock: GestureLockState) => void
  ) {
    this.canvas = canvas;
    this.store = store;
    this.renderer = renderer;
    this.onLockChange = onLockChange;

    this.bindEvents();
  }

  private setLock(next: GestureLockState): void {
    if (this.lockState !== next) {
      this.lockState = next;
      this.onLockChange?.(next);
    }
  }

  private stopInertia(): void {
    if (this.inertiaRaf !== null) {
      cancelAnimationFrame(this.inertiaRaf);
      this.inertiaRaf = null;
    }
    this.velX = 0;
    this.velY = 0;
  }

  private startInertia(): void {
    if (Math.hypot(this.velX, this.velY) < 0.0008) {
      this.renderer.setInteracting(false);
      return;
    }
    const step = () => {
      this.velX *= 0.90;
      this.velY *= 0.90;
      if (Math.hypot(this.velX, this.velY) < 0.0006 || this.pointers.size > 0) {
        this.inertiaRaf = null;
        if (this.pointers.size === 0) {
          this.renderer.setInteracting(false);
        }
        return;
      }

      if (this.store.state.touchDragMode === 'orbit3d') {
        this.store.state.camYaw -= this.velX;
        this.store.state.camPitch = Math.max(-1.46, Math.min(1.46, this.store.state.camPitch + this.velY));
      } else {
        this.store.state.rot4D.xw += this.velX;
        this.store.state.rot4D.yw += this.velY;
      }
      this.renderer.invalidateAccumulation();
      this.inertiaRaf = requestAnimationFrame(step);
    };
    this.inertiaRaf = requestAnimationFrame(step);
  }

  private captureTwoFingerMetrics(): { dist: number; angle: number; cx: number; cy: number } {
    const pts = Array.from(this.pointers.values());
    const p0 = pts[0];
    const p1 = pts[1];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    return {
      dist: Math.max(8, Math.hypot(dx, dy)),
      angle: Math.atan2(dy, dx),
      cx: (p0.x + p1.x) * 0.5,
      cy: (p0.y + p1.y) * 0.5,
    };
  }

  private bindEvents(): void {
    // Prevent native pinch-zoom, double-tap zoom, and context menu on canvas
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('dblclick', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic or transient touch pointer without active capture handle
      }
      this.stopInertia();
      this.renderer.setInteracting(true);

      this.pointers.set(e.pointerId, {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        downTime: performance.now(),
      });

      if (this.pointers.size === 1) {
        this.prevSingleX = e.clientX;
        this.prevSingleY = e.clientY;
        this.maxMoveDuringTap = 0;
        this.hadMultiTouchInGesture = false;
        this.setLock('none');
      } else if (this.pointers.size === 2) {
        this.hadMultiTouchInGesture = true;
        const m = this.captureTwoFingerMetrics();
        this.anchorDist = m.dist;
        this.anchorAngle = m.angle;
        this.anchorCx = m.cx;
        this.anchorCy = m.cy;
        this.prevDist = m.dist;
        this.prevAngle = m.angle;
        this.prevCx = m.cx;
        this.prevCy = m.cy;
        this.setLock('pending');
      }
    });

    this.canvas.addEventListener('pointermove', (e: PointerEvent) => {
      const rec = this.pointers.get(e.pointerId);
      if (!rec) return;
      e.preventDefault();

      rec.x = e.clientX;
      rec.y = e.clientY;

      if (this.pointers.size === 1 && !this.hadMultiTouchInGesture) {
        const dx = rec.x - this.prevSingleX;
        const dy = rec.y - this.prevSingleY;
        this.prevSingleX = rec.x;
        this.prevSingleY = rec.y;

        const totalDist = Math.hypot(rec.x - rec.startX, rec.y - rec.startY);
        if (totalDist > this.maxMoveDuringTap) {
          this.maxMoveDuringTap = totalDist;
        }

        const scaleFactor = 0.0052;
        // Mouse right-button or Shift+drag directly scrubs 4D XW + w-slice on desktop
        if (e.buttons === 2 || e.shiftKey) {
          this.store.state.rot4D.xw += dx * scaleFactor * 1.1;
          this.store.state.wSlice = Math.max(-1.25, Math.min(1.25, this.store.state.wSlice - dy * 0.0035));
          this.store.notify();
        } else if (this.store.state.touchDragMode === 'sculpt4d') {
          this.store.state.rot4D.xw += dx * scaleFactor * 1.15;
          this.store.state.rot4D.yw += dy * scaleFactor * 1.15;
          this.velX = dx * scaleFactor * 0.85;
          this.velY = dy * scaleFactor * 0.85;
          this.store.notify();
        } else {
          this.store.state.camYaw -= dx * scaleFactor;
          this.store.state.camPitch = Math.max(-1.46, Math.min(1.46, this.store.state.camPitch + dy * scaleFactor));
          this.velX = dx * scaleFactor * 0.85;
          this.velY = dy * scaleFactor * 0.85;
        }
        this.renderer.invalidateAccumulation();
      } else if (this.pointers.size >= 2) {
        const m = this.captureTwoFingerMetrics();

        // Dominant-gesture lock decision window in comparable CSS-pixel displacement units.
        // Waits until both fingers report scan updates (minFingerMove >= 5px) or strong single-finger
        // pivot excursion (>= 26px), eliminating sequential pointermove twist-aliasing on Android Chrome.
        if (this.lockState === 'pending') {
          const pts = Array.from(this.pointers.values());
          const d0 = Math.hypot(pts[0].x - pts[0].startX, pts[0].y - pts[0].startY);
          const d1 = Math.hypot(pts[1].x - pts[1].startX, pts[1].y - pts[1].startY);
          const minFingerMove = Math.min(d0, d1);

          const pinchDispPx = Math.abs(m.dist - this.anchorDist);
          const twistArcPx = Math.abs(shortestAngleDiff(m.angle, this.anchorAngle)) * (this.anchorDist * 0.55);
          const panDispPx = Math.hypot(m.cx - this.anchorCx, m.cy - this.anchorCy);
          const maxMetric = Math.max(pinchDispPx, twistArcPx, panDispPx);

          const readyToLock = (minFingerMove >= 5.0 && maxMetric >= 11.0) || maxMetric >= 26.0;
          if (readyToLock) {
            if (pinchDispPx >= twistArcPx && pinchDispPx >= panDispPx) {
              this.setLock('pinch');
            } else if (twistArcPx >= pinchDispPx && twistArcPx >= panDispPx) {
              this.setLock('twist');
            } else {
              this.setLock('pan');
            }
            // Re-baseline incremental deltas at lock engagement to prevent initial jump
            this.prevDist = m.dist;
            this.prevAngle = m.angle;
            this.prevCx = m.cx;
            this.prevCy = m.cy;
          }
          return;
        }

        if (this.lockState === 'pinch') {
          const ratio = this.prevDist / Math.max(8, m.dist);
          this.store.state.camDist = Math.max(1.85, Math.min(7.5, this.store.state.camDist * ratio));
        } else if (this.lockState === 'twist') {
          const dTheta = shortestAngleDiff(m.angle, this.prevAngle);
          this.store.state.rot4D.zw = (this.store.state.rot4D.zw + dTheta * 1.35) % (Math.PI * 2);
          this.store.notify();
        } else if (this.lockState === 'pan') {
          const dCx = m.cx - this.prevCx;
          const dCy = m.cy - this.prevCy;
          this.store.state.rot4D.xw = (this.store.state.rot4D.xw + dCx * 0.0065) % (Math.PI * 2);
          this.store.state.wSlice = Math.max(-1.25, Math.min(1.25, this.store.state.wSlice - dCy * 0.0042));
          this.store.notify();
        }

        this.prevDist = m.dist;
        this.prevAngle = m.angle;
        this.prevCx = m.cx;
        this.prevCy = m.cy;
        this.renderer.invalidateAccumulation();
      }
    });

    const handlePointerEnd = (e: PointerEvent) => {
      const rec = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);

      // Manual double-tap detection for Zen Mode (tight time <280ms & distance <26 CSS px)
      if (
        rec &&
        this.pointers.size === 0 &&
        !this.hadMultiTouchInGesture &&
        this.maxMoveDuringTap < 10 &&
        performance.now() - rec.downTime < 240 &&
        e.button !== 2
      ) {
        const now = performance.now();
        const dt = now - this.lastTapTime;
        const dist = Math.hypot(rec.x - this.lastTapX, rec.y - this.lastTapY);
        if (dt > 40 && dt < 285 && dist < 26) {
          this.lastTapTime = 0;
          this.store.update({ zenMode: !this.store.state.zenMode });
          this.renderer.setInteracting(false);
          return;
        }
        this.lastTapTime = now;
        this.lastTapX = rec.x;
        this.lastTapY = rec.y;
      }

      if (this.pointers.size < 2) {
        this.setLock('none');
      }

      if (this.pointers.size === 1) {
        // Re-anchor remaining finger so lifting 2nd finger doesn't jump
        const rem = Array.from(this.pointers.values())[0];
        this.prevSingleX = rem.x;
        this.prevSingleY = rem.y;
      } else if (this.pointers.size === 0) {
        if (!this.hadMultiTouchInGesture) {
          this.startInertia();
        } else {
          this.renderer.setInteracting(false);
        }
      }
    };

    this.canvas.addEventListener('pointerup', handlePointerEnd);
    this.canvas.addEventListener('pointercancel', handlePointerEnd);

    // Desktop scroll wheel: Zoom (default) or scrub 4D w-slice (with Shift/Alt)
    this.canvas.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        e.preventDefault();
        this.stopInertia();
        if (e.shiftKey || e.altKey) {
          this.store.state.wSlice = Math.max(-1.25, Math.min(1.25, this.store.state.wSlice - e.deltaY * 0.0012));
          this.store.notify();
        } else {
          const zoomFactor = Math.exp(e.deltaY * 0.0011);
          this.store.state.camDist = Math.max(1.85, Math.min(7.5, this.store.state.camDist * zoomFactor));
        }
        this.renderer.invalidateAccumulation();
      },
      { passive: false }
    );
  }
}
