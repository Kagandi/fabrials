// Thin bindings over the DOM elements defined in index.html.

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.speed = $('speed');
    this.gear = $('gear');
    this.lapCount = $('lapCount');
    this.curTime = $('curTime');
    this.lastTime = $('lastTime');
    this.bestTime = $('bestTime');
    this.toastEl = $('toast');
    this.warn = $('warn');
    this.sndState = $('sndState');
    this._toastTimer = 0;
  }

  updateSpeed(kmh, gear) {
    this.speed.textContent = Math.round(kmh);
    this.gear.textContent = gear;
  }

  updateLap(laps, curMs, lastMs, bestMs) {
    this.lapCount.textContent = laps;
    this.curTime.textContent = formatMs(curMs);
    if (lastMs !== null) this.lastTime.textContent = formatMs(lastMs);
    if (bestMs !== null) this.bestTime.textContent = formatMs(bestMs);
  }

  toast(text, seconds = 2) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), seconds * 1000);
  }

  setWarn(show) {
    this.warn.classList.toggle('show', show);
  }

  setSound(on) {
    this.sndState.textContent = on ? '(on)' : '(off)';
  }
}

export function formatMs(ms) {
  if (ms === null || !isFinite(ms)) return '--:--.---';
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const msr = Math.floor(ms % 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(msr).padStart(3, '0')}`;
}