/* Cloudflare transport: prepare large files locally, keep image bytes out of Neon. */
const originalReadFile=readFile;
readFile=async function(file){
 if(!file.type.startsWith('image/'))return originalReadFile(file);
 const bitmap=await createImageBitmap(file);const canvas=document.createElement('canvas');
 const ratio=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
 canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
 const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 let encoded=canvas.toDataURL('image/jpeg',.88);
 for(let attempt=0;encoded.length>90000&&attempt<8;attempt++){
  const w=Math.round(canvas.width*.85),h=Math.round(canvas.height*.85),copy=document.createElement('canvas');copy.width=w;copy.height=h;copy.getContext('2d').drawImage(canvas,0,0,w,h);canvas.width=w;canvas.height=h;ctx.drawImage(copy,0,0);encoded=canvas.toDataURL('image/jpeg',.8);
 }
 if(encoded.length>90000)throw Error('图片压缩后仍过大，请裁剪关键区域。');return encoded;
};
const imageCache=new Map();
function imageDB(){return new Promise((resolve,reject)=>{const r=indexedDB.open('evoguard-private-images',1);r.onupgradeneeded=()=>r.result.createObjectStore('images',{keyPath:'key'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function cachedImages(token,id,images){
 const key=token+':'+id;
 if(images!==undefined)imageCache.set(key,images);
 if(images===undefined&&imageCache.has(key))return imageCache.get(key);
 let db;
 try{db=await imageDB();return await new Promise((resolve,reject)=>{
  const tx=db.transaction('images',images===undefined?'readonly':'readwrite'),store=tx.objectStore('images');
  const r=images===undefined?store.get(key):store.put({key,token,images,expires:Date.now()+86400000});
  let value; r.onsuccess=()=>{value=images===undefined?(r.result?.expires>Date.now()?r.result.images:[]):images;};
  tx.oncomplete=()=>resolve(value||[]);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });}catch{return images||[];}finally{db?.close();}
}
async function clearImages(token){
 for(const key of imageCache.keys())if(key.startsWith(token+':'))imageCache.delete(key);
 let db;try{db=await imageDB();await new Promise((resolve,reject)=>{const tx=db.transaction('images','readwrite'),store=tx.objectStore('images'),r=store.openCursor();r.onsuccess=()=>{const c=r.result;if(c){if(c.value.token===token||c.value.expires<=Date.now())c.delete();c.continue();}};tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}catch{}finally{db?.close();}
}
async function pdfText(value){
 const pdfjs=await import('/vendor/pdf.min.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdf.worker.min.mjs';
 const bytes=Uint8Array.from(atob(value.split(',')[1]),c=>c.charCodeAt(0));
 const task=pdfjs.getDocument({data:bytes,isEvalSupported:false,cMapUrl:'/vendor/cmaps/',cMapPacked:true,standardFontDataUrl:'/vendor/standard_fonts/'});
 let timer;try{
  return await Promise.race([(async()=>{const pdf=await task.promise;if(pdf.numPages>30)throw Error('PDF最多30页，请上传关键页。');let text='';for(let i=1;i<=pdf.numPages&&text.length<18000;i++){const page=await pdf.getPage(i),content=await page.getTextContent();text+=`第${i}页：`+content.items.map(x=>x.str||'').join(' ')+'\n';}if(text.trim().length<50)throw Error('PDF没有足够文字，请将扫描页作为报告图片上传。');return text.slice(0,18000);})(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('PDF提取超时，请上传关键页截图。')),20000);})]);
 }finally{clearTimeout(timer);await task.destroy();}
}
const beforeCloudApi=api;
api=async function(path,payload){
 if(path==='material'&&payload?.pdf)payload={...payload,text:await pdfText(payload.pdf),pdf:'',pdf_extracted:true};
 const previousToken=state.token;
 if(path==='review'&&payload?.parent_id&&(state.runs.find(r=>r.id===payload.parent_id)?.image_count||0)>(payload.images?.length||0))throw Error('原审核图片缓存不完整，请重新上传图片发起新审核。');
 const response=await beforeCloudApi(path,payload);
 if(path==='state'&&!response.authenticated&&previousToken)await clearImages(previousToken);
 if(path==='review')await cachedImages(state.token,response.id,response.images||[]);
 if(path==='state'&&response.authenticated){
  await clearImages('expired-only');
  for(const r of response.runs){r.images=await cachedImages(response.token,r.id);r.image=r.images[0]?.data||'';}
 }
 return response;
};
const beforeCloudReviewView=reviewView;
reviewView=function(){return '<p class="cloud-note">免费云端版：上传图片会在浏览器压缩，请检查预览文字是否清晰，必要时裁剪关键区域。图片仅保存在本浏览器，并在真实审核时发送至豆包；文字审核记录暂存 Neon，24小时会话到期后不可访问，后续登录时清理。</p>'+beforeCloudReviewView();};
const beforeCloudResultView=resultView;
resultView=function(r){const missing=r.image_count&&!r.images?.length;return (missing?'<p class="cloud-note">本浏览器的原图缓存已丢失。请重新上传图片审核，勿将缺图重审视为完整图文核验。</p>':'')+beforeCloudResultView(r);};
