// Standalone demo. The frame numbers, camera settings and timestamps are illustrative.
const photos = [
  ['坡道尽头', '16:54:17', 24, '5.6', 640, 100],
  ['江之电', '17:06:21', 28, '4.0', 1000, 100],
  ['驶向海岸', '17:32:06', 35, '2.8', 500, 100],
  ['靠窗的海', '17:38:25', 24, '4.0', 800, 125],
  ['潮汐', '18:15:42', 70, '4.0', 1250, 200],
  ['展翼', '18:42:06.1', 200, '5.6', 1600, 400],
  ['转向', '18:42:06.3', 200, '5.6', 1600, 400],
  ['远行', '18:42:06.5', 200, '5.6', 1600, 400],
  ['富士日暮', '18:57:02', 100, '6.3', 250, 200],
  ['最后一道浪', '19:03:18', 55, '4.0', 500, 400],
  ['入夜', '19:24:12', 35, '2.8', 80, 800],
  ['末班车', '19:36:22', 35, '2.8', 30, 1000]
].map(([title, time, mm, aperture, speed, iso], i) => ({
  i, title, time, mm, aperture, speed, iso, id: String(126+i).padStart(4,'0'),
  burst: i >= 5 && i <= 7, flag: [1,6,9].includes(i) ? 'pick' : '', ev: 0
}));

const themes = ['飞燕印样','光学终端','影像档案室','光学档案'];
const views = ['欢迎','画廊','检阅'];
const app = document.querySelector('#app');
const dialog = document.querySelector('dialog');
const notice = document.querySelector('#notice');
let theme = 3, scene = 0, current = 2, folded = false, picksOnly = false;
const photo = () => photos[current];
const pad = n => String(n).padStart(2,'0');
const icon = name => `<svg class="icon ${name}" aria-hidden="true"><use href="#${name}"/></svg>`;
const count = () => photos.filter(p => p.flag === 'pick').length;
const filename = p => 'DSC0'+p.id;
const brightness = p => 2 ** (p.ev / 3);
const image = p => `<img draggable="false" src="photos/${p.id}.webp" style="filter:brightness(${brightness(p)})" data-img="${p.i}" alt="${p.title}">`;
const mark = p => p.flag ? `<span class="mark ${p.flag}" aria-label="${p.flag==='pick'?'已留片':'已弃片'}">${icon(p.flag==='pick'?'bird':'reject')}</span>` : '';
const params = p => `${p.mm} mm　ƒ/${p.aperture}　1/${p.speed} s　ISO ${p.iso}`;
const arrows = () => `<button data-act="prev" title="上一帧 (←)">${icon('left')}</button><button data-act="next" title="下一帧 (→)">${icon('right')}</button>`;
const corners = '<i class="corners" aria-hidden="true"></i>';
const stack = () => `<button class="stack" data-act="fold" aria-pressed="${folded}">${icon('stack')}${folded?'展开':'折叠'}连拍</button>`;

function visible() {
  if (picksOnly) return photos.filter(p => p.flag === 'pick');
  if (folded && scene===1 && (theme===0||theme===3))
    return photos.filter(p => !p.burst || p.i === (photo().burst ? current : 5));
  return photos;
}

function header() {
  const brand = theme===3 ? '<b>Koma<span>.</span></b><small>OPTICAL ARCHIVE</small>' : theme===2 ? '<b>Koma<span>.</span></b><small>影 像 档 案 室</small>' :
    `${icon('bird')}<b>KOMA</b><small>${theme?'OPTICAL SYSTEM':'CONTACT SHEET'}</small>`;
  return `<header>
    <button class="brand" data-view="0" title="拾帧欢迎页">${brand}</button>
    <nav aria-label="切换视觉方案">${themes.map((t,i) =>
      `<button data-design="${i}" aria-pressed="${theme===i}" title="切换方案 (${i+1})"><b>${'ABC✦'[i]}</b>${t}</button>`).join('')}</nav>
    <div class="utils"><button data-act="help" title="快捷键与说明 (?)">${icon('help')}</button><button data-act="screen" title="切换全屏">${icon('full')}</button></div>
  </header>`;
}

function actions() {
  const p = photo();
  return `<div class="actions">
    <button data-act="pick" aria-pressed="${p.flag==='pick'}">${icon('bird')}${p.flag==='pick'?'已留片':'留片'}<kbd>P</kbd></button>
    <button data-act="reject" aria-pressed="${p.flag==='reject'}">${icon('reject')}${p.flag==='reject'?'已弃片':'弃片'}<kbd>X</kbd></button>
  </div>`;
}

function footer() {
  return `<footer><nav aria-label="切换场景">${views.map((v,i)=>
    `<button data-view="${i}" aria-pressed="${scene===i}">${icon(['home','grid','focus'][i])}${v}</button>`).join('')}</nav>
    ${scene ? `<div class="shortcuts"><span>← →　翻帧</span><span>Space　${scene===1?'检阅':'画廊'}</span><span>U　清除标记</span></div>
    <button class="picked" data-act="filter" aria-pressed="${picksOnly}" title="筛选已留片">${icon('bird')}${picksOnly?'显示全部':'已留片'} <b>${pad(count())}</b> / 12</button>`
    : '<span class="source">SONY α6700　 /　 DCIM　 /　 100MSDCF</span>'}
  </footer>`;
}

function welcome() {
  const start = `<button class="start" data-view="1">打开样片集 ${icon('arrow')}</button>`;
  const title = '<div class="eyebrow">湘南海岸　 /　 2026.07.05</div>';
  if (theme===0) return `<main class="welcome contact-cover">
    <div class="cover-title"><h1>${icon('bird')}KOMA</h1><div>拾帧　 /　 CONTACT SHEET</div></div>
    <div class="proofs">${photos.slice(4,9).map(p=>`<button data-open="${p.i}">${image(p)}<small>${p.id}　+　${p.time}</small></button>`).join('')}</div>
    <div class="cover-bottom">${title}${start}</div></main>`;
  if (theme===1) return `<main class="welcome optics-cover">
    <section><div class="eyebrow">SONY α6700　 /　 12 FRAMES</div><h1>KOMA</h1><h2>拾帧　光学观测终端</h2>${title}${start}</section>
    <button class="optic" data-open="6" title="检阅 · 转向">
      <svg viewBox="-250 -250 500 500" aria-hidden="true">
      <circle r="247" fill="none" stroke="currentColor" stroke-width=".6"/>
      ${Array.from({length:120},(_,i)=>`<path d="M0 -241 V-${i%10?i%5?236:230:222}" transform="rotate(${i*3})" stroke="currentColor"/>`).join('')}
      </svg>${image(photos[6])}<i></i></button></main>`;
  return `<main class="welcome archive-cover"><section>
    <div class="eyebrow">拾帧　 /　 摄影年鉴　2026</div><h1>Koma<span>.</span></h1>
    <div class="issue">Vol. 01　 &mdash;　 Shonan</div><h2>湘南海岸</h2>${start}</section>
    <button data-open="9">${image(photos[9])}<small>Fig. 10　最后一道浪 <em>July 5, 2026</em></small></button></main>`;
}

function thumb(p, strip=false) {
  const selected = current===p.i;
  const burst = !strip && (theme===0||theme===3) && p.burst && !picksOnly;
  return `<button data-frame="${p.i}" aria-current="${selected}" title="${filename(p)} · ${p.title} · ${p.time}"
    class="thumb ${p.flag} ${burst?'sequence':''} ${burst && folded?'folded':''}">
    <div class="negative">${image(p)}${selected?corners:''}</div>
    <div class="caption">${theme===2?'Fig. '+pad(p.i+1):p.id} ${mark(p)}
    ${!strip?`<time>${burst && (folded||p.i===5)?icon('stack')+' 03　':''}${p.time}</time>`:''}</div>
  </button>`;
}

function sheet() {
  return `<section class="sheet"><div class="sheet-title">
    <strong>07.05</strong><small>2026<br>SUNDAY</small>
    <span>湘南海岸</span>
    ${(!theme||theme===3) && !picksOnly ? stack():''}
    <small class="path">DCIM　/　100MSDCF</small></div>
    <div class="matrix">${visible().map(p=>thumb(p)).join('')}</div>
    ${theme===0?'<div class="rail">KOMA　 /　 CONTACT SHEET</div><div class="rail end">SONY α6700　 /　 ARW + JPG</div>':''}</section>`;
}

function viewer() {
  const p=photo();
  return `<section class="viewer">
    <div class="stage">
      <div class="stage-label">${filename(p)}.ARW　${mark(p)}<time>${p.time}</time></div>
      ${arrows()}
      <button class="enlarge" data-act="zoom" title="单击放大 / 还原">${image(p)}${scene===4?`<span class="split-preview" aria-hidden="true">${image(p)}</span>`:corners}</button>
    </div>
    ${theme===2?'':`<div class="strip">${visible().map(f=>thumb(f,true)).join('')}</div>`}
  </section>`;
}

function archive() {
  const p=photo();
  const list=visible().filter(f=>f!==p);
  list.sort((a,b)=>(a.i-current+12)%12-(b.i-current+12)%12);
  return `<section class="spread">
    <aside><div class="date">07<br>05<span>.</span></div>
    <em>Sunday, 2026</em><h2>湘南海岸</h2>
    <small>Shonan Coast<br>Japan</small><div class="pages">${arrows()}</div></aside>
    <button data-open="${current}" class="plate">${image(p)}
      <span>Fig. ${pad(current+1)}　${p.title} ${mark(p)} <em>${p.time}</em></span></button>
    <div class="index">${list.slice(0,3).map(f=>thumb(f,true)).join('')}</div>
  </section>`;
}

function histogram(p) {
  const bins = Array(128).fill(0);
  luminance[p.i].forEach((n,i) => { bins[Math.min(127,Math.floor(i*brightness(p)/2))] += n; });
  const max=Math.max(...bins);
  return bins.map((n,i)=>`M${i} 50V${50-49*Math.sqrt(n/max)}`).join('');
}

function evLabel(p) {
  return (p.ev>0?'+':'')+(p.ev/3).toFixed(1);
}

function instrument() {
  const p=photo();
  const stats=[['焦距',p.mm+' mm'],['光圈','F'+p.aperture],['快门','1/'+p.speed],['ISO',p.iso]];
  return `<aside class="instrument">
    <section class="serial"><div class="eyebrow">FRAME INDEX <span>${pad(current+1)} / 12</span></div>
      <strong>${p.id}</strong>${mark(p)}
      <div class="ticks">${photos.map(f=>`<i class="${p===f?'now':''}"></i>`).join('')}</div>
    </section>
    <section class="body"><b>SONY</b> α6700 <small>ARW + JPG</small></section>
    ${scene===4?`<section class="split-range"><label class="eyebrow" for="split">曝光前后对照</label>
      <input type="range" id="split" min="0" max="100" value="50">
      <small>原片<span>调整后</span></small></section>`:
      `<dl>${stats.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`}
    <section class="meter"><div class="eyebrow">亮度直方图 <span>Y</span></div>
      <svg viewBox="0 0 128 50" preserveAspectRatio="none"><path stroke="currentColor" stroke-width="1.05" d="${histogram(p)}"/></svg>
    </section>
    <section class="exposure"><label for="ev" class="eyebrow">曝光补偿 <output>${evLabel(p)} EV</output></label>
      <input id="ev" title="双击归零" type="range" min="-6" max="6" value="${p.ev}">
      <div class="units"><span>−2</span><span>−1</span><span>0</span><span>+1</span><span>+2</span></div>
    </section>
    ${actions()}
  </aside>`;
}

function info() {
  const p=photo();
  return `<div class="info"><span>${filename(p)} ${mark(p)}</span><span>${params(p)}</span>${actions()}</div>`;
}

function render(animate=false) {
  const focus=document.activeElement;
  const key=['design','view','act','frame'].find(k=>focus.dataset[k]!=null);
  document.body.className=['contact','optics','archive','optics fusion'+(graphite?' graphite':'')][theme];
  app.dataset.scene=scene;
  const workspace=theme===3?fusion():scene===0?welcome():`<main class="work">
    ${scene===2?viewer():theme===2?archive():sheet()}${theme===1?instrument():info()}</main>`;
  app.innerHTML=header()+workspace+(theme===3?fusionNav():footer());
  if (animate) app.querySelector('main').classList.add('enter');
  if (key) {
    const id=key==='frame'?current:focus.dataset[key];
    app.querySelector(`[data-${key}="${id}"]`)?.focus({preventScroll:true});
  }
  const active=app.querySelector('.matrix [aria-current=true]');
  active?.scrollIntoView({block:'nearest'});
}

function changeScene(next) {
  scene=next;
  if (!scene) picksOnly=false;
  render(true);
}

function step(dir) {
  const list=visible();
  const index=list.indexOf(photo());
  current=list[(index+dir+list.length)%list.length].i;
  render();
}

let timer;
function message(text) {
  notice.textContent=text;
  clearTimeout(timer);
  timer=setTimeout(()=>notice.textContent='',1250);
}

function flag(value) {
  const p=photo();
  p.flag=p.flag===value?'':value;
  if (picksOnly && p.flag!=='pick') {
    if(!count()) picksOnly=false;
    else current=(visible().find(f=>f.i>current) || visible()[0]).i;
  }
  render();
  message(p.id+'　'+({pick:'已留片',reject:'已弃片','':'已清除标记'})[p.flag]);
}

function exposure(input) {
  const p=photo();
  p.ev=Number(input.value);
  app.querySelector('output').textContent=evLabel(p)+' EV';
  app.querySelector('.meter path').setAttribute('d',histogram(p));
  app.querySelectorAll(`[data-img="${current}"]`).forEach(el=>el.style.filter=`brightness(${brightness(p)})`);
}

function action(a) {
  switch(a) {
    case 'tone': graphite=!graphite; render();break; case 'cover': cover=(cover+1)%4;render();break; case 'next': step(1); break;
    case 'prev': step(-1); break;
    case 'pick': case 'reject': flag(a); break;
    case 'fold':
      folded=!folded;
      render();
      if (!folded) app.querySelector('.matrix').classList.add('unfold');
      break;
    case 'filter':
      if (!scene || scene>2) scene=1;
      if (!count()) { render(); return message('按 P 留下第一张照片'); }
      picksOnly=!picksOnly;
      if (picksOnly && photo().flag!=='pick') current=visible()[0].i;
      render(true); break;
    case 'help': dialog.showModal(); break;
    case 'screen':
      (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen())
        .catch(()=>message('当前窗口无法全屏')); break;
    case 'zoom': app.querySelector('.enlarge').classList.toggle('zoom'); break;
  }
}

app.addEventListener('input',e=>{
  if (e.target.id==='ev') exposure(e.target);
  if (e.target.id==='split') {
    const split=app.querySelector('.split-preview');
    split.style.setProperty('--split',e.target.value+'%');
  }
});
app.addEventListener('dblclick',e=>{
  if(e.target.id==='ev') {e.target.value=0; exposure(e.target);}
});
app.addEventListener('pointermove',e=>{
  const box=e.target.closest('.enlarge');
  if (!box) return;
  const rect=box.getBoundingClientRect();
  box.style.setProperty('--origin',`${100*(e.clientX-rect.left)/rect.width}% ${100*(e.clientY-rect.top)/rect.height}%`);
});
app.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b) return;
  const {design,view,open,frame,act}=b.dataset;
  if(design!=null) {if(scene>2)scene=2; theme=Number(design); render(true);}
  if(view!=null) changeScene(Number(view));
  if(open!=null) {current=Number(open); changeScene(2);}
  if(frame!=null) {
    const again=current===Number(frame);
    current=Number(frame);
    if(scene===1 && (again || theme===2)) changeScene(2);
    else render();
  }
  if(act) action(act);
});

window.addEventListener('keydown',e=>{
  if(dialog.open || e.ctrlKey || e.altKey || e.metaKey) return;
  const k=e.key.toLowerCase();
  if(e.target.type==='range' && k.startsWith('arrow')) return;
  if(e.repeat && !k.startsWith('arrow')) return;
  if(k==='?') return action('help');
  if(['1','2','3','4'].includes(k)) {if(scene>2)scene=2; theme=Number(k)-1; render(true); return;}
  if(k==='escape') {
    if(app.querySelector('.zoom')) action('zoom');
    else changeScene(scene>2?2:Math.max(0,scene-1));
    return;
  }
  if(k==='g') return changeScene(1);
  if(k===' ' || (k==='enter' && e.target===document.body)) {
    e.preventDefault();
    changeScene(scene===1?2:1); return;
  }
  if(!scene) return;
  if(k==='arrowleft' || k==='arrowright') {e.preventDefault(); step(k==='arrowleft'?-1:1);}
  if(['p','x','u'].includes(k)) flag({p:'pick',x:'reject',u:''}[k]);
});


let graphite=false,cover=0;
const covers=[9,1,6,8];
function fusionNav(){
  return `<footer><nav>${[...views,'对比','暗房','工坊','设置','导出'].map((label,i)=>
    `<button data-view="${i}" aria-pressed="${i===scene}">${label}</button>`).join('')}</nav>
    <button data-act="tone">${graphite?'纸白':'石墨黑'}</button>
    <button data-act="filter" class="picked" aria-pressed="${picksOnly}">${icon('bird')} 留片 ${pad(count())} / 12</button></footer>`;
}
function fusion(){
  const p=photo(),c=photos[covers[cover]];
  if(!scene)return `<main class="welcome archive-cover"><section>
    <div class="eyebrow">拾帧　/　影像年鉴　2026</div><h1>Koma<span>.</span></h1>
    <div class="issue">Vol. 01　 &mdash;　 Shonan</div><h2>湘南海岸</h2>
    <button class="start" data-view="1">打开样片集 ${icon('arrow')}</button></section>
    <button data-open="${c.i}">${image(c)}<small>Fig. ${pad(c.i+1)}　${c.title}<em>July 5, 2026</em></small></button></main>`;
  if(scene===6)return `<main class="preferences"><h1>外观<span>.</span></h1><section><h2>欢迎页封面</h2>
    <button data-act="cover">${image(c)}</button><p>内置作品　 /　 ${c.title}　　点击照片切换</p>
    <button class="start" data-act="tone">切换至${graphite?'纸白':'石墨黑'}</button></section></main>`;
  if(scene===7)return `<main class="preferences"><h1>导出<span>.</span></h1><section><h2>归档预览</h2>
    <p>选择范围　 /　 已留片 ${count()} 张</p>
    <p>格式　　　 /　 ARW + JPG</p><p>按日期归档 /　 2026 / 07 / 05</p>
    <div class="proof">${photos.filter(f=>f.flag==='pick').map(image).join('')}</div>
    <button data-view="1" class="start">返回画廊</button></section></main>`;
  if(scene===5)return `<main class="work"><section class="desk"><article>${image(p)}
    <h2>${p.title}　 <em>Shonan, 2026</em></h2><small>SONY α6700　/　${params(p)}</small></article></section>
    <aside class="instrument"><h2>创意工坊</h2><div>01　画廊脚注</div>${thumb(p)}<div class="pages">${arrows()}</div></aside></main>`;
  const peer=photos[(p.i+1)%12];
  const stage=scene===3?`<section class="duo">${[p,peer].map(f=>`<div>${image(f)}<p>${filename(f)}　${mark(f)}</p><small>${params(f)}</small></div>`).join('')}<div class="pages">${arrows()}</div></section>`:scene===1?sheet():viewer();
  return `<main class="work">${stage}${instrument()}</main>`;
}
render();

