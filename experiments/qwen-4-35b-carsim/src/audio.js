// Engine sound synthesized with WebAudio — no audio files needed (offline!).
// Two detuned oscillators through a lowpass filter; pitch and volume track
// the car's speed and throttle. Off until the player presses M (browsers
// require a user gesture before audio can start).

export class EngineAudio {
  constructor() {
    this.enabled = false;
    this.ctx = null;
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled && !this.ctx) this._setup();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    if (!this.enabled && this.master) {
      this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
    return this.enabled;
  }

  _setup() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0;

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 500;
    this.filter.Q.value = 2;

    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'square';
    this.osc2.detune.value = -1200; // an octave+ down for body

    const g2 = ctx.createGain();
    g2.gain.value = 0.4;

    this.osc1.connect(this.filter);
    this.osc2.connect(g2).connect(this.filter);
    this.filter.connect(this.master).connect(ctx.destination);

    this.osc1.start();
    this.osc2.start();
  }

  /** speed01: 0..1 of top speed, throttle: 0..1 */
  update(speed01, throttle, offRoad) {
    if (!this.enabled || !this.ctx) return;
    const t = this.ctx.currentTime;
    const rev = 0.15 + speed01 * 0.85;
    const base = 55 + rev * 170;
    this.osc1.frequency.setTargetAtTime(base, t, 0.08);
    this.osc2.frequency.setTargetAtTime(base * 0.5, t, 0.08);
    this.filter.frequency.setTargetAtTime(350 + speed01 * 1600 + throttle * 300, t, 0.1);
    const vol = 0.05 + throttle * 0.08 + speed01 * 0.04 + (offRoad ? 0.03 : 0);
    this.master.gain.setTargetAtTime(Math.min(vol, 0.22), t, 0.08);
  }
}