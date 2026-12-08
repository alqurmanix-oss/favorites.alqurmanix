(()=>{'use strict';
const ORIGIN='https://favorites.alqurmanix.com';
const RECENT_URL=ORIGIN+'/guest/recent.html?source=floating-widget';
const LOADER=document.currentScript;
const GLOBAL_KEY='__AQX_FAVORITES_FLOATING_V2__';
if(window[GLOBAL_KEY])return;
window[GLOBAL_KEY]=true;

function openRecent(){
  // Open AQX as a first-party page. This avoids third-party iframe storage
  // partitioning, so the trusted-device key remains available across sites.
  const popup=window.open(RECENT_URL,'aqxFavoritesRecent',
    'popup=yes,width=560,height=680,resizable=yes,scrollbars=yes');
  if(popup){try{popup.focus()}catch{};return;}
  // Popup blockers may reject window.open; use a normal new-tab link fallback.
  const link=document.createElement('a');
  link.href=RECENT_URL;link.target='_blank';link.rel='noopener noreferrer';
  link.style.display='none';
  (document.body||document.documentElement).appendChild(link);
  link.click();link.remove();
}

function mount(){
  if(!document.documentElement)return;
  const button=document.createElement('button');
  button.type='button';
  button.textContent='♡';
  button.setAttribute('aria-label','آخر محفوظاتي في AQX Favorites');
  button.title='آخر محفوظاتي في AQX Favorites';
  button.dataset.aqxFavoritesFloating='v2';
  button.style.cssText=[
    'position:fixed','left:12px','top:50%','transform:translateY(-50%)',
    'width:50px','height:50px','border:0','border-radius:50%',
    'z-index:2147483000',
    'background:linear-gradient(135deg,#6d4bd1,#9277e6)',
    'color:#fff','font:30px Tahoma,Arial,sans-serif',
    'box-shadow:0 5px 18px #34205b55','cursor:pointer',
    'display:grid','place-items:center'
  ].join(';');
  button.addEventListener('click',openRecent);
  (document.body||document.documentElement).appendChild(button);
}

if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',mount,{once:true});
}else mount();
})();