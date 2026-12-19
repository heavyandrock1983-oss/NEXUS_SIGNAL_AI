// NEXUS SIGNAL AI — Deriv public market-data WebSocket
// Atualizado para o endpoint público atual documentado da Deriv.
// Somente leitura de dados: não envia ordens nem acessa saldo.
const API_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

let ws = null;
let candles = [];
let ticks = [];
let tickCount = 0;
let reconnectTimer = null;
let heartbeatTimer = null;
let reconnectDelay = 2500;
let manualClose = false;
let currentSymbol = '1HZ100V';
let lastTickTime = 0;
const $ = id => document.getElementById(id);

function setStatus(ok, msg) {
  const el = $('connection');
  if (el) {
    el.textContent = msg;
    el.className = 'status ' + (ok ? 'online' : 'offline');
  }
}
function setConnectLabel(label) {
  const btn = $('connect');
  if (btn) btn.textContent = label;
}
function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  return false;
}
function clearHeartbeat() {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
}
function startHeartbeat() {
  clearHeartbeat();
  // A Deriv recomenda ping periódico para manter conexões persistentes vivas.
  heartbeatTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) send({ ping: 1 });
  }, 25000);
}
function cancelReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
}
function scheduleReconnect() {
  if (manualClose || reconnectTimer) return;
  const delay = reconnectDelay;
  setStatus(false, 'RECONEXÃO EM ' + Math.round(delay / 1000) + 's');
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectDelay = Math.min(reconnectDelay * 1.7, 20000);
    connectDeriv();
  }, delay);
}
function connectDeriv() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  manualClose = false;
  cancelReconnect();
  clearHeartbeat();
  setStatus(false, 'CONECTANDO À DERIV…');
  setConnectLabel('Conectando…');
  try {
    ws = new WebSocket(API_URL);
  } catch (err) {
    setStatus(false, 'FALHA AO ABRIR WEBSOCKET');
    setConnectLabel('Tentar novamente');
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    reconnectDelay = 2500;
    setStatus(true, 'CONECTADO • SOLICITANDO DADOS');
    setConnectLabel('Desconectar');
    startHeartbeat();
    send({ ping: 1 });
    send({ active_symbols: 'brief', req_id: 10 });
    requestCandles();
    subscribeTicks();
  };

  ws.onmessage = event => {
    let data;
    try { data = JSON.parse(event.data); } catch (_) { return; }

    if (data.error) {
      const message = data.error.message || data.error.code || 'Erro API';
      setStatus(false, 'ERRO API: ' + message);
      console.error('Deriv API error:', data.error);
      return;
    }

    if (data.active_symbols) populateSymbols(data.active_symbols);

    if (data.candles && Array.isArray(data.candles)) {
      candles = data.candles.map(c => ({
        epoch: Number(c.epoch), open: Number(c.open),
        high: Number(c.high), low: Number(c.low), close: Number(c.close)
      })).filter(c => Number.isFinite(c.close));
      renderCandles();
      draw();
    }

    if (data.tick && data.tick.quote != null) {
      const price = Number(data.tick.quote);
      if (!Number.isFinite(price)) return;
      const epoch = Number(data.tick.epoch || Date.now() / 1000);
      lastTickTime = Date.now();
      ticks.push({ time: epoch, price });
      if (ticks.length > 300) ticks.shift();
      tickCount++;
      $('price').textContent = price.toFixed(2);
      $('tickcount').textContent = tickCount + ' ticks';
      setStatus(true, 'CONECTADO • DADOS AO VIVO');
      updateMetrics();
      draw();
    }
  };

  ws.onerror = () => {
    setStatus(false, 'ERRO DE REDE / WEBSOCKET');
    console.warn('WebSocket error. O evento close fornecerá o código quando disponível.');
  };

  ws.onclose = event => {
    clearHeartbeat();
    ws = null;
    if (manualClose) {
      setStatus(false, 'DESCONECTADO');
      setConnectLabel('Conectar Deriv');
      return;
    }
    const detail = event.code === 1006
      ? 'CONEXÃO INTERROMPIDA (1006) • TENTANDO'
      : 'CONEXÃO ENCERRADA (' + event.code + ') • TENTANDO';
    setStatus(false, detail);
    setConnectLabel('Reconectando…');
    scheduleReconnect();
  };
}
function subscribeTicks() {
  currentSymbol = $('symbol').value || currentSymbol;
  send({ ticks: currentSymbol, subscribe: 1, req_id: 20 });
}
function populateSymbols(list) {
  const select = $('symbol');
  if (!select || !Array.isArray(list) || !list.length) return;
  const previous = select.value || currentSymbol;
  const options = list.filter(item => item.symbol);
  if (!options.length) return;
  select.innerHTML = '';
  options.forEach(item => {
    const option = document.createElement('option');
    option.value = item.symbol;
    option.textContent = item.display_name || item.symbol;
    select.appendChild(option);
  });
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
  else if ([...select.options].some(option => option.value === '1HZ100V')) select.value = '1HZ100V';
  currentSymbol = select.value || currentSymbol;
}
function requestCandles() {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    setStatus(false, 'CONECTE ANTES DE CARREGAR CANDLES');
    return;
  }
  currentSymbol = $('symbol').value || currentSymbol;
  send({
    ticks_history: currentSymbol,
    end: 'latest',
    count: 250,
    style: 'candles',
    granularity: Number($('granularity').value),
    req_id: 30
  });
}
function ema(values, period) {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let value = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) value = values[i] * k + value * (1 - k);
  return value;
}
function rsi(values, period = 14) {
  if (values.length < period + 1) return null;
  let up = 0, down = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const delta = values[i] - values[i - 1];
    if (delta > 0) up += delta; else down -= delta;
  }
  if (!down) return 100;
  return 100 - 100 / (1 + (up / period) / (down / period));
}
function updateMetrics() {
  const values = ticks.map(item => item.price);
  const e9 = ema(values, 9), e21 = ema(values, 21), r = rsi(values);
  $('ema9').textContent = e9 == null ? '—' : e9.toFixed(3);
  $('ema21').textContent = e21 == null ? '—' : e21.toFixed(3);
  $('rsi').textContent = r == null ? '—' : r.toFixed(1);

  const direction = e9 != null && e21 != null ? (e9 > e21 ? 'ALTA' : e9 < e21 ? 'BAIXA' : 'LATERAL') : '—';
  $('direction').textContent = direction;

  // Sinal experimental de direção para expiração curta (15s), baseado somente
  // em ticks recebidos. Não é probabilidade calibrada nem garantia de acerto.
  const now = ticks.length ? Number(ticks[ticks.length - 1].time) : 0;
  const last = values.length ? values[values.length - 1] : null;
  const at15 = ticks.find(item => Number(item.time) >= now - 15 && Number(item.time) <= now - 12);
  const at5 = ticks.find(item => Number(item.time) >= now - 6 && Number(item.time) <= now - 3);
  let forecast = 'AGUARDAR', strength = 0;
  if (last != null && at15 && at5 && e9 != null && e21 != null && r != null) {
    const momentum15 = last - at15.price;
    const momentum5 = last - at5.price;
    let score = 0;
    if (momentum15 > 0) score++; else if (momentum15 < 0) score--;
    if (momentum5 > 0) score++; else if (momentum5 < 0) score--;
    if (e9 > e21) score++; else if (e9 < e21) score--;
    if (r >= 52 && r < 70) score++; else if (r <= 48 && r > 30) score--;
    if (score >= 3) { forecast = 'CALL 15s'; strength = score; }
    else if (score <= -3) { forecast = 'PUT 15s'; strength = Math.abs(score); }
  }
  $('signal').textContent = forecast === 'AGUARDAR' ? 'AGUARDAR' : forecast + ' • força ' + strength + '/4';
  $('signal').className = forecast.startsWith('CALL') ? 'up' : forecast.startsWith('PUT') ? 'down' : 'neutral';

  if (values.length > 1) {
    const change = values[values.length - 1] - values[values.length - 2];
    $('change').textContent = (change >= 0 ? '+' : '') + change.toFixed(3);
    $('change').className = change >= 0 ? 'up' : 'down';
  }
}
function draw() {
  const canvas = $('chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const width = canvas.clientWidth || 300, height = 220, dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr; canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
  if (ticks.length < 2) return;
  const values = ticks.map(t => t.price), min = Math.min(...values), max = Math.max(...values), range = max - min || 1;
  const y = value => height - 12 - (value - min) / range * (height - 24);
  const x = i => i / (values.length - 1) * (width - 10) + 5;
  ctx.strokeStyle = '#19d5e5'; ctx.lineWidth = 2; ctx.beginPath();
  values.forEach((value, i) => i ? ctx.lineTo(x(i), y(value)) : ctx.moveTo(x(i), y(value))); ctx.stroke();
  [[9, '#ffd35a'], [21, '#a58aff']].forEach(([period, color]) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath(); let points = [];
    for (let i = 0; i < values.length; i++) {
      const v = ema(values.slice(0, i + 1), period);
      if (v != null) points.push([i, v]);
    }
    points.forEach((point, i) => i ? ctx.lineTo(x(point[0]), y(point[1])) : ctx.moveTo(x(point[0]), y(point[1])));
    ctx.stroke();
  });
}
function renderCandles() {
  const body = $('candles');
  if (!body) return;
  if (!candles.length) {
    body.innerHTML = '<tr><td colspan="5">Nenhum candle carregado</td></tr>';
    return;
  }
  body.innerHTML = candles.slice(-60).reverse().map(c => {
    const time = new Date(c.epoch * 1000).toLocaleTimeString('pt-BR');
    return `<tr><td>${time}</td><td>${c.open}</td><td>${c.high}</td><td>${c.low}</td><td>${c.close}</td></tr>`;
  }).join('');
}
function exportCSV() {
  if (!candles.length) { alert('Carregue candles antes de exportar.'); return; }
  const rows = [['epoch','hora_local','open','high','low','close']];
  candles.forEach(c => rows.push([c.epoch, new Date(c.epoch * 1000).toLocaleString('pt-BR'), c.open, c.high, c.low, c.close]));
  const csv = rows.map(row => row.map(value => `"${String(value).replace(/"/g,'""')}"`).join(';')).join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = 'nexus_deriv_candles.csv'; a.click(); URL.revokeObjectURL(url);
}
function disconnect() {
  manualClose = true;
  cancelReconnect();
  clearHeartbeat();
  if (ws) {
    const old = ws;
    ws = null;
    old.onclose = null;
    try { old.close(1000, 'User disconnected'); } catch (_) {}
  }
  setStatus(false, 'DESCONECTADO');
  setConnectLabel('Conectar Deriv');
}
$('connect').addEventListener('click', () => {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) disconnect();
  else connectDeriv();
});
$('load').addEventListener('click', requestCandles);
$('symbol').addEventListener('change', () => {
  currentSymbol = $('symbol').value;
  ticks = []; tickCount = 0; candles = [];
  $('tickcount').textContent = '0 ticks';
  $('price').textContent = '—'; $('change').textContent = '—';
  renderCandles(); updateMetrics(); draw();
  if (ws && ws.readyState === WebSocket.OPEN) {
    send({ forget: 20 });
    requestCandles();
    subscribeTicks();
  }
});
$('granularity').addEventListener('change', () => {
  candles = []; renderCandles(); draw();
  if (ws && ws.readyState === WebSocket.OPEN) requestCandles();
});
$('csv').addEventListener('click', exportCSV);
window.addEventListener('online', () => {
  if (!ws || ws.readyState !== WebSocket.OPEN) connectDeriv();
});
window.addEventListener('offline', () => setStatus(false, 'SEM INTERNET • AGUARDANDO'));
renderCandles();
draw();
