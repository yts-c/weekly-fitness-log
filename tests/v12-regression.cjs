const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const server = spawn('python3', ['-m', 'http.server', '8781', '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const PAGE = 'http://127.0.0.1:8781/';
const PROFILE = '/tmp/wf-v12-' + process.pid;
const PORT = 10100 + (process.pid % 200);
const SHOTS = '/tmp';
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail ? ' — ' + detail : ''));
}

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--hide-scrollbars', '--force-device-scale-factor=1',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + PROFILE, PAGE
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
function getJson(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path: pathname }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  let targets;
  for (let i = 0; i < 100; i += 1) {
    try {
      targets = await getJson('/json/list');
      if (targets.some(t => t.type === 'page' && t.webSocketDebuggerUrl)) break;
    } catch {}
    await sleep(150);
  }
  if (!targets) throw new Error('Chrome did not start');
  const target = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let seq = 0;
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression, awaitPromise = false) => {
    const out = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || 'eval failed');
    return out.result.value;
  };
  const waitFor = async (expression, label, timeout = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try { if (await evaluate(expression)) return; } catch {}
      await sleep(100);
    }
    throw new Error('timeout waiting for ' + label);
  };

  await send('Runtime.enable');
  await waitFor('document.readyState === "complete" && document.querySelectorAll("#days button").length === 7', 'page load');
  await evaluate('localStorage.clear(); location.reload(); true');
  await waitFor('document.readyState === "complete" && document.querySelectorAll("#days button").length === 7', 'reload');
  await waitFor('typeof makeCsv === "function" && typeof mergeCsv === "function"', 'app ready');

  const go = fn=>evaluate('('+fn.toString()+')()',true);
  const shot = async name=>{
    const file = await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(require('os').tmpdir(),'fitness-v12-'+name+'.png'),Buffer.from(file.data,'base64'));
  };
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await go(async()=>{
    window.q=s=>document.querySelector(s);
    window.tap=s=>q(s).click();
    window.day=i=>q('#days').children[i].click();
    window.fill=(s,val)=>{const el=q(s);el.value=val;el.dispatchEvent(new Event('input',{bubbles:true}))};
    window.add=name=>{const sel=q('#temporary-movement');sel.value=name;sel.dispatchEvent(new Event('change',{bubbles:true}));tap('[data-add-movement]')};
    window.read=()=>JSON.parse(localStorage.getItem(storageKey));
    day(3);tap('#view-weight');fill('#weight',89.4);tap('#view-training');tap('#phase-tab-cardio');fill('#slope',10);await pendingWrite;
  });
  check('仅填坡度不计训练',await go(()=>q('#workout-count').textContent==='0 / 5'&&q('#burn').textContent==='—'));
  check('爬坡填全计入完成',await go(async()=>{
    fill('#speed',4);fill('#minutes',30);await pendingWrite;
    return q('#workout-count').textContent==='1 / 5' && Number(q('#burn').textContent)>0;
  }));
  check('复制重量不计完成和耗时',await go(async()=>{
    fill('#minutes','');tap('#phase-tab-strength');tap('[data-exercise="0"] summary');fill('[data-key=load]',20);tap('.copy-weight');await pendingWrite;
    return q('#finished').textContent==='0'&&q('#burn').textContent==='—'&&q('#workout-count').textContent==='0 / 5';
  }));
  await go(async()=>{
    for (let i=0;i<4;i++)fill('[data-key=reps][data-set="'+i+'"]',12);
    tap('#back');tap('[data-exercise="1"] summary');fill('[open] [data-key=load]',15);tap('[open] .copy-weight');
    fill('[open] [data-key=reps]',12);fill('[open] [data-key=reps][data-set="1"]',10);await pendingWrite;
  });
  check('独立录入页只显示选中的动作',await go(()=>document.body.classList.contains('editing')&&q('#days').offsetHeight===0&&q('[open] .entry-count').textContent.includes('2 / 4')&&q('.top .demo-link').offsetHeight>0));
  await shot('entry');
  await go(()=>{tap('#back');document.activeElement.blur()});
  check('进度为六组且估算热量',await go(()=>q('#finished').textContent==='6'&&q('#percent').textContent==='38%'&&+q('#burn').textContent>0));
  await shot('main');
  await go(()=>tap('#manage'));await shot('menu');await go(()=>tap('#close-menu'));
  check('跨日期撤销只恢复原动作，保留期间编辑',await go(async()=>{
    day(4);tap('[data-exercise="0"] summary');fill('[data-key=load]',8);fill('[data-key=reps]',12);tap('#back');
    const fri=dateKey(currentDate);day(3);const thu=dateKey(currentDate);tap('[data-exercise="0"] summary');
    tap('.add-set');fill('[data-key=load][data-set="4"]',22);fill('[data-key=reps][data-set="4"]',10);
    tap('[data-remove-set="4"]');fill('[data-key=load]',25);tap('#back');day(4);tap('#undo-action');await pendingWrite;
    const data=read();return data[thu].exercises[0][4].load===22&&data[thu].exercises[0][0].load===25&&data[fri].exercises[0][0].load===8&&!data[fri].setCounts;
  }));
  check('移除一项临时动作后其他动作和组数保留',await go(async()=>{
    day(2);tap('[data-start-temporary]');add('臀桥');fill('[open] [data-key=load]',10);tap('#back');add('鸟狗式');tap('[open] .add-set');
    fill('[open] [data-key=load]',0);fill('[open] [data-key=reps]',10);tap('#back');tap('[data-exercise="0"] summary');tap('[open] [data-remove-movement]');tap('#confirm-ok');
    await Promise.resolve();await pendingWrite;
    const r=read()[dateKey(currentDate)];return r.temporaryExercises.join()==='鸟狗式'&&r.exercises[0][0].load===0&&r.setCounts[0]===5&&q('#finished').textContent==='1';
  }));
  check('历史未命名记录可确认，导入导出保留原名',await go(async()=>{
    const key='2026-12-10';logs[key]={exercises:{0:{0:{load:45,reps:8}}}};showDate(new Date(key+'T12:00:00'));tap('[data-exercise="0"] summary');
    const s=q('[data-history]'); if(!s)return false;
    s.value='腿举';s.dispatchEvent(new Event('change',{bubbles:true}));await pendingWrite;
    const csv=makeCsv(read()), back=mergeCsv(csv,{}).merged;
    return back[key].exerciseNames[0]==='腿举'&&back[key].exercises[0][0].load===45&&makeCsv(back)===csv;
  }));
  check('同字段并发冲突保留已提交值与草稿',await go(async()=>{
    const key=dateKey(currentDate), remote=read();remote[key].weight=88;localStorage.setItem(storageKey,JSON.stringify(remote));
    fill('#weight',85);await pendingWrite;
    return read()[key].weight===88&&conflictDraft[key].weight===85&&!q('#conflict').hidden;
  }));
  await go(async()=>{
    tap('#dismiss-conflict');showDate(new Date());tap('#view-weight');
    for(let i=0;i<30;i++)(logs[dateKey(moveDays(currentDate,-i))]||={}).weight=+(89.4+i*.06+Math.sin(i)*.2).toFixed(1);
    await save();showDate(currentDate);
  });
  await shot('weight');
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:710,deviceScaleFactor:1,mobile:true});
  check('320px 所有训练步骤、录入、菜单及体重无横向溢出',await go(()=>{
    const fits=()=>document.documentElement.scrollWidth<=innerWidth;
    if(!fits())return false;tap('#view-training');day(6);
    for(const p of ['warmup','cooldown','energy','cardio','strength']){tap('#phase-tab-'+p);if(!fits())return false}
    tap('[data-exercise="0"] summary');if(!fits())return false;tap('#back');tap('#manage');const ok=fits();tap('#close-menu');return ok;
  }));
  await send('Target.createTarget',{url:PAGE});
  await sleep(800);
  const tab=(await getJson('/json/list')).find(t=>t.type==='page'&&t.id!==target.id&&t.url===PAGE);
  const second=new WebSocket(tab.webSocketDebuggerUrl);await new Promise(r=>second.onopen=r);
  const other=expression=>new Promise((resolve,reject)=>{
    second.onmessage=e=>{const m=JSON.parse(e.data);if(m.id===7)m.result.exceptionDetails?reject(new Error(m.result.exceptionDetails.text)):resolve(m.result.result.value)};
    second.send(JSON.stringify({id:7,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}))
  });
  await Promise.all([go(async()=>{day(3);fill('#weight',86.7);await pendingWrite}),other(`(async()=>{document.querySelectorAll('#days button')[4].click();const input=document.querySelector('#weight');input.value=87;input.dispatchEvent(new Event('input',{bubbles:true}));await pendingWrite;return true})()`)]);
  check('两标签页并行记录不同日期全部保留',await go(()=>{let a=read();return a[dateKey(currentDate)].weight===86.7&&a[dateKey(moveDays(currentDate,1))].weight===87}));
  await Promise.all([go(async()=>{day(5);fill('#weight',86.8);await pendingWrite}),other(`(async()=>{document.querySelectorAll('#days button')[5].click();const i=document.querySelector('#minutes');i.value=30;i.dispatchEvent(new Event('input',{bubbles:true}));await pendingWrite;return true})()`)]);
  check('两标签页同一天不同字段可以合并',await go(()=>{const r=read()[dateKey(currentDate)];return r.weight===86.8&&r.minutes===30}));
  second.close();
  const failed = results.filter(r => !r.ok);
  console.log('\\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
  ws.close();
  chrome.kill('SIGKILL');server.kill('SIGKILL');
  fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  process.exit(failed.length ? 1 : 0);
})().catch(err => {
  console.error('ERROR', err);
  chrome.kill('SIGKILL');server.kill('SIGKILL');
  try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }); } catch {}
  process.exit(1);
});
