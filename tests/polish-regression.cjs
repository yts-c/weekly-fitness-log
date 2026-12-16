const { spawn } = require('child_process'); const fs = require('fs'); const http = require('http');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const SRV = 8743; const PORT = 9980 + (process.pid % 15);
const PROFILE = '/tmp/wf-polish-' + process.pid; const DL = '/tmp/wf-polish-dl-' + process.pid;
fs.mkdirSync(DL, { recursive: true });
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
  const H = sel => ev(`(() => { const el=document.querySelector('${sel}'); return el?Math.round(el.getBoundingClientRect().height):0; })()`);
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:DL,eventsEnabled:true});
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','load');
  const keys = await ev(`(() => { localStorage.clear(); const b=new Date(); const ws=weekStart(b); const kA=dateKey(moveDays(ws,-6)); const kB=dateKey(moveDays(ws,1)); const logs={}; logs[kA]={weight:90.1}; logs[kB]={exercises:{'0':{'0':{load:40,reps:10}}}}; localStorage.setItem('weekly-fitness-log-v1',JSON.stringify(logs)); location.reload(); return {kA,kB}; })()`);
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload'); await sleep(400);

  await ev('document.querySelectorAll("#days button")[1].click(); true'); await sleep(150);
  check('触控 phase-nav ≥44', (await H('.phase-nav button')) >= 44, String(await H('.phase-nav button')));
  await ev(`(() => { const d=document.querySelector('#phase-strength [data-exercise="0"]'); d.open=true; d.querySelector('.add-set').click(); return true; })()`); await sleep(150);
  check('触控 remove-set ≥44', (await H('[data-remove-set]')) >= 44, String(await H('[data-remove-set]')));
  check('触控 set-action ≥44', (await H('.set-action.add-set')) >= 44, String(await H('.set-action.add-set')));
  await ev('document.querySelector("#back").click();document.querySelector("#manage").click();true');
  check('触控 clear-day ≥44', (await H('[data-clear-day]')) >= 44, String(await H('[data-clear-day]')));
  await ev('document.querySelector("#close-menu").click();document.querySelector("[data-exercise] summary").click();true');
  // undo button
  await ev(`(() => { const d=document.querySelector('#phase-strength [data-exercise="0"]'); const l=d.querySelector('[data-key="load"][data-set="4"]'); l.value='20'; l.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`); await sleep(120);
  await ev('document.querySelector(\'#phase-strength [data-exercise="0"] [data-remove-set="4"]\').click(); true'); await sleep(150);
  check('触控 undo 按钮 ≥44', (await H('#undo-action')) >= 44, String(await H('#undo-action')));
  await ev('document.querySelector("#undo-action").click(); true'); await sleep(120);
  // confirm buttons
  await ev('document.querySelector("[data-clear-day]").click(); true'); await sleep(150);
  const ch = await H('.confirm-actions button');
  check('触控 confirm 按钮 ≥44', ch >= 44, String(ch));
  await ev('document.querySelector("#confirm-cancel").click(); true'); await sleep(120);
  // current-week (navigate away)
  await ev('document.querySelector("#previous").click(); true'); await sleep(150);
  check('触控 current-week ≥44', (await H('#current')) >= 44, String(await H('#current')));
  await ev('document.querySelector("#current").click(); true'); await sleep(150);
  // trend-range + energy summary
  await ev('document.querySelector("#view-weight").click(); true'); await sleep(300);
  check('触控 trend-range ≥44', (await H('.trend-range button')) >= 44, String(await H('.trend-range button')));
  await ev('document.querySelector("#view-training").click(); true');
  await ev('document.querySelectorAll("#days button")[1].click(); true');
  await ev(`[...document.querySelectorAll('.phase-nav [data-phase]')].find(x=>x.dataset.phase==='energy').click(); true`); await sleep(150);
  check('触控 energy summary ≥44', (await H('.energy-method summary')) >= 44, String(await H('.energy-method summary')));

  // export filename range
  await ev('document.querySelector("#export").click(); true'); await sleep(800);
  const files = fs.readdirSync(DL).filter(f => f.endsWith('.csv'));
  const name = files[0] || '';
  check('导出文件名含数据范围', name.includes(keys.kA) && name.includes(keys.kB), name);

  await send('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:2,mobile:true}); await sleep(250);
  const ov = await ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
  check('320 无溢出', ov <= 1, String(ov));
  const realErrs = consoleErrs.filter(e => !/ERR_CONNECTION_CLOSED|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(e));
  check('Console 无错误', realErrs.length === 0, JSON.stringify(realErrs.slice(0,3)));

  const failed = results.filter(r => !r.ok);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
  ws.close(); chrome.kill('SIGKILL'); server.kill('SIGKILL');
  fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  fs.rmSync(DL,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error('ERR', e); try{ chrome.kill('SIGKILL'); server.kill('SIGKILL'); fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150}); fs.rmSync(DL,{recursive:true,force:true,maxRetries:5,retryDelay:150}); }catch{} process.exit(1); });
