// ============================================================================
// Tiled PNG Snapshot & Fixed-Resolution WebM Recorder
// - Tiled 512x512 PNG export avoids GPU watchdog resets on Mali-G57 MC2
// - Fixed-resolution capture canvas isolates MediaRecorder from live scale drops
// - Supports Viewport Aspect AND 9:16 Vertical Export + Seamless Loop Capture
// ============================================================================

import type { HyperSliceRenderer } from './Renderer';
import type { StateStore } from './State';

export type ExportAspect = 'viewport' | 'vertical_9_16';

export interface VideoSupportInfo {
  supported: boolean;
  mimeType: string;
  label: string;
}

export function detectWebMSupport(): VideoSupportInfo {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return { supported: false, mimeType: '', label: 'MediaRecorder unsupported' };
  }

  const candidates = [
    { mime: 'video/webm;codecs=vp9', label: 'WebM (VP9)' },
    { mime: 'video/webm;codecs=vp8', label: 'WebM (VP8)' },
    { mime: 'video/webm', label: 'WebM' },
    { mime: 'video/mp4', label: 'MP4' },
  ];

  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mime)) {
        return { supported: true, mimeType: c.mime, label: c.label };
      }
    } catch {
      // Continue fallback search
    }
  }

  return { supported: false, mimeType: '', label: 'Video codec unavailable' };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export class CaptureController {
  private renderer: HyperSliceRenderer;
  private store: StateStore;
  public videoSupport: VideoSupportInfo;

  private activeRecorder: MediaRecorder | null = null;
  private recordTimer: number | null = null;
  private isRecordingFlag = false;

  constructor(renderer: HyperSliceRenderer, store: StateStore) {
    this.renderer = renderer;
    this.store = store;
    this.videoSupport = detectWebMSupport();
  }

  public get isRecording(): boolean {
    return this.isRecordingFlag;
  }

  /**
   * Exports a crisp high-resolution PNG rendered safely in 512x512 tiles.
   */
  public async captureTiledPNG(
    aspect: ExportAspect,
    onProgress?: (pct: number) => void
  ): Promise<void> {
    let targetW = 1920;
    let targetH = 1200;

    if (aspect === 'vertical_9_16') {
      targetW = 1080;
      targetH = 1920;
    } else {
      const cssW = Math.max(1, window.innerWidth);
      const cssH = Math.max(1, window.innerHeight);
      const ratio = cssW / cssH;
      targetW = ratio >= 1 ? 1920 : Math.round(1920 * ratio);
      targetH = ratio >= 1 ? Math.round(1920 / ratio) : 1920;
    }

    const canvas2d = await this.renderer.renderTiledSnapshotToCanvas(targetW, targetH, 512, (done, total) => {
      onProgress?.(Math.round((done / total) * 100));
    });

    const blob = await new Promise<Blob | null>((resolve) => canvas2d.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG encoding failed');

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const suffix = aspect === 'vertical_9_16' ? '9x16' : `${targetW}x${targetH}`;
    triggerDownload(blob, `hyperslice-4d-${suffix}-${stamp}.png`);
  }

  /**
   * Starts recording from a fixed-resolution offscreen capture canvas (or stops if already recording).
   * In `seamlessLoop` mode, drives a deterministic 6-second 2*PI periodic cycle and auto-stops cleanly.
   */
  public startFixedVideoCapture(options: {
    aspect: ExportAspect;
    seamlessLoop: boolean;
    durationSec?: number;
    onStop?: () => void;
    onTick?: (elapsedSec: number, totalSec: number | null) => void;
  }): void {
    if (!this.videoSupport.supported || this.isRecordingFlag) return;

    const { aspect, seamlessLoop, durationSec = 6, onStop, onTick } = options;
    const snap = this.renderer.getTelemetrySnapshot();
    const fps = snap.activeTier === 0 ? 30 : 30; // 30fps crisp shareable stream across all devices

    let capW = 1280;
    let capH = 800;
    if (aspect === 'vertical_9_16') {
      capW = 720;
      capH = 1280;
    } else {
      const ratio = Math.max(0.5, Math.min(2.2, snap.cssWidth / Math.max(1, snap.cssHeight)));
      capW = ratio >= 1 ? 1280 : Math.round(1280 * ratio) & ~1;
      capH = ratio >= 1 ? Math.round(1280 / ratio) & ~1 : 1280;
    }

    const fixedCanvas = document.createElement('canvas');
    fixedCanvas.width = capW;
    fixedCanvas.height = capH;
    const ctx2d = fixedCanvas.getContext('2d');
    if (!ctx2d) return;

    const stream = fixedCanvas.captureStream(fps);
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(stream, {
      mimeType: this.videoSupport.mimeType,
      videoBitsPerSecond: 6_500_000,
    });

    const baseRot = { ...this.store.state.rot4D };
    const baseWSlice = this.store.state.wSlice;
    const wasPaused = this.store.state.paused;

    if (seamlessLoop) {
      this.store.state.paused = true; // Driven deterministically by periodic phase u in [0, 1)
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onstop = () => {
      if (this.recordTimer !== null) {
        window.clearInterval(this.recordTimer);
        this.recordTimer = null;
      }
      this.isRecordingFlag = false;
      this.activeRecorder = null;
      if (seamlessLoop) {
        this.store.state.rot4D = baseRot;
        this.store.state.wSlice = baseWSlice;
        this.store.state.paused = wasPaused;
        this.store.notify();
      }
      this.renderer.invalidateAccumulation();

      if (chunks.length > 0) {
        const ext = this.videoSupport.mimeType.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(chunks, { type: this.videoSupport.mimeType });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const tag = `${aspect === 'vertical_9_16' ? '9x16' : 'landscape'}${seamlessLoop ? '-loop' : ''}`;
        triggerDownload(blob, `hyperslice-4d-${tag}-${stamp}.${ext}`);
      }
      onStop?.();
    };

    this.activeRecorder = recorder;
    this.isRecordingFlag = true;
    recorder.start(250);

    const startMs = performance.now();
    const totalFrames = Math.round(durationSec * fps);
    let frameCount = 0;

    this.recordTimer = window.setInterval(() => {
      if (!this.isRecordingFlag) return;
      const elapsedSec = (performance.now() - startMs) / 1000;

      if (seamlessLoop) {
        const u = (frameCount % totalFrames) / totalFrames;
        this.store.applyPeriodicLoopPhase(u, baseRot, baseWSlice);
        this.renderer.renderFixedFrameTo2DCanvas(ctx2d, capW, capH);
        frameCount++;
        onTick?.(Math.min(elapsedSec, durationSec), durationSec);
        if (frameCount >= totalFrames) {
          this.stopVideoCapture();
        }
      } else {
        this.renderer.renderFixedFrameTo2DCanvas(ctx2d, capW, capH);
        onTick?.(elapsedSec, null);
      }
    }, Math.round(1000 / fps));
  }

  public stopVideoCapture(): void {
    if (this.activeRecorder && this.activeRecorder.state !== 'inactive') {
      this.activeRecorder.stop();
    }
  }
}
