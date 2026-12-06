// audio.js — tiny Web Audio synth for the classic dino-game sound effects.
// No external files; everything is generated with oscillators.
export function createAudio() {
  let ctx = null;
  let master = null;
  let muted = false;

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  }

  // one scheduled voice
  function tone(freq, start, dur, type = 'square', peak = 0.25, glideTo = null) {
    if (muted || !ensure()) return;
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (glideTo != null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, glideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  return {
    unlock() { ensure(); },
    get muted() { return muted; },
    set muted(v) {
      muted = !!v;
      if (!muted) ensure(); // resuming the context while unmuting
    },
    jump() {
      // quick rising blip
      tone(320, 0, 0.12, 'square', 0.22, 620);
    },
    milestone() {
      // the classic two-note "ding"
      tone(880, 0, 0.09, 'square', 0.2);
      tone(1175, 0.09, 0.14, 'square', 0.2);
    },
    gameOver() {
      // descending "wah-wah-wah"
      tone(392, 0.00, 0.16, 'square', 0.22);
      tone(311, 0.16, 0.16, 'square', 0.22);
      tone(233, 0.32, 0.30, 'square', 0.22, 180);
    },
    scoreTick() {
      // subtle tick as the score climbs (very quiet)
      tone(1500, 0, 0.03, 'sine', 0.05);
    },
  };
}