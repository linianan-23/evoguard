"""Evidence inputs and public scholarly discovery; no arbitrary URL fetching."""
import base64, json, re, subprocess, sys, urllib.request, urllib.parse
from pathlib import Path

def extract_pdf(value):
 if not isinstance(value,str) or not value.startswith('data:application/pdf;base64,') or len(value)>7_000_000: raise ValueError('PDF 必须小于 5 MB。')
 try: data=base64.b64decode(value.split(',',1)[1],validate=True)
 except ValueError: raise ValueError('PDF 编码错误。')
 if not data.startswith(b'%PDF-'): raise ValueError('文件不是有效 PDF。')
 runtime=Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3'
 script="""import sys,io,json
if sys.platform.startswith("linux"):
 import resource
 resource.setrlimit(resource.RLIMIT_AS,(128*1024*1024,128*1024*1024))
 resource.setrlimit(resource.RLIMIT_CPU,(10,10))
from pypdf import PdfReader
r=PdfReader(io.BytesIO(sys.stdin.buffer.read()))
if r.is_encrypted: raise ValueError('encrypted')
if len(r.pages)>30: raise ValueError('too many pages')
pages=[{'page':i+1,'text':(p.extract_text() or '')[:12000]} for i,p in enumerate(r.pages)]
print(json.dumps(pages,ensure_ascii=False))
"""
 try:
  r=subprocess.run([str(runtime) if runtime.exists() else sys.executable,'-c',script],input=data,capture_output=True,timeout=25)
  if r.returncode: raise ValueError('PDF 无法解析：请使用未加密、30 页以内的文字 PDF，或上传报告截图。')
  pages=json.loads(r.stdout)
 except subprocess.TimeoutExpired: raise ValueError('PDF 解析超时，请上传关键页截图。')
 text='\n'.join('第%d页：%s'%(p['page'],p['text']) for p in pages)[:18000]
 if len(text.strip())<50: raise ValueError('此 PDF 没有足够可读文字，请上传报告图片；不能据此核验报告。')
 return {'text':text,'pages':len(pages),'note':'只提取文字，最多保留18000字；不验证报告真伪，扫描图或表格布局请补截图。'}

def public_search(query):
 if not isinstance(query,str) or not 2<=len(query.strip())<=200: raise ValueError('请输入 2–200 字的研究题名、成分或 DOI。')
 url='https://api.crossref.org/works?'+urllib.parse.urlencode({'query.bibliographic':query,'rows':5,'select':'DOI,title,publisher,published,URL,type'})
 req=urllib.request.Request(url,headers={'User-Agent':'EvoGuardResearchDemo/1.0'})
 try:
  with urllib.request.urlopen(req,timeout=20) as r: data=json.loads(r.read(2_000_000))
 except Exception: raise ValueError('公开文献检索暂时不可用。请稍后重试或手动补充来源；未完成核验。') from None
 items=[]
 for x in data.get('message',{}).get('items',[]):
  doi=x.get('DOI','');items.append({'title':' '.join(x.get('title',[])),'doi':doi,'url':'https://doi.org/'+urllib.parse.quote(doi,safe='/'),'publisher':x.get('publisher',''),'type':x.get('type','未知'),'date':x.get('published',{}).get('date-parts',[])})
 return {'query':query,'provider':'Crossref','items':items,'notice':'仅查询公开文献元数据，不等于阅读全文、验证研究质量或证明商品有效。中文品牌可能查不到，建议用论文题名或英文成分。'}
