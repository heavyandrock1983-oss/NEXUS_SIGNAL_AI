// NEXUS SIGNAL AI — Deriv public market-data connection
// Uses Deriv's documented legacy WebSocket v3 public market-data API.
const API_URL = 'wss://ws.derivws.com/websockets/v3?app_id=1089';
let ws = null;
let ticks = [];
let candles = [];
let tickCount = 0;
let symbol = '1HZ100V';
let reconnectTimer = null;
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
function connectDeriv() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    if (ws.readyState === WebSocket.OPEN) {
      try { send({ forget_all: 'ticks' }); } catch (_) {}
      ws.close(1000, 'User disconnected');
    }
    return;
  }
  clearTimeout(reconnectTimer);
  setStatus(false, 'CONECTANDO…');
  setConnectLabel('Conectando…');
  try {
    ws = new WebSocket(API_URL);
  } catch (err) {
    setStatus(false, 'FALHA AO INICIAR');
    setConnectLabel('Conectar Deriv');
    alert('Não foi possível iniciar o WebSocket. Verifique se o navegador está atualizado e se a internet permite conexões WebSocket.');
    return;
  }
  ws.onopen = () => {
    setStatus(true, 'CONECTADO • SOLICITANDO DADOS');
    setConnectLabel('Desconectar');
    send({ ping: 1 });
    send({ active_symbols: 'brief', product_type: 'basic', req_id: 10 });
    startTickSubscription();
    loadCandles();
  };
  ws.onmessage = event => {
    let data;
    try { data = JSON.parse(event.data); } catch (e) { return; }
    if (data.error) {
      const message = data.error.message || 'Erro retornado pela Deriv';
      setStatus(false, 'ERRO: ' + message);
      console.error('Deriv API error:', data.error);
      return;
    }
    if (data.active_symbols) populateSymbols(data.active_symbols);
    if (data.candles) {
      candles = data.candles.map(c => ({ epoch: Number(c.epoch), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) }));
      renderCandles();
    }
    if (data.tick) {
      const price = Number(data.tick.quote);
      if (!Number.isFinite(price)) return;
      ticks.push({ time: Number(data.tick.epoch), price });
      if (ticks.length > 250) ticks.shift();
      tickCount++;
      $('price').textContent = price.toFixed(Number(data.tick.pip_size ?? 2));
      $('tickcount').textContent = tickCount + ' ticks';
      setStatus(true, 'CONECTADO • DADOS AO VIVO');
      updateMetrics();
      draw();
    }
  };
  ws.onerror = () => {
    setStatus(false, 'ERRO DE REDE / WEBSOCKET');
    setConnectLabel('Tentar conectar novamente');
  };
  ws.onclose = event => {
    setStatus(false, event.code === 1000 ? 'DESCONECTADO' : 'CONEXÃO ENCERRADA (' + event.code + ')');
    setConnectLabel('Conectar Deriv');
  };
}
function startTickSubscription() {
  symbol = $('symbol').value || symbol;
  send({ ticks: symbol, subscribe: 1, req_id: 20 });
}
function populateSymbols(list) {
  const select = $('symbol');
  if (!select || !Array.isArray(list) || !list.length) return;
  const old = select.value || symbol;
  select.innerHTML = '';
  list.filter(item => item.symbol).forEach(item => {
    const option = document.createElement('option');
    option.value = item.symbol;
    option.textContent = item.display_name || item.symbol;
    select.appendChild(option);
  });
  if ([...select.options].some(option => option.value === old)) select.value = old;
  else if ([...select.options].some(option => option.value === '1HZ100V')) select.value = '1HZ100V';
  symbol = select.value || symbol;
}
function loadCandles() {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    setStatus(false, 'CONECTE ANTES DE CARREGAR CANDLES');
    return;
  }
  symbol = $('symbol').value || symbol;
  send({ forget_all: 'candles' });
  send({ ticks_history: symbol, end: 'latest', count: 300, granularity: Number($('granularity').value), style: 'candles', req_id: 30 });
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
  $('signal').textContent = direction;
  $('signal').className = direction === 'ALTA' ? 'up' : direction === 'BAIXA' ? 'down' : 'neutral';
  if (values.length > 1) {
    const change = values.at(-1) - values.at(-2);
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
    for (let i = 0; i < values.length; i++) { const v = ema(values.slice(0, i + 1), period); if (v != null) points.push([i, v]); }
    points.forEach((point, i) => i ? ctx.lineTo(x(point[0]), y(point[1])) : ctx.moveTo(x(point[0]), y(point[1]))); ctx.stroke();
  });
}
function renderCandles() {
  const body = $('candles'); if (!body) return;
  body.innerHTML = '';
  candles.slice(-40).reverse().forEach(candle => {
    const row = document.createElement('tr');
    const time = new Date(candle.epoch * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    row.innerHTML = `<td>${time}</td><td>${candle.open}</td><td>${candle.high}</td><td>${candle.low}</td><td class="${candle.close >= candle.open ? 'up' : 'down'}">${candle.close}</td>`;
    body.appendChild(row);
  });
}
$('connect').addEventListener('click', connectDeriv);
$('symbol').addEventListener('change', () => { symbol = $('symbol').value; send({ forget_all: 'ticks' }); startTickSubscription(); loadCandles(); });
$('granularity').addEventListener('change', loadCandles);
$('load').addEventListener('click', loadCandles);
$('csv').addEventListener('click', () => {
  if (!candles.length) { alert('Carregue os candles primeiro.'); return; }
  const csv = 'epoch,time,open,high,low,close\n' + candles.map(c => `${c.epoch},${new Date(c.epoch * 1000).toISOString()},${c.open},${c.high},${c.low},${c.close}`).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const link = document.createElement('a'); link.href = url; link.download = 'nexus_deriv_candles.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener('resize', draw);
setStatus(false, 'DESCONECTADO');
setConnectLabel('Conectar Deriv');
