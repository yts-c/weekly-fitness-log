const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const server = spawn('python3', ['-m', 'http.server', '8782', '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const PAGE = 'http://127.0.0.1:8782/';
const PROFILE = '/tmp/wf-v13-' + process.pid;
const PORT = 10400 + (process.pid % 200);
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
    fs.writeFileSync(path.join(require('os').tmpdir(),'fitness-v13-'+name+'.png'),Buffer.from(file.data,'base64'));
  };
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const init=()=>go(()=>{
    window.q=s=>document.querySelector(s);
    window.tap=s=>{const e=q(s);if(!e)throw new Error('Missing '+s);e.click()};
    window.action=(k,scope='')=>tap(scope+' [data-session="'+k+'"]');
    window.fill=(s,val)=>{const el=q(s);el.value=val;el.dispatchEvent(new Event('input',{bubbles:true}))};
    window.group=(n,w,r)=>{fill('[open] [data-key=load][data-set="'+n+'"]',w);fill('[open] [data-key=reps][data-set="'+n+'"]',r)};
    window.day=i=>q('#days').children[i].click();
    window.fit=()=>document.documentElement.scrollWidth<=innerWidth && (!sessionDialog.open||sessionDialog.scrollWidth<=sessionDialog.clientWidth);
    window.fakeNow=Date.now();
    Date.now=()=>window.fakeNow;
    window.advance=seconds=>{window.fakeNow+=seconds*1000;renderTime()};
  });
  await init();
  await go(async()=>{
    day(4);
    const prior=dateKey(moveDays(currentDate,-7)),last=dateKey(moveDays(currentDate,-2));
    logs[prior]={weight:89.4,exercises:{0:{0:{load:25,reps:12},1:{load:25,reps:10},2:{load:25,reps:10},3:{load:25,reps:8}},1:{0:{load:20,reps:11}},2:{0:{load:5,reps:10}},3:{0:{load:10,reps:12}}}};
    logs[last]={temporary:true,temporaryExercises:['臀桥','胸托划船'],exercises:{0:{0:{load:50,reps:9}},1:{0:{load:30,reps:12},1:{load:30,reps:10},2:{load:30,reps:10},3:{load:30,reps:8}}}};
    logs[dateKey(moveDays(currentDate,7))]={exercises:{1:{0:{load:99,reps:12}}}};
    await save();showDate(currentDate);document.activeElement.blur();
  });
  check('开始前默认关闭',await go(()=>restSetting()===0&&q('#session-actions').innerText.includes('休息 关闭')&&!currentClock()));
  await shot('ready');
  check('开始训练与手动填写默认不启动休息',await go(async()=>{
    action('start');group(0,27.5,12);advance(60);await pendingWrite;
    return q('[open] summary strong').textContent==='上斜器械推胸' && currentClock().rest===0 && !currentClock().until && q('#rest-slot').hidden && elapsedMs(currentClock())===60000;
  }));
  check('仅沿用空白重量且不计入完成',await go(()=>{
    tap('[open] .copy-history');
    return todayLog().exercises[0][0].load===27.5&&todayLog().exercises[0][1].load===25&&q('#finished').textContent==='1'&&!todayLog().exercises[0][1].reps;
  }));
  check('最近同名动作包含临时训练，排除未来',await go(()=>{
    group(1,27.5,10);group(2,25,12);group(3,25,10);action('next','[open]');
    return q('[open] .last-set').innerText==='30 × 12' && lastPerformance('胸托划船').key===dateKey(moveDays(currentDate,-2));
  }));
  check('手动开启，部分记录不触发',await go(()=>{
    action('settings','[open]');action('rest-90','#session-dialog');fill('[open] [data-key=load]',32.5);
    return currentClock().rest===90 && q('#rest-slot').hidden;
  }));
  check('完整组触发，编辑不重置',await go(()=>{
    fill('[open] [data-key=reps]',10);advance(12);fill('[open] [data-key=reps]',12);
    return remainingSeconds(currentClock())===78&&q('[data-rest-time]').innerText==='01:18';
  }));
  check('加减 15 秒和跳过',await go(()=>{
    action('plus');const plus=remainingSeconds(currentClock())===93;action('minus');const minus=remainingSeconds(currentClock())===78;action('skip');
    return plus&&minus&&q('#rest-slot').hidden;
  }));
  await go(async()=>{advance(1294);group(1,32.5,10);advance(12);await pendingWrite;document.activeElement.blur()});
  check('返回按钮靠左，计时器靠右，提示下一组',await go(()=>{
    const back=q('#back').getBoundingClientRect(),clock=q('#session-clock').getBoundingClientRect();
    return back.left<30 && clock.right>innerWidth-30 && back.right<clock.left && q('.rest-next').textContent.includes('第 3 组');
  }));
  await shot('rest');
  check('暂停同时冻结训练时长和组间休息',await go(async()=>{
    action('toggle');const t=elapsedMs(currentClock());advance(600);await pendingWrite;
    return elapsedMs(currentClock())===t && remainingSeconds(currentClock())===78 && currentClock().state==='paused';
  }));
  const selected=await go(()=>dateKey(currentDate));
  await evaluate('location.reload();true');
  await waitFor('document.readyState==="complete" && typeof currentClock==="function" && document.querySelectorAll("#days button").length===7','clock reload');
  await init();
  check('刷新保留暂停时长和倒计时',await go(()=>{day(4);return currentClock().state==='paused'&&remainingSeconds(currentClock())===78&&currentClock().ms===1378000}));
  check('切换日期可返回原训练且无重复开场',await go(()=>{
    action('toggle');day(3);advance(10);const ok=!q('#return-session').hidden&&!q('#session-actions [data-session=start]');action('jump');
    return ok&&remainingSeconds(currentClock())===68;
  }));
  check('倒计时归零及关闭后不再触发',await go(()=>{
    advance(69);const ready=q('#rest-slot').innerText.includes('休息结束');action('skip');tap('[data-exercise="1"] summary');group(2,30,10);
    const timed=remainingSeconds(currentClock())===90;action('settings','[open]');action('rest-0','#session-dialog');group(3,30,10);
    return ready&&timed&&!currentClock().rest&&!remainingSeconds(currentClock())&&q('#rest-slot').hidden;
  }));
  check('加组保留历史，额外组无数据时不误填',await go(()=>{
    tap('[open] .add-set');tap('[open] .copy-history');
    const ok=q('[open] [data-key=load][data-set="4"]').value===''&&q('[open] .last-set').textContent==='30 × 12';
    tap('[open] .remove-set');return ok;
  }));
  check('正在训练的备份导入后暂停',await go(()=>{
    const log=mergeCsv(makeCsv(logs),{}).merged[dateKey(currentDate)];
    return log.clock.state==='paused'&&log.clock.ms===elapsedMs(currentClock())&&log.clock.rest===0;
  }));
  check('结束前可补记爬坡',await go(()=>{
    action('finish','[open]');action('climb','#session-dialog');
    if(currentPhase!=='cardio'||document.body.classList.contains('editing'))return false;
    fill('#slope',9);fill('#speed',4.5);fill('#minutes',40);advance(3200);return true;
  }));
  check('结束总结和已有消耗一致，未填满仍可结束',await go(async()=>{
    action('finish','#session-actions');action('end','#session-dialog');await pendingWrite;
    return sessionDialog.open&&sessionDialog.innerText.includes('8 / 16')&&sessionDialog.innerText.includes('40 分钟')&&sessionDialog.innerText.includes(q('#burn').textContent)&&currentClock().state==='ended'&&!q('.compare');
  }));
  await shot('summary');
  check('已结束计时不再增长且 CSV 可完整还原',await go(()=>{
    const c=currentClock(),ms=c.ms;advance(500);
    const csv=makeCsv(logs),restored=mergeCsv(csv,{}).merged;
    return ms===elapsedMs(c)&&makeCsv(restored)===csv&&restored[dateKey(currentDate)].clock.state==='ended';
  }));
  check('继续训练不包含结束期间，下一场默认关闭',await go(async()=>{
    const t=currentClock().ms;action('resume','#session-dialog');advance(10);
    if(elapsedMs(currentClock())!==t+10000)return false;
    action('finish','#session-actions');action('end','#session-dialog');action('home','#session-dialog');day(5);action('start');group(0,0,10);await pendingWrite;
    return currentClock().rest===0 && q('#rest-slot').hidden && summaryStats(sessionForDate(currentDate,todayLog()),todayLog()).volume===0;
  }));
  check('单侧容量按双侧，组数不同不比较',await go(()=>{
    group(0,10,12);const stats=summaryStats(sessionForDate(currentDate,todayLog()),todayLog());
    return stats.volume===240&&comparableWorkout(stats)===null;
  }));
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:710,deviceScaleFactor:1,mobile:true});
  check('320px 录入、设置及总结无横向溢出',await go(()=>{
    if(!fit())return false;action('settings','[open]');if(!fit())return false;action('rest-60','#session-dialog');group(1,10,10);
    if(!fit()||remainingSeconds(currentClock())!==60)return false;
    action('finish','[open]');action('end','#session-dialog');return fit();
  }));
  check('旧 CSV 格式可导入',await go(()=>{
    const head=groupCsvColumns.join(','),line=[dateKey(currentDate),'体重',86,...Array(10).fill('')].join(',');
    return mergeCsv(head+String.fromCharCode(10)+line,{}).merged[dateKey(currentDate)].weight===86;
  }));
  check('同动作和相同组数比较容量',await go(()=>{
    sessionDialog.close();day(4);const l=todayLog(),k=dateKey(moveDays(currentDate,-7));
    logs[k].exercises=structuredClone(l.exercises);
    l.exercises[2]={0:{load:5,reps:10}};l.exercises[3]={0:{load:15,reps:10}};
    logs[k].exercises[2]={0:{load:4,reps:10}};logs[k].exercises[3]={0:{load:15,reps:10}};
    const a=summaryStats(sessionForDate(currentDate,l),l),prev=comparableWorkout(a);
    return prev?.key===k&&a.volume-prev.volume===10;
  }));
  check('开始前可选组间休息，结束后恢复关闭',await go(()=>{
    day(1);action('settings','#session-actions');
    const off=q('.rest-options [aria-pressed=true]').dataset.session==='rest-0';
    action('rest-120','#session-dialog');action('start');group(0,10,8);
    const timed=remainingSeconds(currentClock())===120;
    action('finish','[open]');action('end','#session-dialog');action('home','#session-dialog');
    return off && timed && restSetting()===0 && !remainingSeconds(currentClock());
  }));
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
