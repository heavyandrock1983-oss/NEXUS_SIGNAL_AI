// NEXUS SIGNAL AI — Deriv public market-data WebSocket
// Melhorias: dados robustos, previsão probabilística de 15s, filtros e reconexão.
// Somente leitura de dados: não envia ordens nem acessa saldo.
const API_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

let ws = null;
let candles = [], ticks = [];
let tickCount = 0, reconnectTimer = null, heartbeatTimer = null;
let reconnectDelay = 2500, manualClose = false;
let currentSymbol = '1HZ100V', lastTickTime = 0;
const FORECAST_SECONDS = 15;
const $ = id => document.getElementById(id);

function setStatus(ok, msg) {
  const el = $('connection');
  if (el) { el.textContent = msg; el.className = 'status ' + (ok ? 'online' : 'offline'); }
}
function setConnectLabel(label) { const btn = $('connect'); if (btn) btn.textContent = label; }
function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(obj)); return true; }
  return false;
}
function clearHeartbeat() { if (heartbeatTimer) clearInterval(heartbeatTimer); heartbeatTimer = null; }
function startHeartbeat() {
  clearHeartbeat();
  heartbeatTimer = setInterval(() => { if (ws && ws.readyState === WebSocket.OPEN) send({ ping: 1 }); }, 25000);
}
function cancelReconnect() { if (reconnectTimer) clearTimeout(reconnectTimer); reconnectTimer = null; }
function scheduleReconnect() {
  if (manualClose || reconnectTimer) return;
  const delay = reconnectDelay;
  setStatus(false, 'RECONEXÃO EM ' + Math.round(delay / 1000) + 's');
  reconnectTimer = setTimeout(() => { reconnectTimer = null; reconnectDelay = Math.min(reconnectDelay * 1.7, 20000); connectDeriv(); }, delay);
}
function connectDeriv() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  manualClose = false; cancelReconnect(); clearHeartbeat();
  setStatus(false, 'CONECTANDO À DERIV…'); setConnectLabel('Conectando…');
  try { ws = new WebSocket(API_URL); }
  catch (err) { setStatus(false, 'FALHA AO ABRIR WEBSOCKET'); setConnectLabel('Tentar novamente'); scheduleReconnect(); return; }

  ws.onopen = () => {
    reconnectDelay = 2500; setStatus(true, 'CONECTADO • SOLICITANDO DADOS'); setConnectLabel('Desconectar');
    startHeartbeat(); send({ ping: 1 }); send({ active_symbols: 'brief', req_id: 10 });
    requestCandles(); subscribeTicks();
  };
  ws.onmessage = event => {
    let data; try { data = JSON.parse(event.data); } catch (_) { return; }
    if (data.error) {
      setStatus(false, 'ERRO API: ' + (data.error.message || data.error.code || 'Erro API'));
      console.error('Deriv API error:', data.error); return;
    }
    if (data.active_symbols) populateSymbols(data.active_symbols);
    if (Array.isArray(data.candles)) {
      candles = data.candles.map(c => ({ epoch:Number(c.epoch), open:Number(c.open), high:Number(c.high), low:Number(c.low), close:Number(c.close) }))
        .filter(c => Number.isFinite(c.close));
      renderCandles(); draw();
    }
    if (data.tick && data.tick.quote != null) {
      const price = Number(data.tick.quote); if (!Number.isFinite(price)) return;
      const epoch = Number(data.tick.epoch || Date.now()/1000);
      lastTickTime = Date.now();
      ticks.push({ time:epoch, received:Date.now(), price });
      if (ticks.length > 1200) ticks.shift();
      tickCount++;
      if ($('price')) $('price').textContent = price.toFixed(2);
      if ($('tickcount')) $('tickcount').textContent = tickCount + ' ticks';
      setStatus(true, 'CONECTADO • DADOS AO VIVO');
      updateMetrics(); draw();
    }
  };
  ws.onerror = () => { setStatus(false, 'ERRO DE REDE / WEBSOCKET'); console.warn('WebSocket error; close event may provide code.'); };
  ws.onclose = event => {
    clearHeartbeat(); ws = null;
    if (manualClose) { setStatus(false, 'DESCONECTADO'); setConnectLabel('Conectar Deriv'); return; }
    setStatus(false, event.code === 1006 ? 'CONEXÃO INTERROMPIDA (1006) • TENTANDO' : 'CONEXÃO ENCERRADA (' + event.code + ') • TENTANDO');
    setConnectLabel('Reconectando…'); scheduleReconnect();
  };
}
function subscribeTicks() {
  currentSymbol = $('symbol')?.value || currentSymbol;
  send({ ticks: currentSymbol, subscribe: 1, req_id: 20 });
}
function populateSymbols(list) {
  const select = $('symbol'); if (!select || !Array.isArray(list) || !list.length) return;
  const previous = select.value || currentSymbol, options = list.filter(item => item.symbol);
  if (!options.length) return;
  select.innerHTML = '';
  options.forEach(item => { const option = document.createElement('option'); option.value = item.symbol; option.textContent = item.display_name || item.symbol; select.appendChild(option); });
  if ([...select.options].some(o => o.value === previous)) select.value = previous;
  else if ([...select.options].some(o => o.value === '1HZ100V')) select.value = '1HZ100V';
  currentSymbol = select.value || currentSymbol;
}
function requestCandles() {
  if (!ws || ws.readyState !== WebSocket.OPEN) { setStatus(false, 'CONECTE ANTES DE CARREGAR CANDLES'); return; }
  currentSymbol = $('symbol')?.value || currentSymbol;
  send({ ticks_history:currentSymbol, end:'latest', count:250, style:'candles', granularity:Number($('granularity')?.value || 60), req_id:30 });
}
function ema(values, period) {
  if (values.length < period) return null;
  const k = 2/(period+1); let value = values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  for (let i=period;i<values.length;i++) value = values[i]*k + value*(1-k);
  return value;
}
function rsi(values, period=14) {
  if (values.length < period+1) return null;
  let up=0, down=0;
  for (let i=values.length-period;i<values.length;i++) { const d=values[i]-values[i-1]; if(d>0) up+=d; else down-=d; }
  if (!down) return 100; if (!up) return 0;
  return 100-100/(1+(up/period)/(down/period));
}
function getForecast() {
  // Use real elapsed time, not a fixed number of ticks; avoids treating tick frequency as clock time.
  const now = Date.now(), recent = ticks.filter(t => now-t.received <= 60000);
  if (recent.length < 25 || now-lastTickTime > 5000) return { side:'AGUARDAR', confidence:0, expected:0, reason:'Aguardando ticks suficientes ou atualização recente.' };
  const prices = recent.map(t=>t.price), last = prices[prices.length-1];
  const cut15 = recent.filter(t=>now-t.received >= FORECAST_SECONDS*1000);
  const p15 = cut15.length ? cut15[cut15.length-1].price : null;
  const cut5 = recent.filter(t=>now-t.received >= 5000);
  const p5 = cut5.length ? cut5[cut5.length-1].price : null;
  if (p15 == null || p5 == null) return { side:'AGUARDAR', confidence:0, expected:0, reason:'Precisamos de pelo menos 15 segundos de histórico ao vivo.' };

  const e9=ema(prices,9), e21=ema(prices,21), r=rsi(prices,14);
  const mom15=last-p15, mom5=last-p5;
  const trend=(e9!=null && e21!=null) ? (e9>e21?1:e9<e21?-1:0) : 0;
  const momentum=mom15>0?1:mom15<0?-1:0;
  const shortMomentum=mom5>0?1:mom5<0?-1:0;
  let score=trend*0.30 + momentum*0.40 + shortMomentum*0.20;
  if (r!=null) { if(r>=55) score+=0.10; else if(r<=45) score-=0.10; }
  // A directional signal requires aligned momentum and trend; otherwise abstain.
  const side = score>=0.45?'COMPRA':score<=-0.45?'VENDA':'AGUARDAR';
  const confidence = Math.min(95, Math.round(Math.abs(score)*100));
  const expected = (mom15/FORECAST_SECONDS)*FORECAST_SECONDS;
  return { side, confidence, expected, reason:`EMA9/21 ${trend>0?'alta':trend<0?'baixa':'neutra'} • variação 15s ${mom15.toFixed(3)} • RSI ${r==null?'—':r.toFixed(1)}`, r, e9, e21, mom15 };
}
function updateMetrics() {
  const values=ticks.map(t=>t.price), e9=ema(values,9), e21=ema(values,21), r=rsi(values);
  if($('ema9')) $('ema9').textContent=e9==null?'—':e9.toFixed(3);
  if($('ema21')) $('ema21').textContent=e21==null?'—':e21.toFixed(3);
  if($('rsi')) $('rsi').textContent=r==null?'—':r.toFixed(1);
  const direction=e9!=null&&e21!=null?(e9>e21?'ALTA':e9<e21?'BAIXA':'LATERAL'):'—';
  if($('direction')) $('direction').textContent=direction;
  const f=getForecast();
  if($('signal')) { $('signal').textContent=f.side; $('signal').className=f.side==='COMPRA'?'up':f.side==='VENDA'?'down':'neutral'; }
  if($('change') && values.length>1) {
    const change=values[values.length-1]-values[values.length-2];
    $('change').textContent=(change>=0?'+':'')+change.toFixed(3); $('change').className=change>=0?'up':'down';
  }
  // Optional forecast fields: add these IDs to HTML if desired.
  if($('forecastConfidence')) $('forecastConfidence').textContent=f.confidence+'%';
  if($('forecastReason')) $('forecastReason').textContent=f.reason;
  if($('forecastExpected')) $('forecastExpected').textContent=(f.expected>=0?'+':'')+f.expected.toFixed(3);
  if($('forecastHorizon')) $('forecastHorizon').textContent=FORECAST_SECONDS+'s';
}
function draw() {
  const canvas=$('chart'); if(!canvas) return;
  const ctx=canvas.getContext('2d'), width=canvas.clientWidth||300, height=220, dpr=window.devicePixelRatio||1;
  canvas.width=width*dpr; canvas.height=height*dpr; ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,width,height);
  if(ticks.length<2) return;
  const values=ticks.slice(-300).map(t=>t.price), min=Math.min(...values), max=Math.max(...values), range=max-min||1;
  const y=v=>height-12-(v-min)/range*(height-24), x=i=>i/(values.length-1)*(width-10)+5;
  ctx.strokeStyle='#19d5e5'; ctx.lineWidth=2; ctx.beginPath();
  values.forEach((v,i)=>i?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v))); ctx.stroke();
  [[9,'#ffd35a'],[21,'#a58aff']].forEach(([period,color])=>{
    ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();let points=[];
    for(let i=0;i<values.length;i++){const v=ema(values.slice(0,i+1),period);if(v!=null)points.push([i,v]);}
    points.forEach((p,i)=>i?ctx.lineTo(x(p[0]),y(p[1])):ctx.moveTo(x(p[0]),y(p[1])));ctx.stroke();
  });
}
function renderCandles() {
  const body=$('candles'); if(!body)return;
  if(!candles.length){body.innerHTML='<tr><td colspan="5">Nenhum candle carregado</td></tr>';return;}
  body.innerHTML=candles.slice(-60).reverse().map(c=>`<tr><td>${new Date(c.epoch*1000).toLocaleTimeString('pt-BR')}</td><td>${c.open}</td><td>${c.high}</td><td>${c.low}</td><td>${c.close}</td></tr>`).join('');
}
function exportCSV() {
  if(!candles.length){alert('Carregue candles antes de exportar.');return;}
  const rows=[['epoch','hora_local','open','high','low','close']];
  candles.forEach(c=>rows.push([c.epoch,new Date(c.epoch*1000).toLocaleString('pt-BR'),c.open,c.high,c.low,c.close]));
  const csv=rows.map(row=>row.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(';')).join('\n');
  const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='nexus_deriv_candles.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function disconnect() {
  manualClose=true;cancelReconnect();clearHeartbeat();
  if(ws){const old=ws;ws=null;old.onclose=null;try{old.close(1000,'User disconnected');}catch(_){}}
  setStatus(false,'DESCONECTADO');setConnectLabel('Conectar Deriv');
}
$('connect')?.addEventListener('click',()=>{if(ws&&(ws.readyState===WebSocket.OPEN||ws.readyState===WebSocket.CONNECTING))disconnect();else connectDeriv();});
$('load')?.addEventListener('click',requestCandles);
$('symbol')?.addEventListener('change',()=>{
  currentSymbol=$('symbol').value;ticks=[];tickCount=0;candles=[];lastTickTime=0;
  if($('tickcount'))$('tickcount').textContent='0 ticks';if($('price'))$('price').textContent='—';if($('change'))$('change').textContent='—';
  renderCandles();updateMetrics();draw();
  if(ws&&ws.readyState===WebSocket.OPEN){send({forget:20});requestCandles();subscribeTicks();}
});
$('granularity')?.addEventListener('change',()=>{candles=[];renderCandles();draw();if(ws&&ws.readyState===WebSocket.OPEN)requestCandles();});
$('csv')?.addEventListener('click',exportCSV);
window.addEventListener('online',()=>{if(!ws||ws.readyState!==WebSocket.OPEN)connectDeriv();});
window.addEventListener('offline',()=>setStatus(false,'SEM INTERNET • AGUARDANDO'));
renderCandles();draw();
