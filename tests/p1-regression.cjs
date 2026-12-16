const { spawn } = require('child_process'); const fs = require('fs'); const http = require('http');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const SRV_PORT = 8731; const PORT = 9910 + (process.pid % 40);
const PROFILE = '/tmp/wf-p1-' + process.pid;
const server = spawn('python3', ['-m', 'http.server', String(SRV_PORT), '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--hide-scrollbars','--window-size=390,844','--remote-debugging-port='+PORT,'--user-data-dir='+PROFILE,'http://127.0.0.1:'+SRV_PORT+'/'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const getJson=p=>new Promise((res,rej)=>{http.get({host:'127.0.0.1',port:PORT,path:p},r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}})}).on('error',rej)});
const results=[]; const check=(n,ok,d='')=>{results.push({n,ok});console.log((ok?'PASS ':'FAIL ')+n+(d?' — '+d:''))};
(async()=>{
  let t; for(let i=0;i<140;i++){try{t=await getJson('/json/list');if(t.some(x=>x.type==='page'&&x.webSocketDebuggerUrl))break}catch{}await sleep(150)}
  const ws=new WebSocket(t.find(x=>x.type==='page'&&x.webSocketDebuggerUrl).webSocketDebuggerUrl); const pend=new Map(); let seq=0;
  const consoleErrs=[]; const net=[];
  ws.onmessage=ev=>{const m=JSON.parse(ev.data);
    if(m.id&&pend.has(m.id)){const{resolve,reject}=pend.get(m.id);pend.delete(m.id);m.error?reject(new Error(m.error.message)):resolve(m.result);return}
    if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')consoleErrs.push(m.params.args.map(a=>a.value??a.description??'').join(' '));
    if(m.method==='Log.entryAdded'&&m.params.entry.level==='error')consoleErrs.push(m.params.entry.text);
    if(m.method==='Network.loadingFinished')net.push(m.params);
  };
  await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej});
  const send=(me,pa={})=>new Promise((resolve,reject)=>{const id=++seq;pend.set(id,{resolve,reject});ws.send(JSON.stringify({id,method:me,params:pa}))});
  const ev=async(e,a=false)=>{const o=await send('Runtime.evaluate',{expression:e,awaitPromise:a,returnByValue:true,userGesture:true});if(o.exceptionDetails)throw new Error(o.exceptionDetails.exception?.description||'eval failed');return o.result.value};
  const wait=async(e,l,timeout=15000)=>{const t0=Date.now();while(Date.now()-t0<timeout){try{if(await ev(e))return}catch{}await sleep(120)}throw new Error('timeout '+l)};
  await send('Runtime.enable');await send('Network.enable');await send('Log.enable');await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','load');
  await ev('localStorage.clear(); true'); await sleep(200);

  // P1-1 hero image
  const hero=await ev(`(() => { const img=document.querySelector('.hero-media img'); const r=performance.getEntriesByType('resource').filter(x=>x.name.includes('gym-night')).map(x=>({n:x.name.split('/').pop(),size:x.transferSize})); return { currentSrc: img.currentSrc.split('/').pop(), tag: img.tagName, inPicture: !!img.closest('picture'), fetchpriority: img.getAttribute('fetchpriority'), resources: r }; })()`);
  check('P1-1 hero 为 picture>img', hero.tag==='IMG'&&hero.inPicture===true, JSON.stringify(hero));
  check('P1-1 移动端选 WebP', hero.currentSrc.endsWith('.webp'), hero.currentSrc);
  const webpBytes=(hero.resources.find(r=>r.n.endsWith('.webp'))||{}).size||0;
  check('P1-1 加载图 <60KB', webpBytes>0&&webpBytes<60000, String(webpBytes));
  check('P1-1 未回退加载 jpg', !hero.resources.some(r=>r.n==='gym-night.jpg'), JSON.stringify(hero.resources));
  const lcp=await ev(`new Promise(res=>{new PerformanceObserver(l=>{const e=l.getEntries().at(-1);res({t:Math.round(e.startTime),el:e.element?(e.element.tagName+'.'+(e.element.className||'')):'?'})}).observe({type:'largest-contentful-paint',buffered:true});setTimeout(()=>res(null),1200)})`,true);
  console.log('LCP_LOCAL', JSON.stringify(lcp));

  // P1-2 PWA
  const pwa=await ev(`(async () => { const man=await fetch('manifest.webmanifest'); const mj=await man.json(); const reg=await navigator.serviceWorker.ready; return { manifestStatus: man.status, name: mj.name, icons: mj.icons.length, swActive: !!reg.active, scope: reg.scope }; })()`,true);
  check('P1-2 manifest 可访问', pwa.manifestStatus===200&&pwa.icons>=2, JSON.stringify(pwa));
  check('P1-2 SW 激活', pwa.swActive===true, pwa.scope);
  await sleep(800); // let precache finish
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await send('Page.reload');
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','offline reload',20000);
  const offlineOk=await ev(`({days:document.querySelectorAll('#days button').length, title:document.title, heroLoaded:!!document.querySelector('.hero-media img')})`);
  check('P1-2 断网刷新可用', offlineOk.days===7&&offlineOk.title==='每周训练记录', JSON.stringify(offlineOk));
  await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await sleep(300);

  // P1-4 today indicator (select a day that is NOT today)
  await ev(`(() => { const btns=[...document.querySelectorAll('#days button')]; const ti=btns.findIndex(b=>b.getAttribute('aria-current')==='date'); const start=weekStart(currentDate); let pick=-1; for(let i=0;i<7;i++){ if(i!==ti && plan[moveDays(start,i).getDay()]){pick=i;break;} } btns[pick].click(); return true; })()`);
  const today=await ev(`(() => { const t=document.querySelector('.day-button[aria-current="date"]'); const o=document.querySelector('.day-button:not([aria-current]):not([aria-pressed="true"])'); const tc=getComputedStyle(t), oc=getComputedStyle(o); return { todayDot:getComputedStyle(t.querySelector('.log-mark')).backgroundColor,otherDot:getComputedStyle(o.querySelector('.log-mark')).backgroundColor, todayWeekColor: getComputedStyle(t.querySelector('.day-week')).color, otherWeekColor: getComputedStyle(o.querySelector('.day-week')).color }; })()`);
  check('P1-4 今天有可视标识', today.todayDot!==today.otherDot&&today.todayWeekColor!==today.otherWeekColor, JSON.stringify(today));

  // P1-5 a11y tabs + skip + trend table
  const tabs=await ev(`(() => { const vl=document.querySelector('.view-tabs'); const pt=document.querySelector('.phase-nav'); const tab=document.querySelector('.phase-nav [data-phase="strength"]'); return { viewRole: vl.getAttribute('role'), phaseRole: pt&&pt.getAttribute('role'), tabRole: tab&&tab.getAttribute('role'), selected: tab&&tab.getAttribute('aria-selected'), tabindex: tab&&tab.tabIndex, panelRole: document.querySelector('#phase-strength').getAttribute('role'), skip: !!document.querySelector('.skip-link') }; })()`);
  check('P1-5 tablist/tab/tabpanel 语义', tabs.viewRole==='tablist'&&tabs.phaseRole==='tablist'&&tabs.tabRole==='tab'&&tabs.panelRole==='tabpanel'&&tabs.skip===true, JSON.stringify(tabs));
  // arrow key on phase tabs
  await ev('document.querySelector(\'.phase-nav [data-phase="strength"]\').focus(); true');
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  const phaseAfter=await ev('document.activeElement.dataset.phase');
  check('P1-5 阶段方向键导航', phaseAfter==='cardio', String(phaseAfter));
  // arrow on view tabs
  await ev('document.querySelector("#view-training").focus(); true');
  await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  const viewAfter=await ev('({view:currentView, focus:document.activeElement.id})');
  check('P1-5 视图方向键导航', viewAfter.view==='weight'&&viewAfter.focus==='view-weight', JSON.stringify(viewAfter));
  // skip link focus visible
  await ev('document.querySelector(".skip-link").focus(); true');
  await sleep(300);
  const skip=await ev('getComputedStyle(document.querySelector(".skip-link")).top');
  check('P1-5 skip link 聚焦可见', skip==='12px', skip);
  // trend table: seed weights then check rows
  await ev(`(() => { const k=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); const logs={}; const base=new Date(); for(let w=2;w>=0;w--){ const d=new Date(base.getFullYear(),base.getMonth(),base.getDate()-w*7-((base.getDay()+6)%7),12); logs[k(d)]={weight:91-w}; } localStorage.setItem('weekly-fitness-log-v1',JSON.stringify(logs)); location.reload(); return true; })()`);
  await wait('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload trend'); await sleep(400);
  await ev('document.querySelector("#view-weight").click(); true'); await sleep(300);
  const table=await ev(`(() => { const t=document.querySelector('#trend-table'); const rows=t.querySelectorAll('tbody tr').length; const cs=getComputedStyle(t); return { rows, pos: cs.position, clip: cs.clip, srOnly: cs.position==='absolute'&&cs.clip==='rect(0px, 0px, 0px, 0px)', firstRow: t.querySelector('tbody tr')?.textContent }; })()`);
  check('P1-5 趋势数据表(SR)', table.rows>=3&&table.srOnly===true, JSON.stringify(table));

  // P1-6 B3 reps-only consistency
  await ev('document.querySelector("#view-training").click(); true');
  await ev('document.querySelectorAll("#days button")[1].click(); true');
  const b3=await ev(`(async () => { const d=document.querySelector('#phase-strength [data-exercise="0"]'); d.open=true; const r=d.querySelector('[data-key="reps"][data-set="0"]'); r.value='10'; r.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,150)); [...document.querySelectorAll('.phase-nav [data-phase]')].find(x=>x.dataset.phase==='energy').click(); return { count: d.querySelector('.group-count').textContent, note: document.querySelector('#strength-energy-note').textContent }; })()`,true);
  check('P1-6 仅填次数不计完成', /0\/4/.test(b3.count)&&/填完一组/.test(b3.note), JSON.stringify(b3));

  // P1-3 delete set + undo
  await ev(`[...document.querySelectorAll('.phase-nav [data-phase]')].find(x=>x.dataset.phase==='strength').click(); true`);
  const del=await ev(`(async () => {
    const d=document.querySelector('#phase-strength [data-exercise="0"]'); d.open=true;
    d.querySelector('.add-set').click();
    await new Promise(r=>setTimeout(r,120));
    const d2=document.querySelector('#phase-strength [data-exercise="0"]');
    const load=d2.querySelector('[data-key="load"][data-set="4"]'); load.value='20'; load.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,120));
    const before=JSON.parse(localStorage.getItem('weekly-fitness-log-v1'))[dateKey(currentDate)].exercises['0']['4'].load;
    document.querySelector('#phase-strength [data-exercise="0"] [data-remove-set="4"]').click();
    await new Promise(r=>setTimeout(r,150));
    const toastVisible=!document.querySelector('#undo-toast').hidden;
    const afterDelete=JSON.parse(localStorage.getItem('weekly-fitness-log-v1'))[dateKey(currentDate)].exercises['0']['4'];
    document.querySelector('#undo-action').click();
    await new Promise(r=>setTimeout(r,150));
    const afterUndo=JSON.parse(localStorage.getItem('weekly-fitness-log-v1'))[dateKey(currentDate)].exercises['0']['4'].load;
    const sets=document.querySelectorAll('#phase-strength [data-exercise="0"] [data-key="load"]').length;
    return { before, toastVisible, afterDelete: afterDelete===undefined, afterUndo, sets };
  })()`,true);
  check('P1-3 删组出现撤销条', del.toastVisible===true&&del.afterDelete===true, JSON.stringify(del));
  check('P1-3 撤销恢复第5组', del.afterUndo===20&&del.sets===5, JSON.stringify({u:del.afterUndo,s:del.sets}));

  // P1-3 clear day + confirm + undo
  const clear=await ev(`(async () => {
    const key=dateKey(currentDate);
    document.querySelector('[data-clear-day]').click();
    await new Promise(r=>setTimeout(r,120));
    const overlayVisible=!document.querySelector('#confirm-overlay').hidden;
    document.querySelector('#confirm-cancel').click();
    await new Promise(r=>setTimeout(r,120));
    const afterCancel=!!JSON.parse(localStorage.getItem('weekly-fitness-log-v1'))[key];
    document.querySelector('[data-clear-day]').click();
    await new Promise(r=>setTimeout(r,120));
    document.querySelector('#confirm-ok').click();
    await new Promise(r=>setTimeout(r,150));
    const afterOk=JSON.parse(localStorage.getItem('weekly-fitness-log-v1'))[key];
    const toast=!document.querySelector('#undo-toast').hidden;
    document.querySelector('#undo-action').click();
    await new Promise(r=>setTimeout(r,150));
    const restored=!!JSON.parse(localStorage.getItem('weekly-fitness-log-v1'))[key];
    return { overlayVisible, afterCancel, cleared: afterOk===undefined, toast, restored };
  })()`,true);
  check('P1-3 清空需确认/取消保留', clear.overlayVisible===true&&clear.afterCancel===true, JSON.stringify(clear));
  check('P1-3 确认清空+撤销恢复', clear.cleared===true&&clear.toast===true&&clear.restored===true, JSON.stringify(clear));

  // regression 320 + console
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:2,mobile:true}); await sleep(250);
  const ov=await ev('document.documentElement.scrollWidth-document.documentElement.clientWidth');
  check('回归 320 无溢出', ov<=1, String(ov));
  const realErrs=consoleErrs.filter(e=>!/ERR_CONNECTION_CLOSED|ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(e));
  check('回归 Console 无错误(排除离线模拟断网)', realErrs.length===0, JSON.stringify(realErrs.slice(0,3)));

  const failed=results.filter(r=>!r.ok);
  console.log('\n'+(results.length-failed.length)+'/'+results.length+' passed');
  ws.close();chrome.kill('SIGKILL');server.kill('SIGKILL');
  fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  process.exit(failed.length?1:0);
})().catch(e=>{console.error('ERR',e);try{chrome.kill('SIGKILL');server.kill('SIGKILL');fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150})}catch{}process.exit(1)});
