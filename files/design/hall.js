// В отдельное окно копируются только публичные элементы показа.
(() => {
  let hall;
  const host = document.getElementById('root');
  function paint() {
    if (!hall || hall.closed) return;
    const view = hall.document.getElementById('root');
    const source = host.querySelector('.stage,.bingo-play');
    if (!source) {
      if (!view.querySelector('.waiting')) view.innerHTML='<div class="waiting">Угадай всё!</div>';
      return;
    }
    const copy = source.cloneNode(true);
    copy.querySelectorAll('nav,button:not(.bingo-number,.bingo-board button),dialog:not(.bingo-player),.bingo-controls').forEach(el=>el.remove());
    copy.inert = true;
    view.replaceChildren(copy);
  }
  function refresh() {
    const bar=host.querySelector('.stage .bar');
    const count=bar?.querySelector('strong')?.textContent.match(/(\d+) \/ (\d+)$/);
    if(count && !bar.style.getPropertyValue('--progress')) bar.style.setProperty('--progress',100*count[1]/count[2]+'%');
    const brand=host.querySelector('.lobby .brand');
    if (brand && !brand.querySelector('.company')) {
      const label=document.createElement('span');
      label.className='company';
      label.innerHTML='Строительный двор <small>Департамент ИТ · Новогодний квиз</small>';
      brand.lastChild.replaceWith(label);
    }
    const tools=host.querySelector('.lobby .tools');
    if (tools && !tools.querySelector('#project')) {
      const button = document.createElement('button');
      button.id='project';
      button.className='btn';
      button.textContent='Зал';
      button.title='Открыть окно для демонстрации зрителям';
      button.setAttribute('aria-label',button.title);
      button.onclick=()=>{
        if(hall && !hall.closed){hall.focus();return}
        hall=window.open('','_blank','popup,width=1280,height=720');
        if(!hall){alert('Разрешите всплывающие окна для показа в зале.');return}
        const doc=hall.document;
        doc.title='Угадай всё! · Экран для зрителей';
        doc.documentElement.lang='ru';
        document.querySelectorAll('style,link[rel=stylesheet]').forEach(el=>doc.head.append(el.cloneNode(true)));
        doc.body.className='audience';
        doc.body.innerHTML='<main id="root"></main>';
        button.setAttribute('aria-pressed','true');
        hall.addEventListener('pagehide',()=>host.querySelector('#project')?.setAttribute('aria-pressed','false'));
        paint();
      };
      button.setAttribute('aria-pressed',String(!!hall&&!hall.closed));
      tools.insertBefore(button,tools.querySelector('#full'));
    }
    paint();
  }
  new MutationObserver(refresh).observe(host,{subtree:true,childList:true,attributes:true,attributeFilter:['open','style','class']});
  window.addEventListener('pagehide',()=>hall?.close());
  refresh();
})();
