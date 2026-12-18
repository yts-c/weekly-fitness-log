const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const server = spawn('python3', ['-m', 'http.server', '8783', '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const PAGE = 'http://127.0.0.1:8783/';
const PROFILE = '/tmp/wf-v14-' + process.pid;
const PORT = 10600 + (process.pid % 200);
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
    fs.writeFileSync(path.join(require('os').tmpdir(),'fitness-v14-'+name+'.png'),Buffer.from(file.data,'base64'));
  };
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await go(()=>{
    window.q=s=>document.querySelector(s);
    window.tap=s=>q(s).click();
    window.fit=()=>document.documentElement.scrollWidth<=innerWidth;
    window.openWeek=()=>tap('[data-mode="week"]');
    window.openLift=name=>{
      tap('[data-mode="lift"]');
      const sel=q('#progress-lift');
      sel.value=name;
      sel.dispatchEvent(new Event('change',{bubbles:true}));
    };
    window.monday=moveDays(weekStart(new Date()),-7);
    window.key=i=>dateKey(moveDays(monday,i));
    window.row=(load,reps)=>({load,reps});
    window.report=()=>Array.from(document.querySelectorAll('#progress-numbers strong'),e=>e.innerText);
    tap('#view-progress');
  });
  check('空周报与四个导航',await go(()=>currentView==='progress'&&q('#progress-num').innerText==='—'&&q('.empty-series')&&
    document.querySelectorAll('.view-tabs button').length===4&&q('#days').offsetHeight===0&&q('#headline').innerText==='训练进展'&&fit()));
  await shot('empty');
  check('无动作时说明如何记录',await go(()=>{
    tap('[data-mode="lift"]');const ok=!q('#progress-empty').hidden&&q('#progress-history').hidden;openWeek();return ok;
  }));
  await go(async()=>{
    tap('#view-training');
    const averages=[90.6,90.1,90,89.6];
    const walk=[0,40,30,30,45,35,35];
    const loads=[27.5,30,30,32.5];
    for(let w=0;w<4;w++){
      const first=(w-3)*7;
      for(let d=0;d<7;d++){
        const log=logs[key(first+d)]={};
        if(d<6)log.weight=averages[w]+(d%2?.2:-.2);
        if(w===3&&walk[d])Object.assign(log,{slope:9,speed:4.5,minutes:walk[d]});
        if(w===3&&d===2)log.temporary=true;
        if(!plan[moveDays(monday,d).getDay()])continue;
        log.exercises=Array.from({length:4},()=>Array.from({length:4},()=>row(20,10)));
        if(d===4)log.exercises[1]=[12,10,10,9].map(n=>row(loads[w],n));
        if(d===4&&w===3)log.exercises[0].push(row(22.5,8));
        if(d===5)log.exercises[3]=[row(0,12)];
        if(d===5&&w===3)log.exercises[3]=Array.from({length:4},()=>row(0,12));
      }
    }
    logs[key(4)].clock={state:'paused',since:0,rest:0,ms:123456};
    logs[key(7+4+14)]={weight:55,exercises:{1:{0:row(99,10)}}};
    showDate(moveDays(monday,4));await save();
    window.original=makeCsv(logs);
    tap('#view-progress');
    document.activeElement.blur();
    return true;
  });
  check('每周平均、与前周比较和称重天数',await go(()=>q('#progress-num').innerText==='89.6'&&q('#progress-count').innerText.includes('6 天')&&q('#progress-change').innerText.includes('−0.4')));
  check('计划、临时、有效组数和爬坡合计',await go(()=>report().join('|')==='5 / 5 次|81 组|215 分钟'&&q('#progress-extra').innerText.includes('1 次')&&q('#progress-days .extra')!==null));
  check('当前暂停计时在新页面仍可见',await go(()=>!q('#session-clock').hidden&&q('#session-clock').innerText.includes('已暂停')));
  await shot('week');
  check('休息日临时爬坡与普通休息日',await go(()=>{
    tap('[data-day="2"]');const ok=q('#progress-day').innerText.includes('临时训练')&&q('#progress-day').innerText.includes('30 分钟');
    tap('[data-day="0"]');return ok&&q('#progress-day').innerText.includes('休息日');
  }));
  check('点选图表更换周报，箭头选择周次，保留计时日期',await go(()=>{
    tap('#progress-chart [data-point="1"]');const ok=q('#progress-num').innerText==='90.1';tap('[data-move="1"]');
    return ok&&q('#progress-num').innerText==='90.0'&&dateKey(currentDate)===key(4)&&currentClock().ms===123456;
  }));
  check('周报跳到动作，最高负重、次数、容量和差值',await go(()=>{
    tap('[data-move="1"]');tap('[data-go=lift]');openLift('胸托划船');
    return q('#progress-num').innerText==='32.5'&&q('#progress-count').innerText.includes('12 次')&&q('#progress-change').innerText.includes('+2.5')&&q('#progress-logs').innerText.includes('1,332.5 kg')&&q('#progress-logs').innerText.includes('4 组 · 41 次');
  }));
  await go(()=>document.activeElement.blur());
  await shot('lift');
  check('选历史点，展开与收起记录',await go(()=>{
    tap('[data-point="0"]');const ok=q('#progress-num').innerText==='27.5'&&q('[data-log="3"]').getAttribute('aria-expanded')==='true';
    tap('[data-log="3"]');return ok&&!q('.setlist');
  }));
  check('五组记录完整，浏览不更改原始数据',await go(()=>{
    openLift('上斜器械推胸');return document.querySelectorAll('.setlist span').length===5&&q('.setlist').innerText.includes('第 5 组')&&original===makeCsv(logs);
  }));
  check('自重组按 0 kg，单侧容量按双侧',await go(()=>{
    openLift('站姿提踵');const ok=q('#progress-num').innerText==='0'&&q('#progress-note').innerText.includes('自重');
    openLift('扶支撑分腿蹲');return ok&&q('[data-log="0"]').innerText.includes('1,600 kg')&&q('#progress-note').innerText.includes('双侧');
  }));
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});
  check('320px 计时栏、周报及动作明细无横向溢出',await go(()=>{
    openLift('哑铃罗马尼亚硬拉');const ok=fit();openWeek();tap('[data-day="4"]');document.activeElement.blur();
    return ok&&fit()&&q('.view-tabs').getBoundingClientRect().width<=320;
  }));
  await shot('small');
  check('周报进入实际训练日期',await go(()=>{
    tap('[data-day="2"]');tap('#progress-day');return currentView==='training'&&dateKey(currentDate)===key(2)&&q('#days').offsetHeight>0&&q('#headline').innerText==='临时训练'&&!q('#return-session').hidden;
  }));
  check('切回训练不改变休息默认值',await go(()=>{
    tap('#return-session');return dateKey(currentDate)===key(4)&&currentClock().rest===0&&currentClock().ms===123456;
  }));
  check('不完整组、未填全爬坡和未来记录不进入统计',await go(()=>{
    logs[key(2)]={temporary:true,temporaryExercises:['胸托划船'],exercises:{0:{0:{load:105}}},minutes:50,slope:10};
    logs[key(4)].exercises[1][0]={load:75};delete logs[key(4)].minutes;
    tap('#view-progress');openWeek();
    const ok=report().join('|')==='5 / 5 次|80 组|140 分钟'&&q('#progress-extra').innerText.includes('0 次');
    openLift('胸托划船');return ok&&q('#progress-num').innerText==='32.5'&&q('.setlist').innerText.includes('第 2 组')&&!q('.setlist').innerText.includes('第 1 组');
  }));
  check('临时训练按名字匹配、动作翻页及真实组号',await go(()=>{
    logs[key(2)].exercises[0][2]=row(31,11);updateSummary();
    const ok=!q('#progress-pages').hidden&&q('[data-log="1"]').innerText.includes('341 kg');
    tap('[data-log="1"]');const added=q('.setlist').innerText.includes('第 3 组');
    tap('[data-page="1"]');const old=q('#progress-num').innerText==='27.5'&&q('[data-page="1"]').disabled;
    tap('[data-page="-1"]');return ok&&added&&old&&q('#progress-num').innerText==='32.5';
  }));
  check('空缺周不连线，上一周缺失不计算差值',await go(()=>{
    for(let i=-7;i<0;i++)delete logs[key(i)].weight;
    updateSummary();openWeek();
    const compare=q('#progress-change').innerText==='上周暂无记录'&&document.querySelectorAll('#progress-chart svg path').length===2;
    tap('[data-point="2"]');return compare&&q('#progress-num').innerText==='—'&&q('#progress-count').innerText.includes('0 天');
  }));
  check('跨年范围与旧动作待确认记录',await go(()=>{
    const old='2025-01-02';
    logs[old]={exercises:{0:{0:row(110,12)},3:{0:row(35,10)}},exerciseNames:{3:'坐姿腿弯举'}};
    tap('#view-training');showDate(new Date(old+'T12:00:00'));tap('#view-progress');
    const ok=q('#progress-date').innerText.includes('2024/12/30')&&!q('#progress-lift').textContent.includes('待确认')&&fit();
    openLift('坐姿腿弯举');return ok&&q('#progress-num').innerText==='35'&&q('#progress-count').innerText.includes('2025/01/02');
  }));
  check('删除与重新导入刷新进展，CSV 无新增列',await go(()=>{
    const backup=makeCsv(logs);
    logs={};updateSummary();const empty=!q('#progress-empty').hidden;
    logs=mergeCsv(backup,{}).merged;showDate(currentDate);openLift('胸托划船');
    return empty&&q('#progress-num').innerText==='32.5'&&csvColumns.length===15;
  }));
  check('日期切换、进入历史动作时不显示误清空入口',await go(()=>{
    tap('#manage');const ok=q('#menu').open&&getComputedStyle(q('[data-clear-day]')).display==='none';
    tap('#close-menu');tap('#view-training');tap('#manage');const restored=getComputedStyle(q('[data-clear-day]')).display!=='none';
    tap('#close-menu');return ok&&restored;
  }));
  check('周报跨月、跨年连续翻看后返回本周',await go(()=>{
    tap('#view-progress');openWeek();
    for(let n=0;n<150&&!q('[data-move="1"]').disabled;n++)tap('[data-move="1"]');
    const monday=weekStart(new Date());
    return q('[data-move="1"]').disabled&&q('#progress-date').innerText.includes(dateKey(monday).slice(5).replace('-','/'))&&fit();
  }));
  check('实时填写后可查看本周进展，未启动计时仍可用',await go(()=>{
    tap('#view-weight');showDate(new Date());const weight=q('#weight');
    weight.value='90.5';weight.dispatchEvent(new Event('input',{bubbles:true}));
    tap('#view-progress');openWeek();
    return q('#progress-num').innerText==='90.5'&&q('#progress-count').innerText.includes('1 天')&&q('#session-clock').hidden;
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
