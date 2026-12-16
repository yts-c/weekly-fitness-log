const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const server = spawn('python3', ['-m', 'http.server', '8741', '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const PAGE = 'http://127.0.0.1:8741/';
const PROFILE = '/tmp/wf-p0-' + process.pid;
const DL = '/tmp/wf-dl-' + process.pid;
fs.mkdirSync(DL, { recursive: true });
const PORT = 9700 + (process.pid % 120);
const results = [];
const check = (n, ok, d = '') => { results.push({ n, ok }); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const chrome = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--hide-scrollbars','--window-size=390,844','--remote-debugging-port='+PORT,'--user-data-dir='+PROFILE,PAGE],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const getJson=p=>new Promise((res,rej)=>{http.get({host:'127.0.0.1',port:PORT,path:p},r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}})}).on('error',rej)});
(async()=>{
  let targets; for(let i=0;i<120;i++){try{targets=await getJson('/json/list');if(targets.some(t=>t.type==='page'&&t.webSocketDebuggerUrl))break}catch{}await sleep(150)}
  const target=targets.find(t=>t.type==='page'&&t.webSocketDebuggerUrl);
  const ws=new WebSocket(target.webSocketDebuggerUrl); const pending=new Map(); let seq=0;
  const consoleErrs=[], net404=[];
  ws.onmessage=ev=>{const m=JSON.parse(ev.data);
    if(m.id&&pending.has(m.id)){const{resolve,reject}=pending.get(m.id);pending.delete(m.id);m.error?reject(new Error(m.error.message)):resolve(m.result);return}
    if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')consoleErrs.push(m.params.args.map(a=>a.value??a.description??'').join(' '));
    if(m.method==='Log.entryAdded'&&m.params.entry.level==='error')consoleErrs.push(m.params.entry.text);
    if(m.method==='Network.responseReceived'&&m.params.response.status>=400)net404.push(m.params.response.url);
  };
  await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
  const evaluate=async(expression,awaitPromise=false)=>{const out=await send('Runtime.evaluate',{expression,awaitPromise,returnByValue:true,userGesture:true});if(out.exceptionDetails)throw new Error(out.exceptionDetails.exception?.description||'eval failed');return out.result.value};
  const waitFor=async(expr,label,timeout=15000)=>{const t0=Date.now();while(Date.now()-t0<timeout){try{if(await evaluate(expr))return}catch{}await sleep(120)}throw new Error('timeout '+label)};
  await send('Runtime.enable');await send('Network.enable');await send('Log.enable');await send('Page.enable');
  await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:DL,eventsEnabled:true});
  await waitFor('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','load');
  await evaluate('localStorage.clear(); location.reload(); true');
  await waitFor('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload');
  await waitFor('typeof makeCsv==="function"','ready');

  // P0-3 favicon
  const icon=await evaluate('!!document.querySelector(\'link[rel="icon"]\')');
  check('P0-3 favicon link 存在', icon);
  check('P0-3 无 favicon 404', !net404.some(u=>u.includes('favicon')), JSON.stringify(net404));

  // P0-4 reminder: no data -> hidden
  const rem0=await evaluate('document.querySelector("#backup-reminder").hidden');
  check('P0-4 无数据时不提醒', rem0===true);
  // add data (weight) -> reminder appears
  await evaluate(`(() => { document.querySelector('#view-weight').click(); const w=document.querySelector('#weight'); w.value='91.4'; w.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
  await sleep(200);
  const rem1=await evaluate('!document.querySelector("#backup-reminder").hidden');
  check('P0-4 有数据未备份时提醒出现', rem1===true);
  // click 立即导出 -> download + reminded + hidden
  await evaluate('document.querySelector("#manage").click();document.querySelector("#export").click();true');
  await sleep(800);
  const dlFiles=fs.readdirSync(DL).filter(f=>f.endsWith('.csv'));
  check('P0-4 导出产生 CSV', dlFiles.length>0, dlFiles.join(','));
  await evaluate('document.querySelector("#confirm-cancel").click();true');
  check('取消下载确认仍提醒',await evaluate('!backupReminder.hidden && !localStorage.getItem(backupKey)'));
  await evaluate('document.querySelector("#export").click();document.querySelector("#confirm-ok").click();true');
  const rem2=await evaluate('({hidden:backupReminder.hidden, at:JSON.parse(localStorage.getItem(backupKey)).at})');
  check('P0-4 确认保存才更新备份时间', rem2.hidden && !!rem2.at, JSON.stringify(rem2));
  // reload -> still hidden (reminded this week)
  await evaluate('location.reload(); true'); await waitFor('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload2'); await sleep(300);
  const rem3=await evaluate('document.querySelector("#backup-reminder").hidden');
  check('P0-4 本周已备份不再提醒', rem3===true);
  // Editing after confirmation restores the reminder.
  await evaluate(`const w=document.querySelector('#weight');w.value='89';w.dispatchEvent(new Event('input',{bubbles:true}));true`); await waitFor('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload3'); await sleep(300);
  const rem4=await evaluate('!document.querySelector("#backup-reminder").hidden');
  await evaluate('document.querySelector("#backup-dismiss").click(); true'); await sleep(200);
  const rem5=await evaluate(`({hidden:document.querySelector('#backup-reminder').hidden, remind:!!localStorage.getItem('weekly-fitness-log-v1-remind')})`);
  check('P0-4 编辑后提醒重现', rem4===true);
  check('P0-4 dismiss 隐藏并记录', rem5.hidden===true&&rem5.remind===true, JSON.stringify(rem5));

  // P0-1 slope unit on temp day (variant: picker retains selection)
  await evaluate(`(() => { localStorage.clear(); location.reload(); return true; })()`); await waitFor('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload4'); await sleep(300);
  const bug=await evaluate(`(async () => {
    document.querySelectorAll('#days button')[0].click();
    document.querySelector('[data-start-temporary]').click();
    await new Promise(r=>setTimeout(r,120));
    const sel=document.querySelector('#temporary-movement'); sel.value='臀桥'; sel.dispatchEvent(new Event('change',{bubbles:true}));
    [...document.querySelectorAll('.phase-nav [data-phase]')].find(x=>x.dataset.phase==='cardio').click();
    const unit=document.querySelector('#phase-cardio select[data-key="slopeUnit"]'); unit.value='°'; unit.dispatchEvent(new Event('change',{bubbles:true}));
    const slope=document.querySelector('#slope'); slope.value='8'; slope.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,120));
    const data=JSON.parse(localStorage.getItem('weekly-fitness-log-v1')); const k=dateKey(currentDate);
    const csv=makeCsv(data);
    return { storedUnit:data[k].slopeUnit, selectShows:document.querySelector('#phase-cardio select[data-key="slopeUnit"]').value, csvHasDeg:csv.includes('"°"') };
  })()`,true);
  check('P0-1 临时日坡度单位保持 °', bug.storedUnit==='°'&&bug.selectShows==='°', JSON.stringify(bug));
  check('P0-1 导出单位为 °', bug.csvHasDeg===true);
  // variant: after adding movement (picker resets)
  const bug2=await evaluate(`(async () => {
    const sel=document.querySelector('#temporary-movement'); sel.value='臀桥'; sel.dispatchEvent(new Event('change',{bubbles:true}));
    document.querySelector('[data-add-movement]').click();
    await new Promise(r=>setTimeout(r,120));
    [...document.querySelectorAll('.phase-nav [data-phase]')].find(x=>x.dataset.phase==='cardio').click();
    const unit=document.querySelector('#phase-cardio select[data-key="slopeUnit"]'); unit.value='°'; unit.dispatchEvent(new Event('change',{bubbles:true}));
    const slope=document.querySelector('#slope'); slope.value='10'; slope.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,120));
    const data=JSON.parse(localStorage.getItem('weekly-fitness-log-v1')); const k=dateKey(currentDate);
    return { storedUnit:data[k].slopeUnit };
  })()`,true);
  check('P0-1 添加动作后单位仍 °', bug2.storedUnit==='°', JSON.stringify(bug2));

  // P0-2 corrupt storage recovery
  await evaluate(`localStorage.setItem('weekly-fitness-log-v1','{corrupt'); location.reload(); true`); await waitFor('document.readyState==="complete"&&document.querySelectorAll("#days button").length===7','reload5'); await sleep(300);
  const rec0=await evaluate(`({recoverVisible:document.querySelector('#storage-recover').getBoundingClientRect().height>0, metaHidden:document.querySelector('#record-meta').hidden, status:document.querySelector('#save-status').textContent, day:currentDate.getDay()})`);
  check('P0-2 损坏时恢复按钮真实可见(休息日)', rec0.recoverVisible===true&&rec0.metaHidden===false, JSON.stringify(rec0));
  // input weight in-memory then recover
  const rec1=await evaluate(`(async () => {
    document.querySelector('#view-weight').click();
    const w=document.querySelector('#weight'); w.value='90.5'; w.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,150));
    const beforeStatus=document.querySelector('#save-status').textContent;
    document.querySelector('#storage-recover').click();
    await new Promise(r=>setTimeout(r,150));
    const raw=localStorage.getItem('weekly-fitness-log-v1');
    const backup=localStorage.getItem('weekly-fitness-log-v1-corrupt-backup');
    const parsed=JSON.parse(raw);
    const recoverHidden=document.querySelector('#storage-recover').hidden;
    // now type again -> should autosave
    const w2=document.querySelector('#weight'); w2.value='90.8'; w2.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>setTimeout(r,150));
    const after=JSON.parse(localStorage.getItem('weekly-fitness-log-v1'));
    const k=dateKey(currentDate);
    return { beforeStatus, recoverHidden, backupIsCorrupt:backup==='{corrupt', parsedHasWeight:parsed[k]&&parsed[k].weight===90.5, afterWeight:after[k]&&after[k].weight, afterStatus:document.querySelector('#save-status').textContent };
  })()`,true);
  check('P0-2 恢复前保存报错', /未能保存/.test(rec1.beforeStatus), rec1.beforeStatus);
  check('P0-2 恢复后写入内存数据', rec1.parsedHasWeight===true, JSON.stringify(rec1));
  check('P0-2 旧损坏数据已备份', rec1.backupIsCorrupt===true);
  check('P0-2 恢复按钮隐藏', rec1.recoverHidden===true);
  check('P0-2 恢复后自动保存生效', rec1.afterWeight===90.8 && /已自动保存/.test(rec1.afterStatus), JSON.stringify({w:rec1.afterWeight,s:rec1.afterStatus}));

  // regression: 320 layout + console clean
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:2,mobile:true}); await sleep(250);
  const ov=await evaluate('document.documentElement.scrollWidth-document.documentElement.clientWidth');
  check('回归 320 无溢出', ov<=1, String(ov));
  check('回归 Console 无错误', consoleErrs.length===0, JSON.stringify(consoleErrs.slice(0,3)));

  const failed=results.filter(r=>!r.ok);
  console.log('\n'+(results.length-failed.length)+'/'+results.length+' passed');
  ws.close();chrome.kill('SIGKILL');server.kill('SIGKILL');
  fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  fs.rmSync(DL,{recursive:true,force:true,maxRetries:5,retryDelay:150});
  process.exit(failed.length?1:0);
})().catch(e=>{console.error('ERR',e);try{chrome.kill('SIGKILL');server.kill('SIGKILL');fs.rmSync(PROFILE,{recursive:true,force:true,maxRetries:5,retryDelay:150});fs.rmSync(DL,{recursive:true,force:true,maxRetries:5,retryDelay:150})}catch{}process.exit(1)});
