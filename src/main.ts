import './style.css';

import { GestureController } from './controls/GestureController';
import { StudioHUD } from './controls/StudioHUD';
import { CaptureController } from './engine/Capture';
import { HyperSliceRenderer } from './engine/Renderer';
import { StateStore } from './engine/State';

declare global {
  interface Window {
    __HYPERSLICE__?: {
      store: StateStore;
      renderer: HyperSliceRenderer;
      capture: CaptureController;
      hud: StudioHUD;
    };
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#viewport-canvas');
  const hudRoot = document.querySelector<HTMLElement>('#hud-root');
  if (!canvas || !hudRoot) {
    throw new Error('Missing #viewport-canvas or #hud-root mount elements');
  }

  const store = new StateStore();
  let hudRef: StudioHUD | null = null;

  const renderer = new HyperSliceRenderer(canvas, store, (msg) => {
    hudRef?.setStatusMessage(msg);
  });

  const capture = new CaptureController(renderer, store);
  const hud = new StudioHUD(hudRoot, store, renderer, capture);
  hudRef = hud;

  new GestureController(canvas, store, renderer, (lock) => {
    hud.setGestureLockBadge(lock);
  });

  window.__HYPERSLICE__ = { store, renderer, capture, hud };

  try {
    await renderer.init();
  } catch (err) {
    console.error('4D Hyper-Slice initialization failed:', err);
    hud.setStatusMessage(`WebGL2 Error: ${err instanceof Error ? err.message : String(err)}`);
  }
}

bootstrap();
