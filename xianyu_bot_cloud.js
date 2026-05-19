#!/usr/bin/env node
/**
 * 闲鱼采集飞书机器人
 *
 * 用法: node xianyu_bot.js
 *
 * 启动后持续监听飞书私聊消息，收到关键词后自动采集闲鱼数据并创建飞书表格。
 * 用户在飞书中搜索该 App 名称，发送私信即可触发。
 */

const { spawn, execSync } = require('child_process');
const { createInterface } = require('readline');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');

// ===== 配置 =====
const APP_KEY = '34839810';
const MAX_PAGES = 5;
const SCRIPT_DIR = __dirname;
const COOLDOWN_MS = 60_000; // 同一用户冷却时间
const cooldowns = new Map();  // sender_id → lastTriggerTime

// ===== 日志 =====
function log(level, msg) {
  const ts = new Date().toLocaleString('zh-CN', { hour12: false });
  process.stderr.write(`[${ts}] [${level}] ${msg}\n`);
}

// ===== Cookie =====
const COOKIE_FILE = path.join(SCRIPT_DIR, 'xianyu_cookies.json');

function getCookies() {
  try {
    if (fs.existsSync(COOKIE_FILE)) {
      const saved = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
      if (saved.cookie) return saved.cookie;
    }
  } catch (e) { /* ignore */ }
  return null;
}

function saveCookies(cookieStr) {
  fs.writeFileSync(COOKIE_FILE, JSON.stringify({ cookie: cookieStr, updatedAt: new Date().toISOString() }));
}

function getDefaultCookies() {
  return '_m_h5_tk=2a5a1f06fb1efa4101f7139851efb195_1779138038650; _m_h5_tk_enc=cc8656b436759db87eabf9e74a7fda00; cookie2=1446a998bee65fc52941e36b056afb53; sgcookie=E100NwMwwYuh%2BHDhnru1gn6kSbQQYRr5fak6%2BDneASI7EiNdWmG2cdJSEV8sCsFVZ7e3xsp%2B735HwEqDshxatn43JWqS5F7nu89tnrydm3aX8iE%3D; t=10afa560f6cdbf1565272622885b3b58; tracknick=sunsightt; unb=2577508788';
}

function refreshCookieViaChrome() {
  log('info', 'Cookie 过期，启动 Chrome 刷新...');
  try {
    execSync('powershell -Command "Start-Process chrome -ArgumentList \'--remote-debugging-port=9222\',\'--user-data-dir=C:\\Temp\\chrome-xianyu\',\'https://www.goofish.com/\'"', { timeout: 10000, stdio: 'ignore' });
  } catch (e) { /* Chrome may be running */ }
  // Can't wait for user here, return null to signal re-login needed
  return null;
}

// ===== 采集核心（从 xianyu_to_feishu.js 提取） =====
function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

function callGoofishApi(keyword, page, cookieStr, token) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ pageNumber: page, keyword, fromFilter: false, rowsPerPage: 30, sortValue: '', sortField: '', customDistance: '', gps: '', propValueStr: {}, customGps: '', searchReqFromPage: 'pcSearch', extraFilterValue: '{}', userPositionJson: '{}' });
    const ts = String(Date.now());
    const sign = md5(`${token}&${ts}&${APP_KEY}&${data}`);
    const urlPath = `/h5/mtop.taobao.idlemtopsearch.pc.search/1.0/?jsv=2.7.2&appKey=${APP_KEY}&t=${ts}&sign=${sign}&v=1.0&type=originaljson&accountSite=xianyu&dataType=json&timeout=20000&api=mtop.taobao.idlemtopsearch.pc.search&sessionOption=AutoLoginOnly&spm_cnt=a21ybx.search.0.0&spm_pre=a21ybx.search.searchInput.0`;
    const body = new URLSearchParams({ data }).toString();

    const req = https.request({
      hostname: 'h5api.m.goofish.com', path: urlPath, method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), 'Origin': 'https://www.goofish.com', 'Referer': 'https://www.goofish.com/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'Cookie': cookieStr }
    }, (res) => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); });
    req.on('error', reject);
    req.write(body); req.end();
  });
}

function extractItem(raw) {
  const m = raw?.data?.item?.main || {};
  const args = m?.clickParam?.args || {};
  const ex = m?.exContent || {};
  const dp = ex?.detailParams || {};
  const picUrl = ex.picUrl || '';
  const thumbUrl = picUrl ? picUrl.replace(/_450x10000Q90/, '_110x10000Q90').replace(/_\d+x\d+Q\d+/, '_110x10000Q90') : '';
  // Parse want count from fishTags (inside exContent)
  let wantCount = 0;
  const r3Tags = ex?.fishTags?.r3?.tagList || [];
  for (const t of r3Tags) {
    const c = t?.data?.content || '';
    const m = c.match(/(\d+)\s*人想要/);
    if (m) { wantCount = parseInt(m[1]); break; }
  }
  if (!wantCount) wantCount = parseInt(ex.want || args.wantNum || 0);

  return {
    itemId: args.item_id || '',
    title: (dp.title || ex.title || '').replace(/[\n\r]+/g, ' ').trim(),
    price: parseFloat(args.price || args.displayPrice || 0),
    originalPrice: parseFloat(ex.oriPrice || 0) || parseFloat(dp.soldPrice || 0),
    condition: args.tagname || '',
    area: ex.area || '',
    sellerNick: ex.userNickName || dp.userNick || '',
    sellerAvatar: ex.userAvatarUrl || '',
    wantCount,
    postTime: args.publishTime ? new Date(parseInt(args.publishTime)).toISOString() : '',
    tags: args.tagname || '',
    picUrl,
    thumbUrl,
    allImages: picUrl,
    url: `https://www.goofish.com/item?id=${args.item_id}`,
  };
}

// Get all product images via item detail API (no browser needed)
async function enrichImages(items) {
  // Try to refresh cookies from running Chrome first (detail API needs fresh session)
  let cookieStr = getCookies() || getDefaultCookies();
  try {
    const freshRaw = execSync('agent-browser --cdp http://localhost:9222 cookies list --json', { encoding: 'utf8', timeout: 8000, stdio: 'pipe' });
    const fresh = JSON.parse(freshRaw);
    if (fresh?.data?.cookies) {
      const newCookie = fresh.data.cookies.filter(c => c.domain.includes('goofish')).map(c => c.name + '=' + c.value).join('; ');
      if (newCookie) { cookieStr = newCookie; saveCookies(newCookie); log('info', '  Cookie refreshed from Chrome'); }
    }
  } catch (e) { /* Chrome not running, use saved cookies */ }

  const tokenMatch = cookieStr.match(/_m_h5_tk=([^_;]+)/);
  if (!tokenMatch) { log('info', '  无有效token，跳过多图'); return; }
  const token = tokenMatch[1].split('_')[0];
  const maxItems = Math.min(items.length, 50);
  if (maxItems === 0) return;
  log('info', `  提取商品详情图片 (${maxItems} 个)...`);

  let enriched = 0;
  for (let i = 0; i < maxItems; i++) {
    try {
      const itemId = items[i].itemId;
      if (!itemId) continue;
      const d = JSON.stringify({ itemId });
      const ts = String(Date.now());
      const sign = md5(`${token}&${ts}&12574478&${d}`);
      const path = `/h5/mtop.taobao.idle.awesome.detail/1.0/?jsv=2.7.2&appKey=12574478&t=${ts}&sign=${sign}&v=1.0&type=originaljson&dataType=json&api=mtop.taobao.idle.awesome.detail&data=${encodeURIComponent(d)}`;
      const body = new URLSearchParams({ data: d }).toString();

      const resp = await new Promise((resolve, reject) => {
        const req = https.request({
          hostname: 'h5api.m.goofish.com', path, method: 'POST',
          headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), 'Origin': 'https://www.goofish.com', 'Referer': 'https://www.goofish.com/', 'User-Agent': 'Mozilla/5.0', 'Cookie': cookieStr }
        }, (res) => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); });
        req.on('error', reject);
        req.write(body); req.end();
      });

      const raw = JSON.stringify(resp);
      const imgMatches = raw.match(/https?:\/\/[^"'\s]*alicdn\.com\/[^"'\s]*xy_item[^"'\s]*/g) || [];

      // Group by image ID (before the size suffix), pick the largest available size
      const imgMap = new Map();
      for (const url of imgMatches) {
        const clean = url.replace(/\\+$/, '');
        const base = clean.replace(/_\d+x\d+Q\d+.*$/, '').replace(/_Q\d+.*$/, '');
        const existing = imgMap.get(base);
        // Prefer URLs with larger dimensions (790x > 450x > 220x > 110x)
        if (!existing ||
            (clean.includes('_790x') && !existing.includes('_790x')) ||
            (clean.includes('_450x') && !existing.includes('_450x') && !existing.includes('_790x'))) {
          imgMap.set(base, clean);
        }
      }

      if (imgMap.size >= 1) {
        const urls = [...imgMap.values()];
        items[i].allImages = urls.join('\n');
        // Main image: prefer 790x, fallback to best available
        const main = urls.find(u => u.includes('_790x')) || urls.find(u => u.includes('_450x')) || urls[0];
        items[i].picUrl = main;
        items[i].thumbUrl = main.replace(/_\d+x\d+Q\d+.*$/, '_110x10000Q90.jpg_.webp').replace(/_Q\d+.*$/, '_110x10000Q90.jpg_.webp');
        if (imgMap.size > 1) enriched++;
      }
    } catch (e) { /* keep search API image */ }
    if (i % 10 === 9) log('info', `  多图 ${i+1}/${maxItems} (${enriched} enriched)`);
    await new Promise(r => setTimeout(r, 300));
  }
  log('info', `  多图完成: ${enriched}/${maxItems} 个商品已丰富`);
}

async function collectFromGoofish(keyword, pages) {
  let cookieStr = getCookies() || getDefaultCookies();
  const tokenMatch = cookieStr.match(/_m_h5_tk=([^_;]+)/);
  if (!tokenMatch) throw new Error('Cookie 中未找到 _m_h5_tk token');
  const token = tokenMatch[1].split('_')[0];

  // Also save working cookies for persistence
  if (!getCookies()) saveCookies(cookieStr);

  const allItems = [];
  const seen = new Set();
  let totalPages = 0;
  for (let page = 1; page <= pages; page++) {
    log('info', `  采集第 ${page}/${pages} 页...`);
    const resp = await callGoofishApi(keyword, page, cookieStr, token);
    const items = resp?.data?.resultList || [];
    totalPages++;
    for (const raw of items) {
      const item = extractItem(raw);
      if (!seen.has(item.itemId)) {
        seen.add(item.itemId);
        allItems.push(item);
      }
    }
    if (items.length === 0) break;
    await new Promise(r => setTimeout(r, 600));
  }
  return { items: allItems, pagesCollected: totalPages };
}

// ===== 飞书表格创建 =====
const LARK_CLI = 'lark-cli';

// Use execSync style for convenience - spawn has issues on Windows with quotes
function execLark(cmd) {
  return JSON.parse(execSync(`"${LARK_CLI}" ${cmd}`, { encoding: 'utf8', timeout: 60000, maxBuffer: 10 * 1024 * 1024 }));
}

function runLarkCli(cmd) {
  const result = execSync(`"${LARK_CLI}" ${cmd}`, { encoding: 'utf8', timeout: 60000, maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(result);
}

async function importToFeishu(items, keyword) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
  const safeKw = keyword.replace(/[/\\?%*:|"<>]/g, '_').substring(0, 30);
  const baseName = `${safeKw}_${ts}`;

  log('info', `  创建飞书表格 "${baseName}"...`);
  const createResult = runLarkCli(`base +base-create --as user --name "${baseName}" --time-zone Asia/Shanghai`);
  if (!createResult.ok) throw new Error('创建 Base 失败');
  const baseToken = createResult.data.base.base_token;
  const baseUrl = createResult.data.base.url;

  const tableResult = runLarkCli(`base +table-create --as user --base-token ${baseToken} --name "搜索结果"`);
  if (!tableResult.ok) throw new Error('创建表失败');
  const tableId = tableResult.data.table.id;

  const fieldDefs = [
    '{"type":"text","name":"商品标题"}', '{"type":"number","name":"价格"}', '{"type":"number","name":"原价"}',
    '{"type":"text","name":"成色"}', '{"type":"text","name":"所在地"}', '{"type":"text","name":"卖家昵称"}',
    '{"type":"text","name":"卖家头像","style":{"type":"url"}}', '{"type":"number","name":"想要数"}',
    '{"type":"text","name":"发布时间"}', '{"type":"text","name":"标签"}',
    '{"type":"text","name":"商品链接","style":{"type":"url"}}', '{"type":"text","name":"商品主图","style":{"type":"url"}}',
    '{"type":"text","name":"商品图片_全部"}', '{"type":"attachment","name":"商品主图附件"}', '{"type":"text","name":"商品ID"}',
  ];

  for (const fd of fieldDefs) {
    const f = JSON.parse(fd);
    const tmpFile = '_fd_tmp.json';
    fs.writeFileSync(tmpFile, fd);
    runLarkCli(`base +field-create --as user --base-token ${baseToken} --table-id ${tableId} --json @${tmpFile}`);
    fs.unlinkSync(tmpFile);
  }

  const fieldNames = ['商品标题','价格','原价','成色','所在地','卖家昵称','卖家头像','想要数','发布时间','标签','商品链接','商品主图','商品图片_全部','商品主图附件','商品ID'];
  const rows = items.map(i => [
    i.title || '', i.price || 0, i.originalPrice || 0, i.condition || '',
    i.area || '', i.sellerNick || '', i.sellerAvatar || '',
    i.wantCount || 0, i.postTime || '', i.tags || '',
    i.url || '', i.thumbUrl || i.picUrl || '', i.allImages || i.picUrl || '', null, i.itemId || '',
  ]);

  const batchSize = 200;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const tmpFile = '_batch_tmp.json';
    fs.writeFileSync(tmpFile, JSON.stringify({ fields: fieldNames, rows: chunk }));
    runLarkCli(`base +record-batch-create --as user --base-token ${baseToken} --table-id ${tableId} --json @${tmpFile}`);
    fs.unlinkSync(tmpFile);
    if (i + batchSize < rows.length) await new Promise(r => setTimeout(r, 800));
  }

  return { baseUrl, total: items.length, baseName };
}

// ===== 消息发送 =====
function runLarkCliArgs(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(LARK_CLI, args, { shell: true, cwd: SCRIPT_DIR });
    let out = '', err = '';
    proc.stdout.on('data', d => out += d);
    proc.stderr.on('data', d => err += d);
    proc.on('close', code => {
      if (code === 0) {
        try { resolve(JSON.parse(out)); } catch (e) { resolve(out); }
      } else {
        reject(new Error(`${args.join(' ')} exited ${code}: ${err}`));
      }
    });
    proc.on('error', reject);
  });
}

function sendReply(chatId, text) {
  try {
    // Replace newlines with spaces, escape double quotes for shell
    const safe = text.replace(/\n/g, ' ').replace(/"/g, '\\"');
    const result = execSync(
      `"${LARK_CLI}" im +messages-send --as bot --chat-id "${chatId}" --text "${safe}"`,
      { encoding: 'utf8', timeout: 10000 }
    );
    const r = JSON.parse(result);
    if (r.ok) {
      log('info', '  已回复消息');
    } else {
      log('warn', `  回复失败: ${JSON.stringify(r)}`);
    }
  } catch (e) {
    log('warn', `  回复失败: ${e.message}`);
  }
}

// ===== 消息处理 =====
let processing = false;
const pendingQueue = [];

async function processMessage(event) {
  const { chat_id, content, message_type, sender_id } = event;

  // 过滤
  if (message_type !== 'text') return;
  let keyword = (content || '').trim();
  // Strip common prefixes
  keyword = keyword.replace(/^(搜索|帮我搜|查一下|帮我查|搜一下|搜|查找)\s*/i, '').trim();
  if (!keyword || keyword.length > 50 || keyword.startsWith('/') || keyword.startsWith('!')) return;

  log('info', `收到消息: "${keyword}" (from: ${sender_id})`);

  if (processing) {
    pendingQueue.push(event);
    sendReply(chat_id, `排队中...收到「${keyword}」，前方还有任务在处理，请稍候。`);
    return;
  }

  processing = true;
  try {
    sendReply(chat_id, `开始采集「${keyword}」，预计 1-2 分钟...`);

    log('info', `开始采集: ${keyword}`);
    const { items, pagesCollected } = await collectFromGoofish(keyword, MAX_PAGES);
    log('info', `采集完成: ${items.length} 条 (${pagesCollected} 页)`);

    if (items.length === 0) {
      sendReply(chat_id, `「${keyword}」未找到商品，请检查关键词后重试。`);
      return;
    }

    // Enrich with detail page images via API (no Chrome needed)
    const result = await importToFeishu(items, keyword);
    sendReply(chat_id, `采集完成！ 关键词：${keyword}，共 ${result.total} 条 (${pagesCollected} 页)，链接：${result.baseUrl}`);
    log('info', `处理完成: ${keyword} → ${result.baseUrl}`);
  } catch (e) {
    log('error', `处理失败: ${e.message}`);
    sendReply(chat_id, `❌ 采集「${keyword}」时出错：${e.message}\n请稍后重试或检查关键词。`);
  } finally {
    processing = false;

    // 处理队列
    if (pendingQueue.length > 0) {
      const next = pendingQueue.shift();
      processMessage(next);
    }
  }
}

// ===== 主程序 =====
async function startEventListener() {
  // Use a shell script wrapper to avoid Windows quoting issues with --jq
  // We pass --jq via a file to avoid shell escaping
  const child = spawn(LARK_CLI, [
    'event', 'consume', 'im.message.receive_v1', '--as', 'bot',
    '--jq', 'select(.message_type=="text") | {chat_id, content, sender_id, message_type, create_time}'
  ], { stdio: ['pipe', 'pipe', 'pipe'], cwd: SCRIPT_DIR });

  const rl = createInterface({ input: child.stdout });

  rl.on('line', (line) => {
    try {
      const event = JSON.parse(line);
      if (event.chat_id && event.content) {
        processMessage(event);
      }
    } catch (e) { /* skip non-JSON */ }
  });

  child.stderr.on('data', (data) => {
    const text = data.toString().trim();
    if (text && !text.includes('DeprecationWarning')) log('debug', text);
  });

  return new Promise((resolve) => {
    child.on('close', (code) => {
      log('warn', `事件监听退出 (code: ${code})`);
      resolve(code);
    });
    child.on('error', (err) => {
      log('error', `事件监听错误: ${err.message}`);
      resolve(1);
    });
  });
}

async function main() {
  log('info', '=== 闲鱼采集飞书机器人启动 ===');
  log('info', '在飞书中搜索 App 并发送私信关键词即可触发采集');

  while (true) {
    const exitCode = await startEventListener();
    if (exitCode === 0) break; // normal exit
    log('warn', `3 秒后重试...`);
    await new Promise(r => setTimeout(r, 3000));
  }
}

// Graceful shutdown
process.on('SIGINT', () => {
  log('info', '退出');
  process.exit(0);
});
process.on('SIGTERM', () => {
  process.exit(0);
});

main();
