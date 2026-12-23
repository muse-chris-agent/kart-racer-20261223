// Tiny WebAudio synth: engine hum, countdown beeps, pickups, boosts, spins.
// No audio assets; everything is oscillators created on first user gesture.

export class KartAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    // Two detuned saws through a lowpass make a passable little engine.
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    const sub = this.ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 28;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(filter);
    sub.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    sub.start();
    this.subOsc = sub;
  }

  setEngine(speedFrac, racing) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 52 + Math.abs(speedFrac) * 165;
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.06);
    this.subOsc.frequency.setTargetAtTime(f / 2, t, 0.06);
    this.engineGain.gain.setTargetAtTime(racing ? 0.055 : 0.0, t, 0.12);
  }

  tone(freq, dur, type = 'sine', vol = 0.22, delay = 0, slideTo = null) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  beep(final) { this.tone(final ? 880 : 440, final ? 0.45 : 0.18, 'square', 0.16); }
  pickup() { this.tone(660, 0.12, 'triangle', 0.22); this.tone(990, 0.16, 'triangle', 0.22, 0.08); }
  boost() { this.tone(300, 0.4, 'sawtooth', 0.14, 0, 1200); }
  shield() { this.tone(520, 0.3, 'sine', 0.2, 0, 780); }
  shell() { this.tone(900, 0.25, 'square', 0.12, 0, 500); }
  spin() { this.tone(700, 0.5, 'triangle', 0.22, 0, 140); }
  lap() { this.tone(784, 0.14, 'triangle', 0.2); this.tone(1046, 0.22, 'triangle', 0.2, 0.12); }
  finish() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.22, i * 0.16)); }
  bump() { this.tone(120, 0.12, 'sine', 0.25, 0, 60); }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }
}
