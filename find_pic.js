const crypto = require('crypto');
const https = require('https');

const APP_KEY = '34839810';
const TOKEN = '2a5a1f06fb1efa4101f7139851efb195';
const COOKIE = '_m_h5_tk=2a5a1f06fb1efa4101f7139851efb195_1779138038650; _m_h5_tk_enc=cc8656b436759db87eabf9e74a7fda00; cookie2=1446a998bee65fc52941e36b056afb53; sgcookie=E100NwMwwYuh%2BHDhnru1gn6kSbQQYRr5fak6%2BDneASI7EiNdWmG2cdJSEV8sCsFVZ7e3xsp%2B735HwEqDshxatn43JWqS5F7nu89tnrydm3aX8iE%3D; t=10afa560f6cdbf1565272622885b3b58; tracknick=sunsightt; unb=2577508788';

function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

const data = JSON.stringify({pageNumber:1,keyword:'沉香手串',fromFilter:false,rowsPerPage:30,sortValue:'',sortField:'',customDistance:'',gps:'',propValueStr:{},customGps:'',searchReqFromPage:'pcSearch',extraFilterValue:'{}',userPositionJson:'{}'});
const ts = String(Date.now());
const sign = md5(`${TOKEN}&${ts}&${APP_KEY}&${data}`);
const urlPath = `/h5/mtop.taobao.idlemtopsearch.pc.search/1.0/?jsv=2.7.2&appKey=${APP_KEY}&t=${ts}&sign=${sign}&v=1.0&type=originaljson&accountSite=xianyu&dataType=json&timeout=20000&api=mtop.taobao.idlemtopsearch.pc.search&sessionOption=AutoLoginOnly&spm_cnt=a21ybx.search.0.0&spm_pre=a21ybx.search.searchInput.0`;
const body = new URLSearchParams({ data }).toString();

const req = https.request({hostname:'h5api.m.goofish.com',path:urlPath,method:'POST',headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(body),'Origin':'https://www.goofish.com','Referer':'https://www.goofish.com/','User-Agent':'Mozilla/5.0','Cookie':COOKIE}},(res)=>{let b='';res.on('data',c=>b+=c);res.on('end',()=>{const j=JSON.parse(b);const item=j.data.resultList[0];const s=JSON.stringify(item);const matches=[...s.matchAll(/[Pp]ic[Uu]rl|[Ii]mage[Uu]rl|[Pp]icture|[Ii]mg[Uu]rl|pic_url|image_url/g)];console.log('Pic URL matches:', [...new Set(matches.map(m=>m[0]))]);const m=item?.data?.item?.main;console.log('\nmain keys:', Object.keys(m||{}));console.log('\nmain.picUrl:', JSON.stringify(m?.picUrl));console.log('\nmain.imageUrl:', JSON.stringify(m?.imageUrl));console.log('\nclickParam.args keys (first 50):', Object.keys(m?.clickParam?.args||{}).slice(0,50));const ex=m?.exContent||{};console.log('\nexContent keys:', Object.keys(ex));console.log('\nexContent.picUrl:', JSON.stringify(ex.picUrl));console.log('\nexContent.image:', JSON.stringify(ex.image));// Deep search for any URL with img or pic
function findUrls(obj,path=''){const results=[];if(!obj||typeof obj!=='object')return results;if(Array.isArray(obj)){obj.forEach((v,i)=>results.push(...findUrls(v,path+'['+i+']')));return results;}
for(const k of Object.keys(obj)){if(k.toLowerCase().includes('pic')||k.toLowerCase().includes('img')||k.toLowerCase().includes('image')||k.toLowerCase().includes('photo')){results.push({path:path+'.'+k,val:typeof obj[k]==='string'?obj[k].substring(0,200):JSON.stringify(obj[k]).substring(0,200)});}
results.push(...findUrls(obj[k],path+'.'+k));}
return results;}
const pics=findUrls(item);console.log('\nAll pic/image fields:',JSON.stringify(pics,null,2));});});
req.on('error',e=>console.error(e));
req.write(body);req.end();
