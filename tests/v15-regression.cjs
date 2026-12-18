const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const server = spawn('python3', ['-m', 'http.server', '8784', '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const PAGE = 'http://127.0.0.1:8784/';
const PROFILE = '/tmp/wf-v15-' + process.pid;
const PORT = 10800 + (process.pid % 200);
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
    fs.writeFileSync(path.join(require('os').tmpdir(),'fitness-v15-'+name+'.png'),Buffer.from(file.data,'base64'));
  };
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const setup=()=>go(()=>{
    window.q=s=>document.querySelector(s);
    window.tap=s=>{const b=q(s);if(!b)throw new Error('Missing '+s);b.click()};
    window.op=k=>tap('[open].plan-ui '+ '[data-adjust="'+k+'"]');
    window.editor=q('#plan-editor');
    window.sheet=q('#plan-sheet');
    window.ed=k=>tap('#plan-editor [data-adjust="'+k+'"]');
    window.pick=name=>tap('#plan-sheet [data-adjust="pick:'+exerciseLibrary.indexOf(name)+'"]');
    window.ok=async(action='save')=>{
      op(action);
      for(let i=0;i<80&&editor.open&&!q('#plan-note.warn');i++)await new Promise(r=>setTimeout(r,15));
      if(editor.open)throw new Error('Did not save: '+q('#plan-note')?.innerText);
    };
    window.friday=moveDays(weekStart(new Date()),4);
    if(dateKey(friday)<dateKey(new Date()))friday=moveDays(friday,7);
    window.key=i=>dateKey(moveDays(friday,i));
    window.goto=i=>showDate(moveDays(friday,i));
    window.names=i=>sessionForDate(moveDays(friday,i),logs[key(i)])?.exercises;
    window.fit=()=>[document.documentElement,editor,sheet].every(el=>el.scrollWidth<=el.clientWidth+1);
    window.row=(load,reps)=>({load,reps});
    window.fill=(i,k,v)=>{const el=q('[data-exercise="'+i+'"] [data-key="'+k+'"]');el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))};
    window.undoPlan=async()=>{tap('#undo-action');await new Promise(r=>setTimeout(r,120))};
  });
  await setup();
  await go(async()=>{
    goto(0);
    logs[key(-2)]={temporary:true,temporaryExercises:['坐姿划船'],exercises:{0:{0:row(30,12)}}};
    logs[key(-7)]={exercises:{1:{0:row(32.5,10)},2:{0:row(7.5,12)},3:{0:row(20,10)}}};
    logs[key(0)]={weight:89.6,exercises:{0:{0:row(27.5,12),1:row(27.5,10),2:row(25,10),3:row(25,8)}}};
    await save();goto(0);window.before=makeCsv(logs);tap('#adjust-plan');document.activeElement.blur();
  });
  check('默认单次，已填组锁定，历史来自真实记录',await go(()=>editor.open&&q('[data-adjust="once"]').getAttribute('aria-pressed')==='true'&&!q('[data-adjust="swap:0"]')&&q('.plan-ui .lock')&&editor.innerText.includes('32.5 kg')&&q('#plan-rest').innerText.includes('关闭')&&fit()));
  await shot('editor');
  check('同部位替换，含临时记录，排除重复及缺失设备',await go(()=>{
    ed('swap:1');document.activeElement.blur();
    return sheet.open&&q('#plan-sheet select').value==='背部'&&q('#plan-sheet [aria-pressed=true]').innerText.includes('坐姿划船')&&sheet.innerText.includes('30 kg')&&!q('.choices').innerText.includes('胸托划船')&&!exerciseLibrary.includes('腿举')&&!exerciseLibrary.includes('坐姿腿弯举');
  }));
  await shot('sheet');
  check('更换、加到五个、撤销、取消均不写记录',await go(()=>{
    op('use');ed('add');op('use');const full=!q('[data-adjust="add"]')&&q('#plan-total').innerText.includes('20');
    ed('undo');const restored=!!q('[data-adjust="add"]');ed('cancel');
    return full&&restored&&!editor.open&&makeCsv(logs)===before;
  }));
  check('排序跳过锁定，替换一次只影响指定日期',await go(async()=>{
    tap('#adjust-plan');ed('swap:1');op('use');ed('sort');
    const locked=q('[data-adjust="up:1"]').disabled;
    ed('down:1');ed('sort');await ok();
    tap('[data-exercise="2"] summary');
    const prior=q('[data-exercise="2"] .last-set').innerText;
    tap('#back');
    return locked&&names(0)[2]==='坐姿划船'&&names(7)[1]==='胸托划船'&&names(-7)[1]==='胸托划船'&&prior==='30 × 12'&&q('#finished').innerText==='4';
  }));
  check('保存后跨日期撤销不改其他记录',await go(async()=>{
    goto(7);await undoPlan();return dateKey(currentDate)===key(7)&&makeCsv(logs)===before;
  }));
  check('每周计划需再次确认，返回不落盘',await go(()=>{
    goto(0);tap('#adjust-plan');ed('swap:1');op('use');ed('add');pick('哑铃弯举');op('use');ed('weekly');ed('save');
    const visible=sheet.open&&sheet.innerText.includes('更新每周五')&&sheet.innerText.includes('哑铃弯举');
    op('close');return visible&&makeCsv(logs)===before&&editor.open;
  }));
  check('每周更新，过去记录和其他星期不变',await go(async()=>{
    ed('save');await ok('apply');
    return names(0)[1]==='坐姿划船'&&names(7)[4]==='哑铃弯举'&&names(14).length===5&&names(1).length===4&&names(-7)[1]==='胸托划船'&&q('#goal').textContent.trim()==='/ 20';
  }));
  await evaluate('location.reload();true');
  await waitFor('typeof planner==="object" && document.querySelectorAll("#days button").length===7','reload after plan');
  await setup();
  check('刷新保留单次和每周名单，未填写的动作不算训练',await go(()=>{
    goto(7);return names(0)[1]==='坐姿划船'&&names(7)[4]==='哑铃弯举'&&q('#finished').innerText==='0'&&!hasTraining(logs[key(7)]);
  }));
  check('调整后录入，保留单独名单，按真实动作查历史',await go(async()=>{
    fill(1,'load',35);fill(1,'reps',10);await pendingWrite;
    return logs[key(7)].dayPlan[1]==='坐姿划船'&&lastPerformance('坐姿划船',key(14)).sets[0].load===35&&lastPerformance('胸托划船',key(14)).key===key(-7);
  }));
  check('修改模板不重命名已有日期，未来空白日跟随',await go(async()=>{
    goto(0);tap('#adjust-plan');ed('swap:1');pick('单臂哑铃划船');op('use');ed('weekly');ed('save');await ok('apply');
    return names(7)[1]==='坐姿划船'&&names(14)[1]==='单臂哑铃划船'&&names(-7)[1]==='胸托划船';
  }));
  check('单侧次数、容量、热量、演示跟随更换后的动作',await go(async()=>{
    goto(14);fill(1,'load',12);fill(1,'reps',10);await pendingWrite;
    const session=sessionForDate(currentDate,todayLog()),stats=summaryStats(session,todayLog());
    return strengthDuration(session,todayLog()).minutes===1&&stats.volume===240&&q('[data-exercise="1"] .demo-link').href.includes('single-arm-row')&&q('#burn').textContent!=='—';
  }));
  check('未填全也锁定，移除前项后剩余记录按名称移动',await go(async()=>{
    fill(3,'load',18);await pendingWrite;
    tap('#adjust-plan');const locked=!q('[data-adjust="swap:3"]');ed('swap:0');op('remove');op('drop');await ok();
    return locked&&names(14)[0]==='单臂哑铃划船'&&todayLog().exercises[0][0].load===12&&todayLog().exercises[2][0].load===18&&q('#goal').textContent.trim()==='/ 16';
  }));
  check('新增组、计时及休息触发位置随动作映射',await go(async()=>{
    const log=todayLog();log.clock={state:'paused',ms:1000,since:0,rest:90,until:91000,span:90,trigger:'2-0'};
    log.setCounts={2:5};await save();goto(14);tap('#adjust-plan');ed('swap:1');op('remove');op('drop');await ok();
    return todayLog().setCounts[1]===5&&todayLog().clock.trigger==='1-0'&&remainingSeconds(currentClock())===90&&q('#goal').textContent.trim()==='/ 13';
  }));
  check('保存后新增训练时拒绝覆盖式撤销',await go(async()=>{
    fill(1,'reps',9);await pendingWrite;await undoPlan();
    return todayLog().exercises[1][0].reps===9&&names(14).length===3&&q('#file-status').innerText.includes('未覆盖');
  }));
  check('CSV 迁移恢复每周计划、例外、动作组数及已填记录',await go(()=>{
    const csv=makeCsv(logs),result=mergeCsv(csv,{}).merged;
    return makeCsv(result)===csv&&result[key(0)].weeklyPlan.length===5&&result[key(14)].dayPlan.length===3&&result[key(7)].exercises[1][0].load===35&&sessionForDate(moveDays(friday,21),undefined,result).exercises[1]==='单臂哑铃划船';
  }));
  check('CSV 拒绝重名动作、无效计划与错误归属',await go(()=>{
    const csv=makeCsv(logs);
    const reject=(text,base)=>{try{mergeCsv(text,base);return false}catch{return true}};
    return reject(csv.replace('上斜器械推胸|单臂哑铃划船','上斜器械推胸|上斜器械推胸'),{})&&reject(csv.replace('上斜器械推胸|单臂哑铃划船','错误|单臂哑铃划船'),{})&&reject(csv,{[key(0)]:{exercises:{1:{0:row(30,8)}}}});
  }));
  check('清空当日不删除每周计划，仍可撤销',await go(async()=>{
    goto(0);tap('#manage');tap('[data-clear-day]');tap('#confirm-ok');await new Promise(r=>setTimeout(r,100));await pendingWrite;
    const kept=names(21)[1]==='单臂哑铃划船'&&!todayLog().exercises;
    await undoPlan();await pendingWrite;
    return kept&&!!todayLog().exercises;
  }));
  check('无数据计划日添加、删除后不误记训练',await go(async()=>{
    goto(21);tap('#adjust-plan');ed('swap:2');op('remove');op('drop');await ok();
    return !hasTraining(todayLog())&&hasData(todayLog())&&names(21).length===4&&names(28).length===5;
  }));
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:710,deviceScaleFactor:1,mobile:true});
  check('320px 排序及动作选择无横向溢出',await go(()=>{
    tap('#adjust-plan');ed('sort');const sorted=fit();ed('sort');ed('swap:0');
    const sel=q('#plan-sheet select');sel.value='臀腿';sel.dispatchEvent(new Event('change',{bubbles:true}));
    const ok=fit()&&q('.choices').innerText.includes('坐姿腿屈伸');op('close');ed('cancel');return sorted&&ok;
  }));
  check('周四调整后名称固定且可从 CSV 还原',await go(async()=>{
    goto(6);tap('#adjust-plan');ed('sort');ed('down:0');ed('sort');await ok();fill(0,'load',8);fill(0,'reps',11);await pendingWrite;
    const merged=mergeCsv(makeCsv(logs),{}).merged;
    return names(6)[0]==='哑铃罗马尼亚硬拉'&&merged[key(6)].dayPlan[0]===names(6)[0]&&!todayLog().exerciseNames;
  }));
  check('其他页面先写入的记录不会被调整草稿覆盖',await go(async()=>{
    goto(28);tap('#adjust-plan');ed('swap:2');op('use');
    const data=JSON.parse(localStorage.getItem(storageKey));data[key(28)]={weight:85.2};localStorage.setItem(storageKey,JSON.stringify(data));ed('save');
    await new Promise(r=>setTimeout(r,150));
    const ok=editor.open&&q('#plan-note.warn')&&JSON.parse(localStorage.getItem(storageKey))[key(28)].weight===85.2;
    ed('cancel');return !!ok;
  }));
  check('过去日期只能单次调整，进展按实际动作显示',await go(async()=>{
    goto(-7);tap('#adjust-plan');const only=!q('#plan-editor [data-adjust="weekly"]');
    ed('swap:0');pick('器械推胸');op('use');await ok();
    fill(0,'load',33);fill(0,'reps',9);await pendingWrite;
    tap('#view-progress');tap('[data-mode="lift"]');const select=q('#progress-lift');select.value='器械推胸';select.dispatchEvent(new Event('change',{bubbles:true}));
    const real=q('#progress-num').innerText==='33'&&q('#progress-logs').innerText.includes('297 kg');
    tap('#view-training');return real&&only&&names(-7)[1]==='胸托划船';
  }));
  check('跨越锁定动作排序，保留既有组次',await go(async()=>{
    goto(-14);fill(1,'load',28);await pendingWrite;tap('#adjust-plan');ed('sort');ed('down:0');ed('sort');await ok();
    return names(-14)[2]==='上斜器械推胸'&&names(-14)[1]==='胸托划船'&&todayLog().exercises[1][0].load===28;
  }));
  check('计划结构与并发加组冲突时拒绝错配',await go(()=>{
    try{mergeEdits({}, {dayPlan:names(0)}, {setCounts:{0:5}});return false}catch{return true}
  }));
  check('休息日临时训练入口保持可用，新增动作有示范',await go(()=>{
    goto(-2);return !q('#adjust-plan')&&!!q('#temporary-movement')&&newDemos.every(([name])=>exerciseDemos[name].url.startsWith('https://'))&&sessionForDate(currentDate,{temporary:true,temporaryExercises:['单臂哑铃划船']}).guide==='upper';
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
