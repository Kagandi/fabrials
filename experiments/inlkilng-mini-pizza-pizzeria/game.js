// Slice & Dice Pizzeria — game logic (vanilla JS, no dependencies)
const TOPPINGS = [
  { id: 'pepperoni', icon: '🔴', name: 'Pepperoni', price: 4 },
  { id: 'mushroom', icon: '🍄', name: 'Mushroom', price: 3 },
  { id: 'olive', icon: '🫒', name: 'Olive', price: 3 },
  { id: 'basil', icon: '🌿', name: 'Basil', price: 3 },
  { id: 'cheese', icon: '🧀', name: 'Extra Cheese', price: 2 },
];
const BASES = {
  classic: { name: 'Classic', price: 6, bakeTime: 4000 },
  thin: { name: 'Thin', price: 5, bakeTime: 3000 },
  stuffed: { name: 'Stuffed', price: 8, bakeTime: 5200 },
};
const NAMES = ['Marco','Luigi','Rosa','Tony','Giulia','Enzo','Anna','Piero','Nina','Sal','Lucia','Aldo'];
const FACES = ['🧑','👨','👩','🧑‍🦱','🧔','👵','👱','👲'];
const DAY_LENGTH = 120;
const GOAL = 150;
const MAX_CUSTOMERS = 4;

const state = {
  money: 0, served: 0, missed: 0, timeLeft: DAY_LENGTH,
  customers: [], nextId: 1,
  build: { base: 'classic', toppings: [] },
  oven: null, // { pizza, startTime, duration }
  readyPizza: null,
  running: false,
  lastTs: null,
  spawnTimer: 0,
};

// DOM refs
const $ = id => document.getElementById(id);
const moneyEl = $('money'), timerEl = $('timer'), servedEl = $('served');
const queueEl = $('queue'), toastEl = $('toast');
const bakeBtn = $('bake-btn'), clearBtn = $('clear-btn');
const pizzaDisplay = $('pizza-display'), buildInfo = $('build-info');
const ovenPizzaEl = $('oven-pizza'), ovenProgressBar = $('oven-progress-bar'), ovenStatus = $('oven-status');
const readyPizzaEl = $('ready-pizza'), readyLabel = $('ready-label');

// --- Pizza rendering (DOM-based) ---
function renderPizza(el, pizza, size) {
  el.innerHTML = '';
  const p = document.createElement('div');
  p.className = 'pizza ' + pizza.base;
  // pseudo-random topping placement from seed (stable per pizza)
  let seed = 0;
  const topsKey = pizza.toppings.join(',') + pizza.base;
  for (const ch of topsKey) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rand = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
  pizza.toppings.forEach((tid, i) => {
    const t = TOPPINGS.find(t => t.id === tid);
    const count = tid === 'cheese' ? 6 : 4;
    for (let j = 0; j < count; j++) {
      const s = document.createElement('span');
      s.className = 'topping';
      s.textContent = t.icon;
      const angle = rand() * Math.PI * 2;
      const r = rand() * 32;
      const x = 50 + Math.cos(angle) * r;
      const y = 50 + Math.sin(angle) * r;
      s.style.left = x + '%';
      s.style.top = y + '%';
      s.style.fontSize = (tid === 'cheese' ? 12 : 15) + 'px';
      p.appendChild(s);
    }
  });
  el.appendChild(p);
}

function pizzaValue(pizza) {
  return BASES[pizza.base].price + pizza.toppings.reduce((s, id) => s + TOPPINGS.find(t => t.id === id).price, 0);
}

// --- Toppings UI ---
const toppingGrid = $('topping-grid');
TOPPINGS.forEach(t => {
  const b = document.createElement('button');
  b.className = 'topping-btn';
  b.title = t.name;
  b.textContent = t.icon;
  b.dataset.id = t.id;
  b.addEventListener('click', () => toggleTopping(t.id));
  toppingGrid.appendChild(b);
});
document.querySelectorAll('.base-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.base-btn').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    state.build.base = btn.dataset.base;
    renderBuild();
  });
});
function toggleTopping(id) {
  const arr = state.build.toppings;
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1); else arr.push(id);
  renderBuild();
}
function renderBuild() {
  document.querySelectorAll('.topping-btn').forEach(b => b.classList.toggle('active', state.build.toppings.includes(b.dataset.id)));
  renderPizza(pizzaDisplay, state.build);
  const b = BASES[state.build.base];
  const value = pizzaValue(state.build);
  buildInfo.innerHTML = `<b>${b.name}</b> · $${value}<br>${state.build.toppings.length ? state.build.toppings.map(id => TOPPINGS.find(t=>t.id===id).name).join(', ') : 'No toppings'}`;
  bakeBtn.disabled = state.build.toppings.length === 0 || state.oven || state.readyPizza;
}
clearBtn.addEventListener('click', () => {
  state.build.toppings = [];
  state.build.base = 'classic';
  document.querySelectorAll('.base-btn').forEach(b => b.classList.toggle('selected', b.dataset.base === 'classic'));
  renderBuild();
});

// --- Customers ---
function makeOrder() {
  const nTop = 1 + Math.floor(Math.random() * 3); // 1-3 toppings
  const pool = [...TOPPINGS].sort(() => Math.random() - 0.5);
  const toppings = pool.slice(0, nTop).map(t => t.id);
  const base = Object.keys(BASES)[Math.floor(Math.random() * 3)];
  return { base, toppings };
}
function spawnCustomer() {
  if (state.customers.length >= MAX_CUSTOMERS) return;
  const order = makeOrder();
  const patience = 25000 + Math.random() * 15000 - (DAY_LENGTH - state.timeLeft) * 60;
  const cust = {
    id: state.nextId++,
    name: NAMES[Math.floor(Math.random() * NAMES.length)],
    face: FACES[Math.floor(Math.random() * FACES.length)],
    order,
    patience,
    maxPatience: patience,
    reward: pizzaValue(order) + 2 + Math.floor(Math.random() * 5),
  };
  state.customers.push(cust);
  renderQueue();
}
function renderQueue() {
  queueEl.innerHTML = '';
  state.customers.forEach(c => {
    const el = document.createElement('div');
    el.className = 'customer' + (c.patience / c.maxPatience < 0.3 ? ' angry' : '');
    el.dataset.id = c.id;
    const tops = c.order.toppings.map(id => {
      const t = TOPPINGS.find(t => t.id === id);
      return `<span class="order-icon" title="${t.name}">${t.icon}</span>`;
    }).join('');
    el.innerHTML = `
      <div class="cust-face">${c.face}</div>
      <div class="cust-name">${c.name} · ${BASES[c.order.base].name}</div>
      <div class="order">${tops}</div>
      <div class="patience"><div class="patience-bar" style="width:${(c.patience / c.maxPatience * 100).toFixed(1)}%"></div></div>
      <div style="font-size:.7rem;color:#c9a37e;margin-top:4px">$${c.reward}</div>`;
    const bar = el.querySelector('.patience-bar');
    const pct = c.patience / c.maxPatience;
    bar.style.background = pct > 0.5 ? '#6fdc73' : pct > 0.3 ? '#ffc857' : '#ff5544';
    el.addEventListener('click', () => serveCustomer(c.id));
    queueEl.appendChild(el);
  });
}

// --- Oven / serving ---
bakeBtn.addEventListener('click', () => {
  if (state.oven || state.readyPizza) return;
  if (state.build.toppings.length === 0) return;
  const pizza = { base: state.build.base, toppings: [...state.build.toppings] };
  state.oven = { pizza, startTime: performance.now(), duration: BASES[pizza.base].bakeTime };
  state.build.toppings = [];
  renderBuild();
  ovenStatus.textContent = 'Baking…';
  ovenPizzaEl.classList.remove('hidden');
  renderPizza(ovenPizzaEl, pizza);
  bakeBtn.disabled = true;
});

function serveCustomer(id) {
  if (!state.readyPizza) { toast('No finished pizza! Bake one first.'); return; }
  const idx = state.customers.findIndex(c => c.id === id);
  if (idx < 0) return;
  const cust = state.customers[idx];
  const ok = pizzaMatches(state.readyPizza, cust.order);
  if (ok) {
    state.money += cust.reward;
    state.served++;
    toast(`✅ ${cust.name} paid $${cust.reward}!`);
  } else {
    toast(`❌ Wrong order for ${cust.name}! (wanted ${orderDesc(cust.order)})`);
    state.missed++;
  }
  state.customers.splice(idx, 1);
  state.readyPizza = null;
  renderQueue(); renderReady(); renderBuild();
  updateStats();
}
function pizzaMatches(a, b) {
  if (a.base !== b.base) return false;
  if (a.toppings.length !== b.toppings.length) return false;
  return a.toppings.every(t => b.toppings.includes(t));
}
function orderDesc(o) {
  return `${BASES[o.base].name} + ${o.toppings.map(id => TOPPINGS.find(t=>t.id===id).name).join(', ')}`;
}

function renderReady() {
  if (state.readyPizza) {
    readyPizzaEl.classList.remove('hidden');
    renderPizza(readyPizzaEl, state.readyPizza);
    readyLabel.textContent = 'Click a customer to serve';
  } else {
    readyPizzaEl.classList.add('hidden');
    readyLabel.textContent = 'No ready pizza';
  }
}

function toast(msg) {
  const d = document.createElement('div');
  d.className = 'toast-msg';
  d.textContent = msg;
  toastEl.appendChild(d);
  setTimeout(() => d.remove(), 2500);
}

function updateStats() {
  moneyEl.textContent = state.money;
  timerEl.textContent = Math.ceil(state.timeLeft);
  servedEl.textContent = state.served;
}

// --- Game loop ---
function loop(ts) {
  if (!state.running) return;
  if (!state.lastTs) state.lastTs = ts;
  const dt = ts - state.lastTs;
  state.lastTs = ts;

  state.timeLeft -= dt / 1000;
  if (state.timeLeft <= 0) { state.timeLeft = 0; endGame(); return; }

  // oven
  if (state.oven) {
    const elapsed = ts - state.oven.startTime;
    const pct = Math.min(1, elapsed / state.oven.duration);
    ovenProgressBar.style.width = (pct * 100) + '%';
    if (pct >= 1) {
      state.readyPizza = state.oven.pizza;
      state.oven = null;
      ovenPizzaEl.classList.add('hidden');
      ovenProgressBar.style.width = '0%';
      ovenStatus.textContent = 'Oven empty';
      renderReady(); renderBuild();
      toast('✅ Pizza is ready!');
    }
  }

  // customers patience
  state.customers.forEach(c => { c.patience -= dt; });
  const before = state.customers.length;
  state.customers = state.customers.filter(c => c.patience > 0);
  if (state.customers.length < before) {
    state.missed += before - state.customers.length;
    toast('😠 A customer left angry!');
    renderQueue();
  }
  state._queueTick = (state._queueTick || 0) + dt;
  if (state._queueTick >= 200) { state._queueTick = 0; renderQueue(); }

  // spawning
  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0 && state.customers.length < MAX_CUSTOMERS) {
    spawnCustomer();
    state.spawnTimer = 2500 + Math.random() * 3500;
  }

  updateStats();
  requestAnimationFrame(loop);
}

function endGame() {
  state.running = false;
  const won = state.money >= GOAL;
  $('end-title').textContent = won ? '🎉 Shift Complete!' : '⏰ Shift Over';
  $('end-summary').innerHTML = `Earned <b>$${state.money}</b> (goal $${GOAL})<br>Served: ${state.served} · Lost: ${state.missed}`;
  $('end-screen').classList.remove('hidden');
}

function startGame() {
  state.money = 0; state.served = 0; state.missed = 0;
  state.timeLeft = DAY_LENGTH;
  state.customers = []; state.nextId = 1;
  state.build = { base: 'classic', toppings: [] };
  state.oven = null; state.readyPizza = null;
  state.running = true; state.lastTs = null; state.spawnTimer = 0;
  $('start-screen').classList.add('hidden');
  $('end-screen').classList.add('hidden');
  document.querySelectorAll('.base-btn').forEach(b => b.classList.toggle('selected', b.dataset.base === 'classic'));
  ovenPizzaEl.classList.add('hidden'); ovenProgressBar.style.width = '0%'; ovenStatus.textContent = 'Oven empty';
  renderBuild(); renderQueue(); renderReady(); updateStats();
  requestAnimationFrame(loop);
}

$('start-btn').addEventListener('click', startGame);
$('restart-btn').addEventListener('click', startGame);
renderBuild(); renderReady(); updateStats();
