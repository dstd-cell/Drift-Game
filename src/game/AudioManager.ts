export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private squealGain: GainNode | null = null;
  private squealFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private initialized = false;
  private muted = false;
  private volume = 0.7;

  public unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Build shared white-noise buffer for tire squeal, wind ambience, crashes
      const bufLen = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // 1. Engine synth (dual oscillators through low-pass exhaust resonance filter)
      const engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 320;
      engFilter.Q.value = 2.8;

      const engGain = ctx.createGain();
      engGain.gain.value = 0.0001;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 55;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 110;

      osc1.connect(engFilter);
      osc2.connect(engFilter);
      engFilter.connect(engGain);
      engGain.connect(master);

      osc1.start();
      osc2.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.engineFilter = engFilter;
      this.engineGain = engGain;

      // 2. Tire squeal loop (bandpass filtered noise)
      const squealSrc = ctx.createBufferSource();
      squealSrc.buffer = buf;
      squealSrc.loop = true;

      const sqFilter = ctx.createBiquadFilter();
      sqFilter.type = 'bandpass';
      sqFilter.frequency.value = 1480;
      sqFilter.Q.value = 7.5;

      const sqGain = ctx.createGain();
      sqGain.gain.value = 0.0001;

      squealSrc.connect(sqFilter);
      sqFilter.connect(sqGain);
      sqGain.connect(master);
      squealSrc.start();

      this.squealFilter = sqFilter;
      this.squealGain = sqGain;

      // 3. Subtle racing wind / outdoor ambience
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 420;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.025;

      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();
      this.windGain = windGain;

      this.initialized = true;
    } catch {
      // gracefully degrade if Web Audio unavailable
    }
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public setPaused(paused: boolean) {
    if (!this.ctx || !this.engineGain || !this.squealGain) return;
    const t = this.ctx.currentTime;
    if (paused) {
      this.engineGain.gain.setTargetAtTime(0.0001, t, 0.06);
      this.squealGain.gain.setTargetAtTime(0.0001, t, 0.04);
    }
  }

  public update(params: {
    active: boolean;
    rpm: number;
    maxRpm: number;
    speedMs: number;
    throttle: boolean;
    slipIntensity: number;
    handbrake: boolean;
  }) {
    if (!this.initialized || !this.ctx || !this.engineOsc1 || !this.engineOsc2 || !this.engineGain || !this.engineFilter || !this.squealGain || !this.squealFilter || !this.windGain) {
      return;
    }
    const t = this.ctx.currentTime;
    if (!params.active) {
      this.engineGain.gain.setTargetAtTime(0.0001, t, 0.12);
      this.squealGain.gain.setTargetAtTime(0.0001, t, 0.08);
      this.windGain.gain.setTargetAtTime(0.015, t, 0.15);
      return;
    }

    const rpmNorm = Math.max(0, Math.min(1, (params.rpm - 800) / (params.maxRpm - 800)));
    // Pitch tracks realistic sporty inline-6 RPM sweep
    const baseFreq = 46 + rpmNorm * 148;
    this.engineOsc1.frequency.setTargetAtTime(baseFreq, t, 0.04);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.995, t, 0.04);
    this.engineFilter.frequency.setTargetAtTime(240 + rpmNorm * 1350 + (params.throttle ? 420 : 0), t, 0.05);
    const engLevel = 0.055 + (params.throttle ? 0.085 : 0.03) + rpmNorm * 0.05;
    this.engineGain.gain.setTargetAtTime(engLevel, t, 0.05);

    // Tire squeal proportional to slip intensity and speed
    const sqActive = params.speedMs > 3.5 && (params.slipIntensity > 0.14 || params.handbrake);
    const sqTarget = sqActive
      ? Math.min(0.14, (params.slipIntensity * 0.11 + (params.handbrake ? 0.04 : 0)) * Math.min(1, params.speedMs / 10))
      : 0.0001;
    this.squealGain.gain.setTargetAtTime(sqTarget, t, 0.045);
    this.squealFilter.frequency.setTargetAtTime(1280 + rpmNorm * 340 + (params.handbrake ? 220 : 0), t, 0.05);

    // Wind noise scales with vehicle speed
    const windLevel = 0.02 + Math.min(0.08, params.speedMs * 0.0014);
    this.windGain.gain.setTargetAtTime(windLevel, t, 0.1);
  }

  public playGearShift(shiftUp: boolean) {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(shiftUp ? 190 : 140, t);
    osc.frequency.exponentialRampToValueAtTime(shiftUp ? 72 : 95, t + 0.09);
    g.gain.setValueAtTime(0.16, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  public playImpact(strength: number) {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const t = this.ctx.currentTime;
    const amp = Math.max(0.08, Math.min(0.45, strength * 0.45));

    // Low thud
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(125, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.18);
    og.gain.setValueAtTime(amp, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.24);

    // Metallic crunch burst
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.noiseBuffer;
    const nFilter = this.ctx.createBiquadFilter();
    nFilter.type = 'bandpass';
    nFilter.frequency.value = 900;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(amp * 0.55, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    nSrc.connect(nFilter);
    nFilter.connect(ng);
    ng.connect(this.masterGain);
    nSrc.start(t);
    nSrc.stop(t + 0.16);
  }

  public playBankChime() {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, t);
    osc.frequency.setValueAtTime(659.25, t + 0.06);
    g.gain.setValueAtTime(0.09, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.24);
  }

  public dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.initialized = false;
  }
}
