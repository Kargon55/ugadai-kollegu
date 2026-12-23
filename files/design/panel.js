// Встроенные панели могут запрещать всплывающие окна, confirm и переходы.
function demoConfirm(message) {
  if (!temporary) return confirm(message);
  return new Promise(resolve => {
    const modal = document.createElement('dialog');
    modal.style.cssText = 'max-width:min(90vw,460px);padding:24px;border-radius:12px';
    const prompt = document.createElement('p');
    prompt.textContent = message;
    modal.append(prompt);
    for (const label of ['Отмена', 'Удалить']) {
      const button = document.createElement('button');
      button.className = 'btn';
      button.textContent = label;
      button.onclick = () => modal.close(label);
      modal.append(button);
    }
    modal.onclose = () => {
      resolve(modal.returnValue === 'Удалить');
      modal.remove();
    };
    document.body.append(modal);
    modal.showModal();
  });
}

if (temporary) {
  function adaptPanel() {
    for (const button of document.querySelectorAll('#project,#full')) button.hidden = true;
    const link = document.querySelector('#message a');
    if (link && !link.onclick) {
      link.previousSibling.previousSibling.textContent = 'Демо в памяти панели. При перезагрузке прогресс сбросится.';
      for (const button of document.querySelectorAll('#actions button')) {
        if (button.textContent.startsWith('Скопировать')) button.hidden = true;
      }
      link.href = '#results';
      link.onclick = event => {
        event.preventDefault();
        document.getElementById('dialog').close();
        resultsPage(session.code);
      };
    }
    const back = document.querySelector('.results a');
    if (back && !back.onclick) {
      back.textContent = '← В меню';
      back.href = '#menu';
      back.onclick = event => {
        event.preventDefault();
        menu();
      };
    }
  }
  new MutationObserver(adaptPanel).observe(document.body, { childList: true, subtree: true });
  adaptPanel();
}
