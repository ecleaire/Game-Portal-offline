// Session-only controls. Never import them from shared settings.
(()=>{
  const player=$('#player'), full=$('#appFull');
  const native=typeof desktopHost!=='undefined' && typeof window.__portalSend!=='function';
  let active=false;
  function showFull(on){
    active=!!on;
    full.textContent=active?'全画面解除':'アプリ全画面';
    full.setAttribute('aria-pressed',String(active));
  }
  full.hidden=!native&&!document.documentElement.requestFullscreen;
  document.addEventListener('fullscreenchange',()=>{
    if(!native)showFull(document.fullscreenElement===document.documentElement);
  });
  full.onclick=async()=>{
    if(full.disabled||window.portalScreenLock)return;
    full.disabled=true;
    try{
      if(native)showFull(await desktopHost.appFullscreen(!active));
      else if(active)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    }catch{alert('全画面に切り替えられませんでした。');}
    finally{full.disabled=false;}
  };
  function lock(mode){
    window.portalScreenLock=mode;
    for(const button of document.querySelectorAll('button[data-screen-lock]')){
      button.textContent=mode?'ロック解除':'ロック';
      button.setAttribute('aria-pressed',String(!!mode));
    }
    document.body.dataset.screenLock=mode;
    if(typeof eventInput==='function')eventInput();
  }
  for(const button of document.querySelectorAll('button[data-screen-lock]')){
    button.onclick=()=>lock(window.portalScreenLock?'':player.open?'play':'home');
  }
  player.addEventListener('close',()=>{if(!player.open)lock('');});
  function prevent(e){
    const mode=window.portalScreenLock;
    if(!mode||e.target.closest?.('button[data-screen-lock]'))return;
    if(mode==='home'||e.target.closest?.('#exitToList,#closePlayer,#reloadPlaying,#retryPlaying,#player details')){
      e.preventDefault();e.stopImmediatePropagation();
    }
  }
  for(const type of ['click','dblclick','drop','dragover','contextmenu'])window.addEventListener(type,prevent,true);
  window.addEventListener('keydown',e=>{
    if(window.portalScreenLock==='home'&&e.key!=='Tab')prevent(e);
  },true);
  lock('');
})();