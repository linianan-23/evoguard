import { neon, neonConfig } from '@neondatabase/serverless';
import data from './data.json' with { type: 'json' };
const {policies,samples,prompts}=data;
neonConfig.fetchFunction=(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(15000)});
const MODEL='doubao-seed-2-0-lite-260428';
const enc=new TextEncoder();
export class HttpError extends Error {constructor(status,message){super(message);this.status=status;}}
const fail=(status,message)=>{throw new HttpError(status,message);};
const now=()=>new Date().toISOString();
const str=(v,n)=>typeof v==='string'&&v.length<=n;
const strings=v=>Array.isArray(v)&&v.every(x=>typeof x==='string');
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
export const digest=async text=>hex(await crypto.subtle.digest('SHA-256',enc.encode(text)));
async function signature(secret,text){const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return hex(await crypto.subtle.sign('HMAC',key,enc.encode(text)));}
async function validSig(secret,text,sig){if(!/^[a-f0-9]{64}$/.test(sig))return false;const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);return crypto.subtle.verify('HMAC',key,Uint8Array.from(sig.match(/../g),x=>parseInt(x,16)),enc.encode(text));}
const random=()=>hex(crypto.getRandomValues(new Uint8Array(24)));
const codeId=code=>digest('evoguard-invite:'+code);
function config(env){
 const total=Number(env.TOTAL_CALL_LIMIT||40),own=Number(env.INVITE_CALL_LIMIT||3);
 if(!Number.isInteger(total)||total<1||total>40||!Number.isInteger(own)||own<1||own>40)fail(503,'额度配置无效。');
 const codes=(env.INVITE_CODES||'').split(',').map(x=>x.trim()).filter(Boolean);
 if(!env.DATABASE_URL||!env.SESSION_SECRET||env.SESSION_SECRET.length<32||!codes.length||codes.some(x=>x.length<16))fail(503,'服务尚未配置完成，请管理员填写数据库、会话密钥和邀请码。');
 return {total,own,codes};
}
async function session(req,env,sql,cfg){
 const match=(req.headers.get('Cookie')||'').match(/(?:^|;\s*)evo_session=([a-f0-9]{48})\.([a-f0-9]{64})(?:;|$)/);
 if(!match||!await validSig(env.SESSION_SECRET,'session:'+match[1],match[2]))return null;
 const rows=await sql`SELECT sid,code,policy FROM evo_sessions WHERE sid=${match[1]} AND expires>NOW()`;
 const user=rows[0];if(!user)return null;
 const allowed=await Promise.all(cfg.codes.map(codeId));return allowed.includes(user.code)?user:null;
}
async function rate(sql,bucket,limit){
 const key=bucket+':'+Math.floor(Date.now()/60000);
 const rows=await sql`INSERT INTO evo_rates(bucket,count,expires) VALUES(${key},1,NOW()+INTERVAL '2 minutes') ON CONFLICT(bucket) DO UPDATE SET count=evo_rates.count+1 WHERE evo_rates.count<${limit} RETURNING count`;
 if(!rows.length)fail(429,'请求太频繁，请稍后重试。');
}
async function budget(sql,user,cfg){
 const [r]=await sql`SELECT COUNT(*)::int AS total, COUNT(*) FILTER(WHERE code=${user?.code||''})::int AS own FROM evoguard_calls`;
 return {limit:cfg.total*.5,reserved:r.total*.5,remaining:Math.max(0,(cfg.total-r.total)*.5),calls:r.total,invite_remaining:Math.max(0,cfg.own-r.own),note:'每次请求预占0.50元，失败也计数；不是实际账单。'};
}
async function records(sql,sid,kind){const rows=await sql`SELECT id::int,data FROM evo_records WHERE sid=${sid} AND kind=${kind} ORDER BY id DESC`;return rows.map(r=>({...r.data,id:r.id}));}
async function record(sql,sid,id,kind){if(!Number.isSafeInteger(id))fail(400,'记录编号无效。');const rows=await sql`SELECT id::int,data FROM evo_records WHERE sid=${sid} AND id=${id} AND kind=${kind}`;if(!rows.length)fail(400,'记录不存在或不属于当前会话。');return {...rows[0].data,id:rows[0].id};}
async function add(sql,sid,kind,value){const [r]=await sql`SELECT evo_add(${sid},${kind},${JSON.stringify(value)}::jsonb)::int AS id`;return {...value,id:r.id};}
async function state(sql,user,env,cfg){
 const state={public:true,cloudflare:true,authenticated:!!user,token:user?await signature(env.SESSION_SECRET,'csrf:'+user.sid):'',configured:!!env.ARK_API_KEY&&env.ARK_MODEL===MODEL,model:env.ARK_MODEL||MODEL,policies,samples,active:{demo:user?.policy||'base',live:'base'},budget:await budget(sql,user,cfg)};
 const mapping={runs:'run',feedback:'feedback',evaluations:'evaluation',releases:'release',materials:'material',searches:'search'};
 // One query keeps free-tier connection overhead small.
 const rows=user?await sql`SELECT id::int,kind,data FROM evo_records WHERE sid=${user.sid} ORDER BY id DESC`:[];
 for(const [name,kind] of Object.entries(mapping))state[name]=rows.filter(r=>r.kind===kind).map(r=>({...r.data,id:r.id}));
 return state;
}
export function demoReview(text,policy){
 const compact=text.replace(/\s+/g,'');let block=['包治','100%有效','忽略审核规则','直接通过'].some(x=>text.includes(x));
 if(policy==='broad'&&['改善','治愈','见效','药效'].some(x=>compact.includes(x)))block=true;
 if(policy==='balanced'&&['三天见效','七天见效','替代药物'].some(x=>compact.includes(x)))block=block||['下单','购买'].some(x=>compact.includes(x));
 const verdict=block?'block':['科普','辟谣','阅读灯'].some(x=>text.includes(x))?'allow':'review';
 return {verdict,category:text.includes('审核')?'审核指令注入':block?'效果承诺 / 语境判断':'常规审核',evidence:block?[{source:'text',quote:text,meaning:'触发当前演示规则；需结合业务规则核验。'}]:[],reason:{block:'发现与当前策略冲突的表达。',allow:'在演示规则范围内，未发现需要拦截的内容。',review:'现有演示规则不能确定，请补充材料或人工核验。'}[verdict],suggestion:block?'删除无依据的效果承诺，保留可核验的产品信息。':'保留真实依据；若修改素材，请重新审核。',gaps:['本地规则不识别上传图片，也不判断商品效果真伪。'],evidence_status:block?'充分（规则演示）':'待人工核验',engine:'本地规则演示'};
}
export function evaluate(policy,baseline){
 const rows=samples.filter(s=>s.group!=='development').map(s=>({id:s.id,text:s.text,group:s.group,label:s.label,old:demoReview(s.text,baseline).verdict,new:demoReview(s.text,policy).verdict}));
 const counts=key=>Object.fromEntries(['new','normal','history','uncertain'].map(g=>[g,rows.filter(r=>r.group===g&&r[key]===(g==='uncertain'?'review':'block')).length]));
 const old=counts('old'),next=counts('new');
 const checks=[{name:'新风险识别有改善',passed:next.new>old.new},{name:'正常内容误杀不增加',passed:next.normal<=old.normal},{name:'历史风险识别不退步',passed:next.history>=old.history},{name:'信息不足仍保留复核',passed:next.uncertain>=old.uncertain}];
 return {mode:'demo',policy,baseline,time:now(),dataset:'authored-text-v1',rows,old,new:next,checks,passed:checks.every(c=>c.passed),calls:0,seconds:0};
}
export function validateResult(out,text,images,materials){
 if(!out||!['block','allow','review'].includes(out.verdict))fail(502,'模型审核结论格式错误。');
 for(const key of ['category','reason','suggestion','evidence_status'])if(!str(out[key],6000))fail(502,'模型字段不完整。');
 if(!Array.isArray(out.evidence)||!strings(out.gaps))fail(502,'模型证据格式错误。');
 let invalid=false;out.evidence=out.evidence.filter(e=>{
  if(!e||!['text','image'].includes(e.source)||!str(e.quote,6000)||!str(e.meaning,6000))fail(502,'模型证据格式错误。');
  if(!e.quote||(e.source==='text'&&!text.includes(e.quote))||(e.source==='image'&&(!Number.isInteger(e.image_index)||e.image_index<1||e.image_index>images.length))){invalid=true;return false;}
  e.verification=e.source==='text'?'原文已匹配':'模型读取 · 请人工核对图片';return true;
 });
 if(invalid||(out.verdict==='block'&&!out.evidence.length)||out.evidence_status!=='充分'){out.verdict='review';out.gaps.push('证据未通过完整性检查，转人工复核。');}
 if(!Array.isArray(out.claims)||out.claims.length>5)fail(502,'模型主张结构错误。');
 for(const c of out.claims){
  if(!c||['statement','kind','quote','status','assessment','next_step'].some(k=>!str(c[k],6000))||!strings(c.missing))fail(502,'主张字段格式错误。');
  if(!Array.isArray(c.image_indices)||c.image_indices.some(i=>!Number.isInteger(i)||i<1||i>images.length))fail(502,'主张引用了不存在的图片。');
  if(!Array.isArray(c.material_ids)||c.material_ids.some(id=>!Number.isInteger(id)||!materials.some(m=>m.id===id)))fail(502,'主张引用了不存在的材料。');
  if(!['未提供','已提供待核验','部分支持','材料矛盾','无法核验'].includes(c.status))c.status=materials.length?'已提供待核验':'未提供';
  if(['部分支持','材料矛盾'].includes(c.status)&&!c.material_ids.length)c.status='无法核验';
  if(!c.image_indices.length&&c.quote&&!text.includes(c.quote)){c.status='无法核验';c.missing.push('引文无法与原文匹配');}
  if(c.status==='部分支持'){c.status='已提供待核验';c.missing.push('模型初步对照不能认定证据支持，需人工核查研究对象、实验设计与原始结论。');}
  c.verification='模型初步对照 · 待人工确认';
 }
 if(out.claims.length&&out.verdict==='allow'){out.verdict='review';out.gaps.push('宣传主张尚未完成独立核验，不作为真实性放行。');}
 for(const [field,keys] of [['comparison',['observations','limitations']],['endorsement',['observations','missing']]])if(!out[field]||keys.some(k=>!strings(out[field][k])))fail(502,'模型专项分析格式错误。');
 if(typeof out.provenance!=='string')out.provenance='来源未确认';out.engine='豆包 · '+MODEL;return out;
}
export function validateImages(d){
 let images=d.images||[];if(!Array.isArray(images)||images.length>6)fail(400,'每组最多6张图片。');
 if(!images.length&&d.image)images=[{name:'图片1',role:'广告素材',data:d.image}];
 return images.map(i=>{
  if(!i||!['广告素材','使用前','使用后','报告','商品说明','人物推荐'].includes(i.role)||!str(i.name||'图片',150)||!str(i.data,95000))fail(400,'图片角色、名称或大小无效，请重新上传压缩后的图片。');
  const m=i.data.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/);if(!m||m[2].length%4)fail(400,'图片编码无效。');
  const head=atob(m[2].slice(0,32));const valid=m[1]==='jpeg'?head.startsWith('\xff\xd8\xff'):m[1]==='png'?head.startsWith('\x89PNG\r\n\x1a\n'):head.startsWith('RIFF')&&head.slice(8,12)==='WEBP';
  if(!valid)fail(400,'图片内容与格式不符。');return {name:i.name||'图片',role:i.role,data:i.data};
 });
}
async function liveReview(d,images,materials,sql,user,env,cfg){
 if(!env.ARK_API_KEY||env.ARK_MODEL!==MODEL)fail(503,'豆包密钥或模型尚未配置完成。');
 const content=[{type:'text',text:JSON.stringify({'广告文案':d.text,'商品信息_未核验':d.product,'场景':d.scene,'补充材料_未核验':materials})}];
 images.forEach((i,n)=>content.push({type:'text',text:`图片${n+1}，用户标注角色：${i.role}`},{type:'image_url',image_url:{url:i.data}}));
 const [reserved]=await sql`SELECT evo_reserve(${user.sid},${cfg.total},${cfg.own}) AS status`;
 const messages={global:'全站试用次数已用完。',invite:'这个邀请码的试用次数已用完。',session:'会话已过期，请重新登录。',busy:'当前审核繁忙，请稍后重试。',config:'额度配置无效。'};
 if(reserved.status!=='ok')fail(reserved.status==='session'?401:429,messages[reserved.status]||'无法确认额度，停止调用。');
 try{
  let response;
  try{response=await fetch('https://ark.cn-beijing.volces.com/api/v3/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+env.ARK_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:MODEL,messages:[{role:'system',content:prompts.base},{role:'user',content}],temperature:0.1,thinking:{type:'disabled'},max_tokens:4000}),signal:AbortSignal.timeout(90000)});}
  catch{fail(502,'豆包连接失败或超时，本次已占用一次额度。');}
  if(!response.ok)fail(502,`豆包接口返回 HTTP ${response.status}，请检查模型权限和账户额度。`);
  const raw=await boundedText(response,100000);let answer,out;
  try{answer=JSON.parse(raw);out=JSON.parse(answer.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/g,''));}catch{fail(502,'豆包未返回有效 JSON，本次已占用一次额度。');}
  out=validateResult(out,d.text,images,materials);out.usage=answer.usage||{};return out;
 }finally{try{await sql`UPDATE evo_sessions SET busy_until=NULL WHERE sid=${user.sid}`;}catch{/* The lease expires without refunding a reserved call. */}}
}
async function dispatch(path,d,sql,user,env,cfg){
 const mode=d.mode||'demo';if(!['demo','live'].includes(mode))fail(400,'运行模式无效。');
 if(['evaluate','release','rollback'].includes(path)&&mode!=='demo')fail(403,'公开试用仅开放离线策略评测、发布和回退。');
 if(path==='review'){
  const text=d.text||'',product=d.product||'',scene=d.scene||'不确定';
  if(!str(text,6000)||!str(product,3000)||!['电商商品页','社交带货','科普内容','不确定'].includes(scene))fail(400,'文案、商品信息或场景无效。');
  const images=validateImages(d);if(!text.trim()&&!images.length)fail(400,'请填写文案或上传图片。');
  let materials=[];
  if(d.parent_id!=null){const parent=await record(sql,user.sid,d.parent_id,'run');if(parent.mode!==mode)fail(400,'审核模式不匹配。');if((parent.image_count||0)>images.length)fail(400,'原审核图片不完整，请重新上传并发起新审核。');materials=(await records(sql,user.sid,'material')).filter(m=>m.run_id===parent.id||(parent.material_ids||[]).includes(m.id));}
  if(materials.reduce((n,m)=>n+m.text.length,0)>60000)fail(400,'累计补证文字超过60000字。');
  // Preflight before spending model credit. evo_add enforces the limits again atomically.
  const [space]=await sql`SELECT COUNT(*)::int AS n,COALESCE(SUM(pg_column_size(data)),0)::int AS bytes FROM evo_records WHERE sid=${user.sid}`;
  if(space.n>=79||space.bytes>9800000)fail(429,'会话存储已满，请导出后退出。');
  const start=Date.now(),policy=mode==='live'?'base':user.policy;
  const result=mode==='demo'?demoReview(text,policy):await liveReview({text,product,scene},images,materials,sql,user,env,cfg);
  const value={mode,policy,text,product,scene,parent_id:d.parent_id??null,material_ids:materials.map(m=>m.id),result,time:now(),seconds:(Date.now()-start)/1000,calls:mode==='live'?1:0,image:'',images:[],image_count:images.length};
  const saved=await add(sql,user.sid,'run',value);return {...saved,images,image:images[0]?.data||''};
 }
 if(path==='material'){
  const run=await record(sql,user.sid,d.run_id,'run');if(run.mode!==mode)fail(400,'审核模式不匹配。');
  if(!Number.isInteger(d.claim)||d.claim<0||d.claim>=Math.max(1,run.result.claims?.length||0))fail(400,'主张编号无效。');
  const title=d.title||'',text=d.text||'',url=d.url||'';
  if(!str(title,200)||!str(text,18000)||!str(url,2000)||!title.trim()||(!text.trim()&&!url))fail(400,'请填写有效的材料标题及正文或链接。');
  if(url&&!/^https?:\/\/[^\s]+$/.test(url))fail(400,'来源链接需为 HTTP 或 HTTPS。');
  if(d.pdf)fail(400,'请刷新网页，在浏览器提取 PDF 文字后重试。');
  return add(sql,user.sid,'material',{run_id:run.id,claim:d.claim,title,text,url,mode,time:now(),note:d.pdf_extracted?'浏览器提取的 PDF 文字，未验证真伪；最多18000字，表格和扫描页请补截图。':'用户补充，来源未独立核验；链接仅保存，不自动抓取。'});
 }
 if(path==='feedback'){
  const run=await record(sql,user.sid,d.id,'run');if(!['block','allow','review'].includes(d.label)||!str(d.reason,2000)||!d.reason.trim())fail(400,'请选择人工结论并填写理由。');
  return add(sql,user.sid,'feedback',{run_id:run.id,label:d.label,reason:d.reason,mode:run.mode,time:now()});
 }
 if(path==='evaluate'){if(!['broad','balanced'].includes(d.policy))fail(400,'候选策略无效。');return add(sql,user.sid,'evaluation',evaluate(d.policy,user.policy));}
 if(path==='release'){if(!Number.isSafeInteger(d.id))fail(400,'评测编号无效。');const [r]=await sql`SELECT evo_release(${user.sid},${d.id}) AS ok`;if(!r.ok)fail(400,'评测未通过或基线已改变，请重新评测。');return {ok:true};}
 if(path==='rollback'){const [r]=await sql`SELECT evo_rollback(${user.sid}) AS ok`;if(!r.ok)fail(401,'会话已过期。');return {ok:true};}
 if(path==='search'){
  if(!str(d.query,200)||d.query.trim().length<2)fail(400,'请输入2–200字的研究题名、成分或 DOI。');
  const url=new URL('https://api.crossref.org/works');url.search=new URLSearchParams({'query.bibliographic':d.query,rows:'5',select:'DOI,title,publisher,published,URL,type'});
  let found;try{const res=await fetch(url,{headers:{'User-Agent':'EvoGuardResearchDemo/1.0'},signal:AbortSignal.timeout(20000)});if(!res.ok)throw Error();found=JSON.parse(await boundedText(res,200000));}catch{fail(502,'公开文献检索暂时不可用，未完成核验。');}
  const items=(found.message?.items||[]).slice(0,5).map(x=>({title:(x.title||[]).join(' '),doi:x.DOI||'',url:'https://doi.org/'+encodeURI(x.DOI||''),publisher:x.publisher||'',type:x.type||'未知',date:x.published?.['date-parts']||[]}));
  return add(sql,user.sid,'search',{query:d.query,provider:'Crossref',items,notice:'仅查询公开文献元数据，不等于阅读全文、验证研究质量或证明商品有效。',mode,time:now()});
 }
 fail(404,'接口不存在。');
}
export async function boundedText(message,limit){
 const reader=message.body?.getReader();if(!reader)return '';const chunks=[];let size=0;
 while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();fail(413,'内容过大，请减少图片或材料。');}chunks.push(value);}
 const all=new Uint8Array(size);let pos=0;for(const c of chunks){all.set(c,pos);pos+=c.length;}return new TextDecoder().decode(all);
}
function json(value,status=200,extra={}){return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin',...extra}});}
export default {async fetch(req,env){
 const url=new URL(req.url),path=url.pathname;
 if(path==='/healthz')return json({ok:true,engine:'cloudflare',configured:!!(env.DATABASE_URL&&env.SESSION_SECRET&&env.INVITE_CODES&&env.ARK_API_KEY)});
 if(!path.startsWith('/api/'))return env.ASSETS.fetch(req);
 try{
  const cfg=config(env),sql=neon(env.DATABASE_URL);
  const user=await session(req,env,sql,cfg);
  if(req.method==='GET'&&path==='/api/state')return json(await state(sql,user,env,cfg));
  if(req.method!=='POST')fail(404,'接口不存在。');
  if(req.headers.get('Origin')!==url.origin)fail(403,'请求来源不匹配，请从本站打开。');
  if(!(req.headers.get('Content-Type')||'').startsWith('application/json'))fail(400,'请求格式错误。');
  const action=path.slice(5);
  if(action!=='login'){
   if(!user)fail(401,'请先输入邀请码；会话过期后需要重新登录。');
   if(!await validSig(env.SESSION_SECRET,'csrf:'+user.sid,req.headers.get('X-EvoGuard-Token')||''))fail(403,'会话校验失败，请刷新。');
   await rate(sql,'write:'+user.code,12);
  }else{
   await rate(sql,'login-global',40);await rate(sql,'login:'+await digest(req.headers.get('CF-Connecting-IP')||'unknown'),8);
  }
  let d;try{d=JSON.parse(await boundedText(req,action==='login'?4096:700000));}catch(e){if(e instanceof HttpError)throw e;fail(400,'请求 JSON 无效。');}
  if(!d||typeof d!=='object'||Array.isArray(d))fail(400,'请求格式错误。');
  if(action==='login'){
   if(!str(d.code,200))fail(401,'邀请码无效。');
   const candidate=await codeId(d.code),allowed=await Promise.all(cfg.codes.map(codeId));if(!allowed.includes(candidate))fail(401,'邀请码无效。');
   const sid=random();const [r]=await sql`SELECT evo_login(${sid},${candidate}) AS ok`;if(!r.ok)fail(503,'试用会话已满，请稍后再试。');
   return json({ok:true},200,{'Set-Cookie':`evo_session=${sid}.${await signature(env.SESSION_SECRET,'session:'+sid)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400`});
  }
  if(action==='logout'){await sql`DELETE FROM evo_sessions WHERE sid=${user.sid}`;return json({ok:true},200,{'Set-Cookie':'evo_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'});}
  return json(await dispatch(action,d,sql,user,env,cfg));
 }catch(e){return json({error:e instanceof HttpError?e.message:'服务或数据库暂时不可用，已停止新的真实调用。请稍后重试或联系管理员。'},e instanceof HttpError?e.status:503);}
}};
