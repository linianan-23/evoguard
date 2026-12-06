'use strict';
let authPending=null;
function requestInvite(){
 if(state.authenticated)return Promise.resolve();if(authPending)return authPending;
 authPending=new Promise((resolve,reject)=>{
  const dialog=document.createElement('dialog');dialog.className='invite-dialog';dialog.innerHTML='<form id="invite-form"><h2>输入邀请码开始试用</h2><p>真实审核将把图片、文案和补证材料发送至火山方舟。图片与审核记录临时保存在本服务，仅当前会话可查看；免费服务休眠或重启会清空，重要结果请及时导出。会话最长24小时，退出可清空记录。邀请码累计调用次数另存数据库，不因重启或退出恢复。</p><label class="field">邀请码<input name="code" type="password" required minlength="16" maxlength="200" autocomplete="off"></label><label class="invite-consent"><input name="consent" type="checkbox" required>我了解上述处理方式，不上传敏感或未获授权的资料。</label><p class="hint">每个邀请码默认3次模型调用，失败也计数；检测结果不等于真实性认证。</p><p class="invite-error" role="alert"></p><div class="inline"><button type="submit" class="primary">验证并继续</button><button type="button" class="invite-cancel">取消</button></div></form>';
  document.body.append(dialog);dialog.showModal();
  const cancel=()=>{dialog.close();dialog.remove();reject(Error('已取消，图片未发送至模型。'));};dialog.querySelector('.invite-cancel').onclick=cancel;dialog.addEventListener('cancel',e=>{e.preventDefault();cancel();});
  dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();const button=dialog.querySelector('[type=submit]');button.disabled=true;try{const response=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:new FormData(e.target).get('code')})});const data=await response.json();if(!response.ok)throw Error(data.error);await refresh();dialog.close();dialog.remove();resolve();}catch(err){dialog.querySelector('.invite-error').textContent=err.message;}finally{button.disabled=false;}};
 }).finally(()=>{authPending=null;});return authPending;
}
const localApi=api;
api=async function(path,data){if(data&&state?.public&&path!=='login')await requestInvite();return localApi(path,data);};
const localRender=render;
render=function(){localRender();if(!state.public)return;let dock=document.querySelector('.visitor-dock');if(!dock){dock=document.createElement('div');dock.className='visitor-dock';document.body.append(dock);}dock.innerHTML=state.authenticated?`<span>邀请码剩余 ${state.budget.invite_remaining} 次</span><button id="visitor-exit">退出并清空</button>`:'<span>真实审核需邀请码</span><button id="visitor-enter">输入邀请码</button>';const enter=document.querySelector('#visitor-enter');if(enter)enter.onclick=()=>requestInvite().then(()=>render()).catch(e=>notice(e.message));const exit=document.querySelector('#visitor-exit');if(exit)exit.onclick=async()=>{if(busy)return notice('请等待当前审核完成。');if(!confirm('退出并删除当前会话的全部审核记录？'))return;try{await localApi('logout',{});result=null;evaluation=null;uploads=[];image='';parentRun=null;await refresh();render();}catch(e){notice(e.message,'error');}};};

const publicRefresh=refresh;
refresh=async function(){await publicRefresh();const label=document.querySelector('.visitor-dock>span');if(label&&state.authenticated)label.textContent=`邀请码剩余 ${state.budget.invite_remaining} 次`;};
