const { spawn } = require('child_process'); const fs = require('fs'); const http = require('http');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const SRV = 8744; const PORT = 9930 + (process.pid % 20);
const PROFILE = '/tmp/wf-trend-' + process.pid;
const server = spawn('python3', ['-m', 'http.server', String(SRV), '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--hide-scrollbars','--window-size=390,844','--remote-debugging-port='+PORT,'--user-data-dir='+PROFILE,'http://127.0.0.1:'+SRV+'/'],{stdio:'ignore'});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJson = p => new Promise((res, rej) => { http.get({ host: '127.0.0.1', port: PORT, path: p }, r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}}); }).on('error', rej); });
const results = []; const check = (n, ok, d='') => { results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?' — '+d:'')); };
(async () => {
  let t; for (let i=0;i<140;i++){ try{ t=await getJson('/json/list'); if(t.some(x=>x.type==='page'&&x.webSocketDebuggerUrl)) break; }catch{} await sleep(150); }
  const ws = new WebSocket(t.find(x=>x.type==='page'&&x.webSocketDebuggerUrl).webSocketDebuggerUrl);
  const pend = new Map(); let seq=0; const consoleErrs=[];
  ws.onmessage = ev => { const m=JSON.parse(ev.data);
    if(m.id&&pend.has(m.id)){const{resolve,reject}=pend.get(m.id);pend.delete(m.id);m.error?reject(new Error(m.error.message)):resolve(m.result);return}
    if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')consoleErrs.push(m.params.args.map(a=>a.value??a.description??'').join(' '));
    if(m.method==='Log.entryAdded'&&m.params.entry.level==='error')consoleErrs.push(m.params.entry.text);
  };
  await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej});
  const send=(me,pa={})=>new Promise((resolve,reject)=>{const id=++seq;pend.set(id,{resolve,reject});ws.send(JSON.stringify({id,method:me,params:pa}));});
  const ev=async(e,a=false)=>{const o=await send('Runtime.evaluate',{expression:e,awaitPromise:a,returnByValue:true,userGesture:true});if(o.exceptionDetails)throw new Error(o.exceptionDetails.exception?.description||'eval failed');return o.result.value};
  const wait=async(e,l,timeout=15000)=>{const t0=Date.now();while(Date.now()-t0<timeout){try{if(await ev(e))return}catch{}await sleep(120)}throw new Error('timeout '+l)};
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','load');
  // seed 20 daily weights, 2 missing
  const seeded = await ev(`(() => { localStorage.clear(); const b=new Date(); const logs={}; let n=0; for(let i=19;i>=0;i--){ if(i===5||i===12) continue; const d=moveDays(b,-i); const k=dateKey(d); logs[k]={weight:Math.round((91 - i*0.05 + Math.sin(i*1.7)*0.3)*10)/10}; n++; } localStorage.setItem('weekly-fitness-log-v1',JSON.stringify(logs)); location.reload(); return n; })()`);
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload'); await sleep(400);
  await ev('document.querySelector("#view-weight").click(); true'); await sleep(400);

  const def = await ev(`({ n: trendPositions.length, meta: document.querySelector('#trend-date').textContent, value: document.querySelector('#trend-value').textContent, legend: document.querySelector('.trend-legend').textContent, change: document.querySelector('#trend-change').textContent, pressed: document.querySelector('#trend-range [aria-pressed="true"]').dataset.days })`);
  check('默认30天/每日点数', def.pressed === '30' && def.n === seeded, JSON.stringify({ n: def.n, seeded, pressed: def.pressed }));
  check('读数=当日+7日均', /当日/.test(def.meta) && /7日均/.test(def.meta), def.meta);
  check('图例存在', /当日体重/.test(def.legend) && /7 日移动平均/.test(def.legend), def.legend);
  check('区间变化用7日均', /7日均/.test(def.change), def.change);

  const table = await ev(`(() => { const t=document.querySelector('#trend-table'); return { rows: t.querySelectorAll('tbody tr').length, head: t.querySelector('thead').textContent }; })()`);
  check('SR 表每日行', table.rows === seeded && /当日体重/.test(table.head) && /7日均/.test(table.head), JSON.stringify(table));

  // range 7 days
  await ev('document.querySelector(\'[data-days="7"]\').click(); true'); await sleep(300);
  const r7 = await ev('trendPositions.length');
  check('7天范围过滤', r7 <= 7 && r7 >= 5, String(r7));
  // range all
  await ev('document.querySelector(\'[data-days="0"]\').click(); true'); await sleep(300);
  const rAll = await ev('trendPositions.length');
  check('全部范围', rAll === seeded, String(rAll));

  // keyboard day switch
  await ev('document.querySelector("#trend-canvas").focus(); true');
  const before = await ev('document.querySelector("#trend-date").textContent');
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft',windowsVirtualKeyCode:37});
  const after = await ev('document.querySelector("#trend-date").textContent');
  check('方向键切换日期', before !== after, JSON.stringify({ before, after }));
  // click selects
  await ev(`(() => { const c=document.querySelector('#trend-canvas'); const r=c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('click',{clientX:r.left+60,clientY:r.top+80,bubbles:true})); return true; })()`);
  await sleep(200);
  const clicked = await ev('document.querySelector("#trend-date").textContent');
  check('点选切换日期', clicked !== after, clicked);

  // single day: no MA line, hint
  await ev(`(() => { const b=new Date(); const logs={}; logs[dateKey(b)]={weight:90.5}; localStorage.setItem('weekly-fitness-log-v1',JSON.stringify(logs)); location.reload(); return true; })()`);
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload single'); await sleep(300);
  await ev('document.querySelector("#view-weight").click(); true'); await sleep(300);
  const single = await ev(`({ n: trendPositions.length, meta: document.querySelector('#trend-date').textContent, change: document.querySelector('#trend-change').textContent })`);
  check('单日只画点+提示', single.n === 1 && /记录更多天数/.test(single.change) && /当日 · 7日均 90.5/.test(single.meta), JSON.stringify(single));

  await send('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:2,mobile:true}); await sleep(250);
  const ov = await ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
  check('320 无溢出', ov <= 1, String(ov));
  const realErrs = consoleErrs.filter(e => !/ERR_CONNECTION_CLOSED|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(e));
  check('Console 无错误', realErrs.length === 0, JSON.stringify(realErrs.slice(0,3)));

  const failed = results.filter(r => !r.ok);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
  ws.close(); chrome.kill('SIGKILL'); server.kill('SIGKILL');
  fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('ERR', e); try{ chrome.kill('SIGKILL'); server.kill('SIGKILL'); fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150}); }catch{} process.exit(1); });
