const API='wss://ws.derivws.com/websockets/v3?app_id=1089';
let ws, ticks=[], candles=[], symbol='1HZ100V', tickCount=0;
const $=id=>document.getElementById(id);
function setStatus(ok,msg){$('connection').textContent=msg;$('connection').className='status '+(ok?'online':'offline');}
function send(obj){if(ws&&ws.readyState===1)ws.send(JSON.stringify(obj));}
$('connect').onclick=()=>{
  if(ws&&ws.readyState===1){ws.close();return;}
  setStatus(false,'CONECTANDO…');ws=new WebSocket(API);
  ws.onopen=()=>{setStatus(true,'CONECTADO');send({active_symbols:'brief',product_type:'basic'});subscribe();};
  ws.onmessage=e=>{let d;try{d=JSON.parse(e.data)}catch{return}
    if(d.error){setStatus(false,d.error.message);return}
    if(d.active_symbols)populateSymbols(d.active_symbols);
    if(d.candles){candles=d.candles.map(c=>({epoch:+c.epoch,open:+c.open,high:+c.high,low:+c.low,close:+c.close}));renderCandles();}
    if(d.tick){const p=+d.tick.quote;ticks.push({time:d.tick.epoch,price:p});if(ticks.length>250)ticks.shift();tickCount++;$('price').textContent=p.toFixed(d.tick.pip_size||2);$('tickcount').textContent=tickCount+' ticks';updateMetrics();draw();}
  };
  ws.onclose=()=>setStatus(false,'DESCONECTADO');ws.onerror=()=>setStatus(false,'ERRO DE CONEXÃO');
};
function populateSymbols(list){const sel=$('symbol'),old=sel.value;sel.innerHTML='';list.filter(x=>x.symbol).forEach(x=>{let o=document.createElement('option');o.value=x.symbol;o.textContent=x.display_name+(x.market_display_name?' • '+x.market_display_name:'');sel.appendChild(o)});if([...sel.options].some(o=>o.value===old))sel.value=old;symbol=sel.value;}
function subscribe(){symbol=$('symbol').value||symbol;send({ticks: symbol, subscribe:1});}
$('symbol').onchange=()=>{symbol=$('symbol').value;send({forget_all:'ticks'});subscribe();loadCandles();};
$('granularity').onchange=loadCandles;
$('load').onclick=loadCandles;
function loadCandles(){symbol=$('symbol').value||symbol;send({forget_all:'candles'});send({ticks_history:symbol,adjust_start_time:1,count:300,granularity:+$('granularity').value, style:'candles'});}
function ema(values,n){if(values.length<n)return null;let k=2/(n+1),v=values.slice(0,n).reduce((a,b)=>a+b,0)/n;for(let i=n;i<values.length;i++)v=values[i]*k+v*(1-k);return v;}
function rsi(values,n=14){if(values.length<n+1)return null;let up=0,dn=0;for(let i=values.length-n;i<values.length;i++){let d=values[i]-values[i-1];if(d>0)up+=d;else dn-=d;}if(!dn)return 100;return 100-100/(1+(up/n)/(dn/n));}
function updateMetrics(){let v=ticks.map(x=>x.price);let e9=ema(v,9),e21=ema(v,21),rv=rsi(v);$('ema9').textContent=e9?e9.toFixed(3):'—';$('ema21').textContent=e21?e21.toFixed(3):'—';$('rsi').textContent=rv?rv.toFixed(1):'—';let dir=e9&&e21?(e9>e21?'ALTA':e9<e21?'BAIXA':'LATERAL'):'—';$('direction').textContent=dir;$('signal').textContent=dir;$('signal').className=dir==='ALTA'?'up':dir==='BAIXA'?'down':'neutral';if(v.length>1){let ch=v.at(-1)-v.at(-2);$('change').textContent=(ch>=0?'+':'')+ch.toFixed(3);$('change').className=ch>=0?'up':'down';}}
function draw(){let c=$('chart'),ctx=c.getContext('2d'),w=c.clientWidth,h=220,dpr=devicePixelRatio||1;c.width=w*dpr;c.height=h*dpr;ctx.scale(dpr,dpr);ctx.clearRect(0,0,w,h);if(ticks.length<2)return;let vals=ticks.map(t=>t.price),min=Math.min(...vals),max=Math.max(...vals),range=max-min||1;const y=v=>h-12-(v-min)/range*(h-24),x=i=>i/(vals.length-1)*(w-10)+5;ctx.strokeStyle='#19d5e5';ctx.lineWidth=2;ctx.beginPath();vals.forEach((v,i)=>i?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v)));ctx.stroke();[[9,'#ffd35a'],[21,'#a58aff']].forEach(([n,col])=>{ctx.strokeStyle=col;ctx.lineWidth=1.5;ctx.beginPath();let arr=[];for(let i=0;i<vals.length;i++){let e=ema(vals.slice(0,i+1),n);if(e)arr.push([i,e]);}arr.forEach((p,i)=>i?ctx.lineTo(x(p[0]),y(p[1])):ctx.moveTo(x(p[0]),y(p[1])));ctx.stroke();});}
function renderCandles(){let body=$('candles');body.innerHTML='';candles.slice(-40).reverse().forEach(c=>{let tr=document.createElement('tr');let date=new Date(c.epoch*1000).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});tr.innerHTML=`<td>${date}</td><td>${c.open}</td><td>${c.high}</td><td>${c.low}</td><td class="${c.close>=c.open?'up':'down'}">${c.close}</td>`;body.appendChild(tr);});}
$('csv').onclick=()=>{if(!candles.length){alert('Carregue os candles primeiro.');return}let csv='epoch,time,open,high,low,close\n'+candles.map(c=>`${c.epoch},${new Date(c.epoch*1000).toISOString()},${c.open},${c.high},${c.low},${c.close}`).join('\n');let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='nexus_deriv_candles.csv';a.click();URL.revokeObjectURL(a.href);};
window.addEventListener('resize',draw);
