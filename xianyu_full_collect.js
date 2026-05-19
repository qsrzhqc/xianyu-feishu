const crypto = require('crypto');
const https = require('https');
const fs = require('fs');

const APP_KEY = '34839810';
const TOKEN = '2a5a1f06fb1efa4101f7139851efb195';
const COOKIE = '_m_h5_tk=2a5a1f06fb1efa4101f7139851efb195_1779138038650; _m_h5_tk_enc=cc8656b436759db87eabf9e74a7fda00; cookie2=1446a998bee65fc52941e36b056afb53; sgcookie=E100NwMwwYuh%2BHDhnru1gn6kSbQQYRr5fak6%2BDneASI7EiNdWmG2cdJSEV8sCsFVZ7e3xsp%2B735HwEqDshxatn43JWqS5F7nu89tnrydm3aX8iE%3D; t=10afa560f6cdbf1565272622885b3b58; tracknick=sunsightt; unb=2577508788';
const KEYWORD = process.argv[2] || '沉香手串';
const OUTPUT = process.argv[3] || 'chenxiang_data.json';

function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

function callApi(keyword, page) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({pageNumber:page,keyword,fromFilter:false,rowsPerPage:30,sortValue:'',sortField:'',customDistance:'',gps:'',propValueStr:{},customGps:'',searchReqFromPage:'pcSearch',extraFilterValue:'{}',userPositionJson:'{}'});
    const ts = String(Date.now());
    const sign = md5(`${TOKEN}&${ts}&${APP_KEY}&${data}`);
    const urlPath = `/h5/mtop.taobao.idlemtopsearch.pc.search/1.0/?jsv=2.7.2&appKey=${APP_KEY}&t=${ts}&sign=${sign}&v=1.0&type=originaljson&accountSite=xianyu&dataType=json&timeout=20000&api=mtop.taobao.idlemtopsearch.pc.search&sessionOption=AutoLoginOnly&spm_cnt=a21ybx.search.0.0&spm_pre=a21ybx.search.searchInput.0`;
    const body = new URLSearchParams({ data }).toString();
    const req = https.request({hostname:'h5api.m.goofish.com',path:urlPath,method:'POST',headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(body),'Origin':'https://www.goofish.com','Referer':'https://www.goofish.com/','User-Agent':'Mozilla/5.0','Cookie':COOKIE}},(res)=>{let b='';res.on('data',c=>b+=c);res.on('end',()=>{try{resolve(JSON.parse(b));}catch(e){reject(e);}});});
    req.on('error', reject);
    req.write(body); req.end();
  });
}

function extractItem(raw) {
  const m = raw?.data?.item?.main || {};
  const args = m?.clickParam?.args || {};
  const ex = m?.exContent || {};
  const dp = ex?.detailParams || {};
  
  return {
    itemId: args.item_id || '',
    title: (dp.title || ex.title || '').replace(/[\n\r]+/g, ' ').trim(),
    price: parseFloat(args.price || args.displayPrice || 0),
    originalPrice: parseFloat(ex.oriPrice || 0) || parseFloat(dp.soldPrice || 0),
    condition: args.tagname || '',
    area: ex.area || '',
    sellerNick: ex.userNickName || dp.userNick || '',
    sellerAvatar: ex.userAvatarUrl || '',
    wantCount: parseInt(ex.want || args.wantNum || 0),
    postTime: args.publishTime ? new Date(parseInt(args.publishTime)).toISOString() : '',
    tags: args.tagname || '',
    picUrl: ex.picUrl || '',
    url: `https://www.goofish.com/item?id=${args.item_id}`,
  };
}

async function collect(keyword, maxPages = 5) {
  const allItems = [];
  for (let page = 1; page <= maxPages; page++) {
    console.error(`Fetching page ${page} for "${keyword}"...`);
    const resp = await callApi(keyword, page);
    const resultList = resp?.data?.resultList || [];
    console.error(`  Items: ${resultList.length}`);
    for (const raw of resultList) {
      allItems.push(extractItem(raw));
    }
    await new Promise(r => setTimeout(r, 600));
  }
  return allItems;
}

async function main() {
  const items = await collect(KEYWORD);
  const result = { keyword: KEYWORD, total: items.length, collectedAt: new Date().toISOString(), items };
  fs.writeFileSync(OUTPUT, JSON.stringify(result, null, 2));
  console.error(`\nSaved ${items.length} items to ${OUTPUT}`);
  console.log(JSON.stringify({ ok: true, keyword: KEYWORD, total: items.length, output: OUTPUT }));
}

main().catch(e => { console.error(e); process.exit(1); });
