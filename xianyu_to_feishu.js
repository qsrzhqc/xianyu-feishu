#!/usr/bin/env node
/**
 * 闲鱼商品采集 → 飞书多维表格 一键工作流
 *
 * 用法:
 *   node xianyu_to_feishu.js "沉香手串"
 *   node xianyu_to_feishu.js "https://www.goofish.com/search?q=小叶紫檀手串"
 *   node xianyu_to_feishu.js "紫檀手串" --pages 3
 */

const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const APP_KEY = '34839810';
const DEFAULT_PAGES = 5;
const SCRIPT_DIR = __dirname;

// Short sleep helper
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ===== Cookie =====
const COOKIE_FILE = path.join(__dirname, 'xianyu_cookies.json');

function getSavedCookies() {
  try {
    if (fs.existsSync(COOKIE_FILE)) {
      const saved = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
      if (saved.cookie) return saved.cookie;
    }
  } catch (e) { /* ignore */ }
  return null;
}

function getHardcodedCookies() {
  return '_m_h5_tk=2a5a1f06fb1efa4101f7139851efb195_1779138038650; _m_h5_tk_enc=cc8656b436759db87eabf9e74a7fda00; cookie2=1446a998bee65fc52941e36b056afb53; sgcookie=E100NwMwwYuh%2BHDhnru1gn6kSbQQYRr5fak6%2BDneASI7EiNdWmG2cdJSEV8sCsFVZ7e3xsp%2B735HwEqDshxatn43JWqS5F7nu89tnrydm3aX8iE%3D; t=10afa560f6cdbf1565272622885b3b58; tracknick=sunsightt; unb=2577508788';
}

function refreshCookiesFromChrome() {
  console.error('\n=== Cookie 刷新 ===');
  console.error('正在启动 Chrome 浏览器...');
  try {
    execSync('powershell -Command "Start-Process chrome -ArgumentList \'--remote-debugging-port=9222\',\'--user-data-dir=C:\\Temp\\chrome-xianyu\',\'https://www.goofish.com/\'"', { timeout: 10000, stdio: 'ignore' });
  } catch (e) { /* Chrome may already be running */ }

  console.error('请在 Chrome 窗口中登录闲鱼（扫码或账号密码）。');
  console.error('登录完成后，按 Enter 继续...');

  // Simple stdin wait
  require('fs').readSync(process.stdin.fd, Buffer.alloc(1), 0, 1);

  try {
    const result = execSync('agent-browser --cdp http://localhost:9222 cookies list --json', { timeout: 10000, encoding: 'utf8' });
    const data = JSON.parse(result);
    const cookies = data?.data?.cookies || [];
    const cookieStr = cookies.map(c => `${c.name}=${c.value}`).join('; ');
    if (cookieStr) {
      fs.writeFileSync(COOKIE_FILE, JSON.stringify({ cookie: cookieStr, updatedAt: new Date().toISOString() }));
      console.error('Cookie 已保存到', COOKIE_FILE);
      console.error('=== Cookie 刷新完成 ===\n');
      return cookieStr;
    }
  } catch (e) {
    console.error('Failed to get cookies from Chrome:', e.message);
  }
  console.error('Cookie 刷新失败，使用备用 Cookie...\n');
  return null;
}

function getCookies() {
  // 1. Try saved cookies from file
  const saved = getSavedCookies();
  if (saved) {
    process.stderr.write('Using saved cookies.\n');
    return saved;
  }
  // 2. Try hardcoded fallback
  process.stderr.write('Using default cookies.\n');
  return getHardcodedCookies();
}

// ===== API =====
function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

function callApi(keyword, page, cookieStr, token) {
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

function makeThumbUrl(picUrl) {
  if (!picUrl) return '';
  // alicdn images: replace _450x10000Q90 with _110x10000Q90 for thumbnail
  return picUrl.replace(/_450x10000Q90/, '_110x10000Q90').replace(/_\d+x\d+Q\d+/, '_110x10000Q90');
}

function extractItem(raw) {
  const m = raw?.data?.item?.main || {};
  const args = m?.clickParam?.args || {};
  const ex = m?.exContent || {};
  const dp = ex?.detailParams || {};
  const picUrl = ex.picUrl || '';

  return {
    itemId: args.item_id || '',
    title: (dp.title || ex.title || '').replace(/[\n\r]+/g, ' ').trim(),
    price: parseFloat(args.price || args.displayPrice || 0),
    originalPrice: parseFloat(ex.oriPrice || 0) || parseFloat(dp.soldPrice || 0),
    condition: args.tagname || '',
    area: ex.area || '',
    sellerNick: ex.userNickName || dp.userNick || '',
    sellerAvatar: ex.userAvatarUrl || '',
    // Parse want count from fishTags r3 (inside exContent)
    wantCount: (() => {
      const r3Tags = ex?.fishTags?.r3?.tagList || [];
      for (const t of r3Tags) {
        const c = t?.data?.content || '';
        const mt = c.match(/(\d+)\s*人想要/);
        if (mt) return parseInt(mt[1]);
      }
      return parseInt(ex.want || args.wantNum || 0);
    })(),
    postTime: args.publishTime ? new Date(parseInt(args.publishTime)).toISOString() : '',
    tags: args.tagname || '',
    picUrl: picUrl,
    thumbUrl: makeThumbUrl(picUrl),
    allImages: picUrl,  // will be replaced if --full-images mode
    url: `https://www.goofish.com/item?id=${args.item_id}`,
  };
}

async function collectData(keyword, pages, cookieStr, token, fullImages = false) {
  const allItems = [];
  const seen = new Set();
  let totalPagesCollected = 0;

  for (let page = 1; page <= pages; page++) {
    process.stderr.write(`  Page ${page}/${pages}... `);
    try {
      const resp = await callApi(keyword, page, cookieStr, token);
      const items = resp?.data?.resultList || [];
      let newCount = 0;
      for (const raw of items) {
        const item = extractItem(raw);
        if (!seen.has(item.itemId)) {
          seen.add(item.itemId);
          allItems.push(item);
          newCount++;
        }
      }
      totalPagesCollected++;
      process.stderr.write(`${newCount} new items (total: ${allItems.length})\n`);
      if (items.length === 0) {
        process.stderr.write(`  No more results, stopping.\n`);
        break;
      }
    } catch (e) {
      process.stderr.write(`ERROR: ${e.message}\n`);
    }
    await sleep(600);
  }

  // Multi-image extraction via browser (optional)
  if (fullImages && allItems.length > 0) {
    process.stderr.write(`\nExtracting full image galleries for ${allItems.length} products...\n`);
    await extractGalleryImages(allItems, cookieStr);
  }

  return { items: allItems, pagesCollected: totalPagesCollected };
}

// Extract all gallery images from product detail pages using swiper selector
async function extractGalleryImages(items, cookieStr) {
  try {
    execSync('powershell -Command "Start-Process chrome -ArgumentList \'--remote-debugging-port=9222\',\'--user-data-dir=C:\\Temp\\chrome-xianyu\'" 2>/dev/null; true', { timeout: 10000, stdio: 'ignore' });
    await sleep(2000);
  } catch (e) { /* Chrome may already be running */ }

  const batchSize = 10;
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    process.stderr.write(`  Gallery ${Math.floor(i / batchSize) + 1}/${Math.ceil(items.length / batchSize)}... `);

    for (const item of batch) {
      try {
        execSync(`agent-browser --cdp http://localhost:9222 open "${item.url}" --headers '{"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36","Accept-Language":"zh-CN,zh;q=0.9"}'`, { timeout: 15000, stdio: 'ignore' });
        await sleep(1200);

        try {
          // Extract from swiper (gallery) only - these are the product's own images
          const script = `(()=>{const u=new Set();document.querySelectorAll('img[src*="alicdn.com/bao"]').forEach(i=>{const s=i.src||'';if(s&&s.includes('xy_item.heic'))u.add(s.replace(/_\d+x.*$/,''));});return JSON.stringify([...u]);})()`;
          const b64 = Buffer.from(script).toString('base64');
          const r = execSync(`agent-browser --cdp http://localhost:9222 eval -b ${b64}`, { encoding: 'utf8', timeout: 10000 });
          const images = JSON.parse(r.trim());
          if (Array.isArray(images) && images.length > 0) {
            item.allImages = images.map(u => u + '_790x10000Q90.jpg_.webp').join('|');
            if (images[0]) {
              item.picUrl = images[0] + '_790x10000Q90.jpg_.webp';
              item.thumbUrl = images[0] + '_110x10000Q90.jpg_.webp';
            }
          }
        } catch (e) { /* keep search API image */ }
      } catch (e) { /* skip */ }
      await sleep(150);
    }
    process.stderr.write(`OK\n`);
  }

  try {
    execSync('agent-browser --cdp http://localhost:9222 close 2>/dev/null; true', { timeout: 5000, stdio: 'ignore' });
  } catch (e) { /* ignore */ }
  process.stderr.write(`  Gallery done: ${items.filter(i=>i.allImages!==i.picUrl).length} products enriched\n`);
}

// ===== URL 解析 =====
function parseInput(input) {
  if (/^https?:\/\//i.test(input)) {
    const url = new URL(input);
    const q = url.searchParams.get('q') || '';
    if (!q) throw new Error('URL 缺少 ?q= 参数');
    return decodeURIComponent(q);
  }
  return input.trim();
}

// ===== 飞书导入 =====
const LARK_CLI = process.platform === 'win32'
  ? 'C:\\Users\\czc\\AppData\\Roaming\\npm\\lark-cli.cmd'
  : 'lark-cli';

function runLarkCmd(cmd) {
  const result = execSync(`"${LARK_CLI}" ${cmd}`, { encoding: 'utf8', timeout: 60000, maxBuffer: 10 * 1024 * 1024, shell: 'bash' });
  return JSON.parse(result);
}

async function importToFeishu(items, keyword) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);
  const safeKw = keyword.replace(/[/\\?%*:|"<>]/g, '_').substring(0, 30);
  const baseName = `${safeKw}_闲鱼采集_${ts}`;
  const tableName = '搜索结果';

  // Step 1: Create Base
  process.stderr.write(`Creating Base "${baseName}"... `);
  const createResult = runLarkCmd(`base +base-create --as user --name "${baseName}" --time-zone Asia/Shanghai`);
  if (!createResult.ok) throw new Error('Failed to create Base: ' + JSON.stringify(createResult));
  const baseToken = createResult.data.base.base_token;
  const baseUrl = createResult.data.base.url;
  process.stderr.write(`OK\n`);

  // Step 2: Create Table
  process.stderr.write(`Creating table... `);
  const tableResult = runLarkCmd(`base +table-create --as user --base-token ${baseToken} --name "${tableName}"`);
  if (!tableResult.ok) throw new Error('Failed to create table: ' + JSON.stringify(tableResult));
  const tableId = tableResult.data.table.id;
  process.stderr.write(`OK (${tableId})\n`);

  // Step 2b: Add fields
  const fieldDefs = [
    '{"type":"text","name":"商品标题"}',
    '{"type":"number","name":"价格"}',
    '{"type":"number","name":"原价"}',
    '{"type":"text","name":"成色"}',
    '{"type":"text","name":"所在地"}',
    '{"type":"text","name":"卖家昵称"}',
    '{"type":"text","name":"卖家头像","style":{"type":"url"}}',
    '{"type":"number","name":"想要数"}',
    '{"type":"text","name":"发布时间"}',
    '{"type":"text","name":"标签"}',
    '{"type":"text","name":"商品链接","style":{"type":"url"}}',
    '{"type":"text","name":"商品主图","style":{"type":"url"}}',
    '{"type":"text","name":"商品图片_全部"}',
    '{"type":"attachment","name":"商品主图附件"}',
    '{"type":"text","name":"商品ID"}',
  ];
  process.stderr.write(`Adding fields...\n`);
  for (const fd of fieldDefs) {
    const f = JSON.parse(fd);
    const tmpFdFile = '_fd_tmp.json';
    fs.writeFileSync(tmpFdFile, fd);
    const r = runLarkCmd(`base +field-create --as user --base-token ${baseToken} --table-id ${tableId} --json @${tmpFdFile}`);
    fs.unlinkSync(tmpFdFile);
    process.stderr.write(`  ${r.ok ? '+' : 'x'} ${f.name}\n`);
  }

  // Step 3: Batch Insert
  const fieldNames = ['商品标题','价格','原价','成色','所在地','卖家昵称','卖家头像','想要数','发布时间','标签','商品链接','商品主图','商品图片_全部','商品ID'];
  const rows = items.map(i => [
    i.title || '', i.price || 0, i.originalPrice || 0, i.condition || '',
    i.area || '', i.sellerNick || '', i.sellerAvatar || '',
    i.wantCount || 0, i.postTime || '', i.tags || '',
    i.url || '', i.thumbUrl || i.picUrl || '',
    i.allImages || i.picUrl || '',
    i.itemId || '',
  ]);

  const batchSize = 200;
  let recordIds = [];
  for (let b = 0; b < rows.length; b += batchSize) {
    const chunk = rows.slice(b, b + batchSize);
    const tmpFile = `_batch_${b}.json`;
    fs.writeFileSync(tmpFile, JSON.stringify({ fields: fieldNames, rows: chunk }));
    process.stderr.write(`  Importing ${b + 1}-${Math.min(b + batchSize, rows.length)}/${rows.length}... `);
    const r = runLarkCmd(`base +record-batch-create --as user --base-token ${baseToken} --table-id ${tableId} --json @${tmpFile}`);
    fs.unlinkSync(tmpFile);
    process.stderr.write(`${r.ok ? 'OK' : 'ERR'}\n`);
    if (r.ok && r.data?.record_id_list) {
      recordIds = recordIds.concat(r.data.record_id_list);
    }
    if (b + batchSize < rows.length) await sleep(800);
  }

  // Upload main image as attachment for inline preview (optional, first 20 items only for speed)
  if (items.length > 0 && recordIds.length > 0) {
    const maxAttachments = Math.min(items.length, 20);
    const attachFieldName = '商品主图附件';
    process.stderr.write(`  Uploading thumbnails (${maxAttachments})...\n`);
    let uploaded = 0;
    for (let i = 0; i < maxAttachments; i++) {
      const thumbUrl = items[i].thumbUrl || items[i].picUrl;
      if (!thumbUrl || !recordIds[i]) continue;
      try {
        const localFile = `_thumb_${i}.jpg`;
        execSync(`curl -sL -o "${localFile}" "${thumbUrl}" 2>/dev/null; true`, { timeout: 10000, stdio: 'ignore' });
        if (fs.existsSync(localFile) && fs.statSync(localFile).size > 100) {
          runLarkCmd(`base +record-upload-attachment --as user --base-token ${baseToken} --table-id ${tableId} --record-id ${recordIds[i]} --field-id "${attachFieldName}" --file "${localFile}" --name "thumb_${i}.jpg"`);
          uploaded++;
        }
        fs.unlinkSync(localFile);
      } catch (e) { /* skip */ }
      if (i % 5 === 0) await sleep(200);
    }
    process.stderr.write(`  Attachments: ${uploaded}/${maxAttachments} uploaded\n`);
  }

  return { baseToken, baseUrl, tableId, baseName };
}

// ===== 主流程 =====
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    console.log('闲鱼商品采集 → 飞书多维表格 一键工作流');
    console.log('');
    console.log('用法: node xianyu_to_feishu.js <搜索关键词或URL> [--pages N]');
    console.log('');
    console.log('示例:');
    console.log('  node xianyu_to_feishu.js "沉香手串"');
    console.log('  node xianyu_to_feishu.js "https://www.goofish.com/search?q=小叶紫檀手串"');
    console.log('  node xianyu_to_feishu.js "紫檀手串" --pages 3');
    process.exit(0);
  }

  const input = args[0];
  let pages = DEFAULT_PAGES;
  const pagesIdx = args.indexOf('--pages');
  if (pagesIdx >= 0 && args[pagesIdx + 1]) {
    pages = parseInt(args[pagesIdx + 1]) || DEFAULT_PAGES;
  }

  const fullImages = args.includes('--full-images');

  // Handle --refresh-cookies flag
  if (args.includes('--refresh-cookies')) {
    const newCookie = refreshCookiesFromChrome();
    if (newCookie) {
      fs.writeFileSync(COOKIE_FILE, JSON.stringify({ cookie: newCookie, updatedAt: new Date().toISOString() }));
    }
    process.exit(0);
  }

  const keyword = parseInput(input);
  const safeKw = keyword.replace(/[/\\?%*:|"<>]/g, '_').substring(0, 30);
  console.log(`\n=== 闲鱼采集: "${keyword}" (${pages} 页${fullImages ? ', 含多图' : ''}) ===\n`);

  // Get cookies
  const cookieStr = getCookies();
  const tokenMatch = cookieStr.match(/_m_h5_tk=([^_;]+)/);
  if (!tokenMatch) { console.error('ERROR: no token'); process.exit(1); }
  const token = tokenMatch[1].split('_')[0];

  // Step 1: Collect
  console.error(`Collecting...`);
  const { items, pagesCollected } = await collectData(keyword, pages, cookieStr, token, fullImages);
  console.log(`\nCollected ${items.length} items from ${pagesCollected} pages.\n`);

  // Save raw data
  const jsonFile = path.join(SCRIPT_DIR, `${safeKw}_data.json`);
  fs.writeFileSync(jsonFile, JSON.stringify({ keyword, total: items.length, pagesCollected, collectedAt: new Date().toISOString(), items }, null, 2));
  console.error(`Saved: ${jsonFile}`);
  console.error(`Saved: ${jsonFile}`);

  // Step 2: Import to Feishu
  console.error(`\nImporting to Feishu...`);
  const result = await importToFeishu(items, safeKw);

  // Done
  console.log(`\n=== 完成 ===`);
  console.log(`关键词: ${keyword}`);
  console.log(`商品数: ${items.length}`);
  console.log(`表格链接: ${result.baseUrl}`);
  console.log(`数据文件: ${jsonFile}`);
}

main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
