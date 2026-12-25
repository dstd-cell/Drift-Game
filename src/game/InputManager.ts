import { InputState } from './types';

export interface ActionCallbacks {
  onReset: () => void;
  onCameraSwitch: () => void;
  onPauseToggle: () => void;
  onStartConfirm: () => void;
  onFirstInteract: () => void;
}

export class InputManager {
  private keys = new Set<string>();
  private touch: InputState = {
    throttle: false,
    brake: false,
    left: false,
    right: false,
    handbrake: false,
  };
  private callbacks: ActionCallbacks;
  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundVisibility: () => void;

  constructor(callbacks: ActionCallbacks) {
    this.callbacks = callbacks;
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = this.clearAll.bind(this);
    this.boundVisibility = () => {
      if (document.hidden) this.clearAll();
    };

    window.addEventListener('keydown', this.boundKeyDown, { passive: false });
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundVisibility);
  }

  private handleKeyDown(e: KeyboardEvent) {
    this.callbacks.onFirstInteract();
    const code = e.code;

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!this.keys.has(code)) {
      if (code === 'KeyR') this.callbacks.onReset();
      else if (code === 'KeyC') this.callbacks.onCameraSwitch();
      else if (code === 'Escape' || code === 'KeyP') this.callbacks.onPauseToggle();
      else if (code === 'Enter') this.callbacks.onStartConfirm();
    }

    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code);
  }

  public setTouchControl(control: keyof InputState, pressed: boolean) {
    if (pressed) this.callbacks.onFirstInteract();
    this.touch[control] = pressed;
  }

  public clearAll() {
    this.keys.clear();
    this.touch.throttle = false;
    this.touch.brake = false;
    this.touch.left = false;
    this.touch.right = false;
    this.touch.handbrake = false;
  }

  public getState(): InputState {
    return {
      throttle: this.touch.throttle || this.keys.has('KeyW') || this.keys.has('ArrowUp'),
      brake: this.touch.brake || this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      left: this.touch.left || this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.touch.right || this.keys.has('KeyD') || this.keys.has('ArrowRight'),
      handbrake: this.touch.handbrake || this.keys.has('Space'),
    };
  }

  public dispose() {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundVisibility);
  }
}
