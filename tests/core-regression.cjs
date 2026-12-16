const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DIST = (() => { const p = require('path'), f = require('fs'); const a = p.join(__dirname, '..', 'dist'); return f.existsSync(p.join(a, 'index.html')) ? a : p.join(__dirname, '..'); })();
const server = spawn('python3', ['-m', 'http.server', '8742', '--bind', '127.0.0.1'], { cwd: DIST, stdio: 'ignore' });
const PAGE = 'http://127.0.0.1:8742/';
const PROFILE = '/tmp/wf-swap-profile-' + process.pid;
const PORT = 9300 + (process.pid % 300);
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

  // Thursday view
  const thursdayDate = await evaluate(`(() => {
    document.querySelectorAll('#days button')[3].click();
    return dateKey(currentDate);
  })()`);
  const thursday = await evaluate(`(() => {
    const names = [...document.querySelectorAll('#phase-strength [data-exercise] summary strong')].map(n => n.textContent);
    const links = [...document.querySelectorAll('#phase-strength [data-exercise] .demo-link')].map(a => a.getAttribute('href'));
    return { names, links, text: document.querySelector('#phase-strength').textContent };
  })()`);
  check('周四动作已替换', JSON.stringify(thursday.names) === JSON.stringify(['哑铃高脚杯深蹲', '哑铃罗马尼亚硬拉', '臀桥', '俯卧腿弯举']), JSON.stringify(thursday.names));
  check('页面无腿举/坐姿腿弯举', !thursday.text.includes('腿举') && !thursday.text.includes('坐姿腿弯举'), '');
  check('高脚杯深蹲示范链接', thursday.links[0] === 'https://www.acefitness.org/resources/everyone/exercise-library/362/goblet-squat/', thursday.links[0]);
  check('俯卧腿弯举示范链接', thursday.links[3] === 'https://musclewiki.com/exercise/machine-lying-leg-curl', thursday.links[3]);

  // Add a 5th set and fill it
  await evaluate(`(() => {
    document.querySelector('#phase-strength [data-exercise="0"] .add-set').click();
    const d = document.querySelector('#phase-strength [data-exercise="0"]');
    const loads = d.querySelectorAll('[data-key="load"]');
    const reps = d.querySelectorAll('[data-key="reps"]');
    loads[4].value = '20'; loads[4].dispatchEvent(new Event('input', { bubbles: true }));
    reps[4].value = '10'; reps[4].dispatchEvent(new Event('input', { bubbles: true }));
    return loads.length + ':' + reps.length;
  })()`);
  await sleep(200);
  const fifth = await evaluate(`(() => {
    const data = JSON.parse(localStorage.getItem('weekly-fitness-log-v1') || '{}');
    const date = Object.keys(data).find(k => data[k].setCounts && data[k].setCounts['0'] === 5);
    if (!date) return null;
    return { date, load: data[date].exercises['0']['4'].load, reps: data[date].exercises['0']['4'].reps };
  })()`);
  check('第 5 组可加并持久化', fifth && fifth.load === 20 && fifth.reps === 10, JSON.stringify(fifth));

  // Library options exclude unavailable equipment, include replacements
  const library = await evaluate('exerciseLibrary');
  check('动作库已移除腿举/坐姿腿弯举', !library.includes('腿举') && !library.includes('坐姿腿弯举'), '');
  check('动作库含新动作', library.includes('哑铃高脚杯深蹲') && library.includes('俯卧腿弯举'), library.length + ' 项');

  // Old CSV alias import on Thursday
  const importState = await evaluate(`(async () => {
    const header = ['日期','类型','体重（kg）','动作','组次','重量（kg）','次数','爬坡坡度','坡度单位','爬坡时长（分钟）','力量用时（分钟）','爬坡速度（km/h）','动作组数'];
    const q = v => '"' + String(v).replaceAll('"','""') + '"';
    const row = [${JSON.stringify(thursdayDate)},'力量','','腿举',1,40,10,'','','','','',''];
    const csv = '\\uFEFF' + [header, row].map(r => r.map(q).join(',')).join('\\r\\n');
    const file = new File([csv], 'legacy.csv', { type: 'text/csv' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector('#import-file');
    Object.defineProperty(input, 'files', { value: dt.files, configurable: true });
    input.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 600));
    const data = JSON.parse(localStorage.getItem('weekly-fitness-log-v1') || '{}');
    const log = data[${JSON.stringify(thursdayDate)}] || {};
    const status = document.querySelector('#file-status');
    return {
      status: status.textContent,
      error: status.dataset.error,
      load: log.exercises?.['0']?.['0']?.load,
      reps: log.exercises?.['0']?.['0']?.reps,
      summary: document.querySelector('#phase-strength [data-exercise="0"] summary strong')?.textContent
    };
  })()`, true);
  check('不同动作冲突时不覆盖', importState.error==='true' && !importState.load && importState.status.includes('不同动作'), importState.status);
  const history = await evaluate(`(() => {
    const k = dateKey(moveDays(currentDate,-14));
    const original = {[k]:{exerciseNames:{0:'腿举',3:'坐姿腿弯举'},exercises:{0:{0:{load:40,reps:10}},3:{0:{load:20,reps:8}}}}};
    const csv=makeCsv(original);
    const next=mergeCsv(csv,{}).merged;
    return {csv:makeCsv(next)===csv,first:next[k].exerciseNames[0],last:next[k].exerciseNames[3],weight:next[k].exercises[0][0].load};
  })()`);
  check('旧 CSV 独立导入保留原名和重量',history.csv && history.first==='腿举' && history.last==='坐姿腿弯举' && history.weight===40,JSON.stringify(history));

  // Export contains new names only
  const exported = await evaluate(`(() => {
    const data = JSON.parse(localStorage.getItem('weekly-fitness-log-v1') || '{}');
    return makeCsv(data);
  })()`);
  check('CSV 导出新动作名', exported.includes('哑铃高脚杯深蹲'), 'len=' + exported.length);
  check('CSV 导出无旧周四动作', !exported.includes('"腿举"') && !exported.includes('"坐姿腿弯举"'), '');

  // Temporary training on Monday
  await evaluate('document.querySelectorAll("#days button")[0].click(); true');
  const temporary = await evaluate(`(async () => {
    document.querySelector('[data-start-temporary]').click();
    await new Promise(r => setTimeout(r, 200));
    const select = document.querySelector('#temporary-movement');
    if (!select) return { error: 'no picker' };
    select.value = '俯卧腿弯举';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const button = document.querySelector('[data-add-movement]');
    if (!button || button.disabled) return { error: 'add disabled' };
    button.click();
    await new Promise(r => setTimeout(r, 300));
    const data = JSON.parse(localStorage.getItem('weekly-fitness-log-v1') || '{}');
    const key = dateKey(currentDate);
    const monday = data[key] || {};
    return { key, temporary: monday.temporary, movements: monday.temporaryExercises, text: document.querySelector('#phase-strength').textContent };
  })()`, true);
  check('休息日可添加临时动作', temporary.temporary === true && (temporary.movements || []).includes('俯卧腿弯举'), JSON.stringify(temporary));

  // 320px layout
  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 780, deviceScaleFactor: 2, mobile: true });
  await sleep(300);
  const overflow = await evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  check('320px 无横向溢出', overflow <= 1, String(overflow));

  // Screenshot Thursday strength
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await evaluate('showFileStatus("");document.querySelectorAll("#days button")[3].click(); true');
  await sleep(300);
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(SHOTS, 'weekly-fitness-swap-thursday.png'), Buffer.from(shot.data, 'base64'));
  console.log('screenshot: /tmp/weekly-fitness-swap-thursday.png');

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
