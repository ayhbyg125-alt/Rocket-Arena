import {
  applyDeadzone,
  NEUTRAL_GAMEPAD,
  type GamepadSample,
} from './input-controller.js';
import { setTouchInput } from './keyboard-handler.js';

const TOUCH_STYLE_ID = 'rocket-arena-touch-controls-styles';
const BUTTON_ACTIONS = ['drive', 'reverse', 'jump', 'boost', 'powerslide', 'camera'] as const;
type ButtonAction = (typeof BUTTON_ACTIONS)[number];

let controlsEl: HTMLElement | null = null;
let stickEl: HTMLElement | null = null;
let stickPointerId: number | null = null;
let stickX = 0;
let stickY = 0;
let listenersAttached = false;
const heldPointers = new Map<ButtonAction, Set<number>>();

export function resolveTouchThrottle(
  joystickY: number,
  driveHeld: boolean,
  reverseHeld: boolean,
): number {
  if (driveHeld) return 1;
  if (reverseHeld) return -1;
  return applyDeadzone(joystickY);
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    navigator.maxTouchPoints > 0 ||
    'ontouchstart' in window ||
    window.matchMedia('(pointer: coarse)').matches ||
    window.matchMedia('(any-pointer: coarse)').matches
  );
}

function resetAllTouchInputs(publishNeutral = true): void {
  stickPointerId = null;
  stickX = 0;
  stickY = 0;
  centerStickKnob();
  for (const pointers of heldPointers.values()) pointers.clear();
  if (publishNeutral) {
    publishInput();
  }
}

function publishInput(): void {
  const sample: GamepadSample = Object.freeze({
    stickX: applyDeadzone(stickX),
    stickY: applyDeadzone(stickY),
    throttle: resolveTouchThrottle(
      stickY,
      (heldPointers.get('drive')?.size ?? 0) > 0,
      (heldPointers.get('reverse')?.size ?? 0) > 0,
    ),
    jump: (heldPointers.get('jump')?.size ?? 0) > 0,
    boost: (heldPointers.get('boost')?.size ?? 0) > 0,
    powerslide: (heldPointers.get('powerslide')?.size ?? 0) > 0,
    camera: (heldPointers.get('camera')?.size ?? 0) > 0,
    rollLeft: false,
    rollRight: false,
  });
  setTouchInput(sample);
}

function centerStickKnob(): void {
  const knob = stickEl?.querySelector<HTMLElement>('.touch-stick-knob');
  if (knob) knob.style.transform = 'translate(-50%, -50%)';
}

function releasePointer(pointerId: number): void {
  let changed = false;
  if (stickPointerId === pointerId) {
    stickPointerId = null;
    stickX = 0;
    stickY = 0;
    centerStickKnob();
    changed = true;
  }
  for (const pointers of heldPointers.values()) {
    if (pointers.delete(pointerId)) {
      changed = true;
    }
  }
  if (changed) {
    publishInput();
  }
}

function updateStick(event: PointerEvent): void {
  if (stickPointerId !== event.pointerId || !stickEl) return;
  const bounds = stickEl.getBoundingClientRect();
  const radius = Math.max(1, Math.min(bounds.width, bounds.height) * 0.34);
  const dx = event.clientX - (bounds.left + bounds.width / 2);
  const dy = event.clientY - (bounds.top + bounds.height / 2);
  const magnitude = Math.hypot(dx, dy);
  const scale = magnitude > radius ? radius / magnitude : 1;
  stickX = Math.max(-1, Math.min(1, (dx * scale) / radius));
  stickY = Math.max(-1, Math.min(1, (-dy * scale) / radius));
  const knob = stickEl.querySelector<HTMLElement>('.touch-stick-knob');
  if (knob) {
    knob.style.transform = `translate(calc(-50% + ${stickX * 28}px), calc(-50% + ${-stickY * 28}px))`;
  }
  publishInput();
}

function attachGlobalListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;

  window.addEventListener('pointermove', (event) => {
    if (event.pointerId === stickPointerId) {
      updateStick(event);
    }
  });

  window.addEventListener('pointerup', (event) => {
    releasePointer(event.pointerId);
  });

  window.addEventListener('pointercancel', (event) => {
    releasePointer(event.pointerId);
  });

  window.addEventListener('blur', () => {
    resetAllTouchInputs(true);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resetAllTouchInputs(true);
    }
  });
}

export function createTouchControls(): void {
  if (!isTouchDevice()) return;

  if (controlsEl?.isConnected) {
    attachGlobalListeners();
    return;
  }

  document.getElementById(TOUCH_STYLE_ID)?.remove();
  const style = document.createElement('style');
  style.id = TOUCH_STYLE_ID;
  style.textContent = `
    #touch-controls {
      position: fixed;
      inset: 0;
      z-index: 15;
      display: none;
      align-items: flex-end;
      justify-content: space-between;
      padding: 0 max(22px, env(safe-area-inset-right)) max(18px, env(safe-area-inset-bottom)) max(22px, env(safe-area-inset-left));
      pointer-events: none;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      font: 700 12px/1 system-ui, sans-serif;
    }
    #touch-controls[data-active="true"] { display: flex; }
    .touch-stick {
      position: relative;
      width: clamp(112px, 22vw, 154px);
      height: clamp(112px, 22vw, 154px);
      flex: 0 0 auto;
      border: 2px solid rgba(255,255,255,.4);
      border-radius: 50%;
      background: rgba(8,15,23,.4);
      pointer-events: auto;
      touch-action: none;
    }
    .touch-stick-knob {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 42%;
      height: 42%;
      border: 2px solid rgba(255,255,255,.7);
      border-radius: 50%;
      background: rgba(59,141,255,.75);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }
    .touch-actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(64px, 76px));
      grid-template-rows: repeat(3, 54px);
      align-items: end;
      margin-bottom: 74px;
      gap: 7px;
      pointer-events: none;
    }
    .touch-action, .touch-menu {
      min-width: 64px;
      min-height: 54px;
      border: 1px solid rgba(255,255,255,.55);
      border-radius: 16px;
      background: rgba(8,15,23,.68);
      color: #fff;
      font: inherit;
      letter-spacing: .04em;
      pointer-events: auto;
      touch-action: none;
      -webkit-tap-highlight-color: transparent;
    }
    .touch-action:active { background: rgba(59,141,255,.85); }
    .touch-action[data-action="jump"] { border-color: #6ea8ff; }
    .touch-action[data-action="boost"] { border-color: #ffd05a; }
    .touch-action[data-action="drive"] { border-color: #65d68a; }
    .touch-action[data-action="reverse"] { border-color: #ff8878; }
    .touch-menu {
      position: absolute;
      top: max(14px, env(safe-area-inset-top));
      right: max(14px, env(safe-area-inset-right));
      min-width: 58px;
      min-height: 42px;
      pointer-events: auto;
    }
    @media (orientation: portrait) {
      #touch-controls { padding-bottom: max(14px, env(safe-area-inset-bottom)); }
      .touch-actions { grid-template-columns: repeat(2, 64px); grid-template-rows: repeat(3, 46px); gap: 6px; margin-bottom: 72px; }
      .touch-action { min-width: 60px; min-height: 48px; }
      .touch-actions .touch-action { min-height: 44px; }
    }
  `;
  document.head.appendChild(style);

  controlsEl = document.createElement('div');
  controlsEl.id = 'touch-controls';
  controlsEl.dataset.active = 'false';
  controlsEl.setAttribute('aria-label', 'Touchscreen game controls');
  controlsEl.innerHTML = `
    <button class="touch-menu" type="button" aria-label="Open match menu">MENU</button>
    <div class="touch-stick" aria-label="Steering and throttle joystick">
      <span class="touch-stick-knob"></span>
    </div>
    <div class="touch-actions" aria-label="Game actions">
      <button class="touch-action" data-action="drive" type="button" aria-label="Drive forward">DRIVE ▲</button>
      <button class="touch-action" data-action="reverse" type="button" aria-label="Reverse">REVERSE ▼</button>
      <button class="touch-action" data-action="jump" type="button">JUMP</button>
      <button class="touch-action" data-action="boost" type="button">BOOST</button>
      <button class="touch-action" data-action="powerslide" type="button">SLIDE</button>
      <button class="touch-action" data-action="camera" type="button">BALL CAM</button>
    </div>
  `;
  document.body.appendChild(controlsEl);

  heldPointers.clear();
  stickEl = controlsEl.querySelector('.touch-stick');
  stickEl?.addEventListener('pointerdown', (event) => {
    if (stickPointerId !== null) return;
    event.preventDefault();
    stickPointerId = event.pointerId;
    try {
      stickEl?.setPointerCapture(event.pointerId);
    } catch {
      // Fallback handled by window pointermove/pointerup listeners
    }
    updateStick(event);
  });
  stickEl?.addEventListener('lostpointercapture', (event) => {
    releasePointer(event.pointerId);
  });

  for (const button of controlsEl.querySelectorAll<HTMLButtonElement>('.touch-action')) {
    const action = button.dataset.action as ButtonAction;
    heldPointers.set(action, new Set());
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Fallback handled by window pointerup/pointercancel listeners
      }
      heldPointers.get(action)?.add(event.pointerId);
      publishInput();
    });
    button.addEventListener('lostpointercapture', (event) => {
      releasePointer(event.pointerId);
    });
  }

  controlsEl.querySelector('.touch-menu')?.addEventListener('pointerup', (event) => {
    event.preventDefault();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
  });

  attachGlobalListeners();
}

export function setTouchControlsActive(active: boolean): void {
  controlsEl?.setAttribute('data-active', String(active));
  if (!active) {
    resetAllTouchInputs(false);
    setTouchInput(NEUTRAL_GAMEPAD);
  }
