// A standalone profile is intentionally independent of libraries, users and device IDs.
const profilePath='.gameportal/player-settings.json';
const profileKey='game-portal.player-settings.v1';
const profileStatus=$('#profileStatus');
function validateProfile(p){
 const fields=['type','theme','size','volume','idle','warm','event'];
 if(!p||p.type!=='game-portal-player-v1'||Object.keys(p).length!==fields.length||
    !fields.every(k=>Object.hasOwn(p,k))||!['dark','light'].includes(p.theme)||
    !['normal','compact','large'].includes(p.size)||!Number.isInteger(p.volume)||
    p.volume<0||p.volume>100||p.volume%5||!['0','3','5','10','15'].includes(p.idle)||
    typeof p.warm!=='boolean'||typeof p.event!=='boolean')throw Error('プレイ用設定ファイルの形式を確認してください。');
 return p;
}
async function readProfile(file){
 if(!file.size||file.size>4096)throw Error('4KB以内の設定JSONを選んでください。');
 return validateProfile(JSON.parse(await file.text()));
}
function currentProfile(){
 return validateProfile({type:'game-portal-player-v1',theme:$('#colorTheme').value,size:$('#cardSize').value,
  volume:Math.round(currentGameVolume()*100),idle:$('#idleMinutes').value,warm:$('#warmGames').checked,event:false});
}
function applyProfile(p,source){
 if(launcherEdition!=='player')return;
 validateProfile(p);
 applyTheme(p.theme);
 $('#cardSize').value=p.size;
 $('#games').dataset.size=p.size;
 $('#gameVolume').value=p.volume;
 $('#muteGame').setAttribute('aria-pressed',String(p.volume===0));
 $('#idleMinutes').value=p.idle;
 $('#warmGames').checked=p.warm;
 document.body.toggleAttribute('data-event-mode',p.event);
 profileStatus.textContent=source+' ／ '+(p.theme==='light'?'ライト':'ダーク')+'・音量 '+p.volume+'%・'+(p.idle==='0'?'自動復帰なし':p.idle+'分で一覧へ')+(p.event?'・イベント中':'');
}
const defaultProfile=currentProfile();
let localProfile=defaultProfile;
async function loadFolderProfile(handle,signal){
 if(launcherEdition!=='player')return;
 let value=localProfile,source=value===defaultProfile?'端末の初期設定':'取り込んだ設定';
 try{
  value=await readProfile(await library.getFile(handle,profilePath,{signal}));
  source='フォルダーの設定';
 }catch(e){
  if(e.name!=='NotFoundError')source='共有設定を読み込めません。'+source+'を使用';
 }
 if(root===handle&&!signal?.aborted)applyProfile(value,source);
}
if(launcherEdition==='player'){
 $('#profileEditor').remove();
 $('#preferencesTitle').textContent='プレイ用の設定';
 $('#profileReader').before(profileStatus);
 $('#profileReader strong').textContent='設定ファイルを使う';
 $('#reactionTotals summary').textContent='端末名・記録の書き出し';
 $('#eventTools').hidden=true;
 $('#colorTheme').closest('.settings-option').hidden=true;
 $('#cardSize').closest('label').hidden=true;
 try{
  const saved=localStorage.getItem(profileKey);
  if(saved)localProfile=validateProfile(JSON.parse(saved));
 }catch{}
 applyProfile(localProfile,localProfile===defaultProfile?'端末の初期設定':'取り込んだ設定');
 $('#importProfile').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';
  if(!file)return;
  try{
   const next=await readProfile(file);
   if(busy||activePlay)throw Error('一覧で操作してください。');
   localStorage.setItem(profileKey,JSON.stringify(next));
   localProfile=next;
   applyProfile(next,'設定を適用しました');
   if(root)await render();
  }catch(error){profileStatus.textContent='取り込み失敗：'+error.message;}
 };
}else{
 $('#profileReader').remove();
 const editor=$('#profileEditor');
 editor.querySelector('#profileTools').append($('#eventTools'));
 $('#eventTools summary').textContent='自動復帰・先読み';
 $('#eventTools p').textContent='自動復帰はアプリ内ゲームが対象です。';
 const key=profileKey+'.creator';
 function collect(){
  return validateProfile({type:'game-portal-player-v1',theme:$('#profileTheme').value,size:$('#profileSize').value,
   volume:Number($('#profileVolume').value),idle:$('#idleMinutes').value,warm:$('#warmGames').checked,event:$('#profileEvent').checked});
 }
 function profileBody(){
  const body=JSON.stringify(collect(),null,2);
  try{localStorage.setItem(key,body);}catch{}
  return body;
 }
 let initial=defaultProfile;
 try{initial=validateProfile(JSON.parse(localStorage.getItem(key)));}catch{}
 $('#profileTheme').value=initial.theme;$('#profileSize').value=initial.size;
 $('#profileVolume').value=initial.volume;$('#profileEvent').checked=initial.event;
 $('#idleMinutes').value=initial.idle;$('#warmGames').checked=initial.warm;
 const volume=$('#profileVolume');
 const showVolume=()=>{$('#volumeValue').value=volume.value+'%';};
 volume.addEventListener('input',showVolume);
 showVolume();
 editor.addEventListener('change',profileBody);
 $('#exportProfile').onclick=()=>{
  reactionDownload('GAME-PORTAL-settings.json',profileBody());
  profileStatus.textContent='プレイ用の「設定を取り込む」でこのJSONを選んでください。';
 };
 $('#publishProfile').onclick=()=>writeAction(async()=>{
  const folder=root,body=profileBody();
  try{
   await requireLibraryConnection(true);
   if(folder!==root)throw Error('保存先が変わりました。');
   await library.writeFile(folder,profilePath,body);
   if(await (await library.getFile(folder,profilePath)).text()!==body)throw Error('保存内容を照合できません。');
   profileStatus.textContent='保存しました。プレイ用は次回のフォルダー接続時に反映します。';
  }catch(e){profileStatus.textContent='保存を確認できません：'+e.message;throw e;}
 });
}
