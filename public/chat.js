// 채팅창 + 이모지 반응. DOM은 한 번만 만들고 화면을 다시 그릴 때마다 옮겨 붙인다
// (입력 중인 글자와 커서 위치를 잃지 않도록).

export const REACTIONS = ['👍', '😂', '😱', '😭', '🔥', '👏', '🤔', '💸'];

export function createChat({ onSend, onReact }) {
  const el = document.createElement('div');
  el.className = 'panel chatbox';
  const head = document.createElement('h3');
  head.textContent = '채팅';
  const log = document.createElement('div');
  log.className = 'chat-log';
  log.setAttribute('aria-live', 'polite');
  const bar = document.createElement('div');
  bar.className = 'emoji-bar';
  for (const e of REACTIONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emoji';
    b.textContent = e;
    b.title = `${e} 보내기`;
    b.addEventListener('click', () => onReact(e));
    bar.append(b);
  }
  const form = document.createElement('form');
  form.className = 'chat-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 200;
  input.placeholder = '메시지 보내기…';
  input.setAttribute('aria-label', '채팅 메시지');
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'small';
  send.textContent = '보내기';
  form.append(input, send);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const ok = await onSend(text);
    if (ok) input.value = '';
    input.focus();
  });
  el.append(head, log, bar, form);

  const seen = new Set();
  let unread = 0;
  function line(msg) {
    const d = document.createElement('div');
    d.className = 'msg' + (msg.system ? ' sys' : '');
    if (msg.name) {
      const b = document.createElement('b');
      b.textContent = msg.name;
      d.append(b, ' ');
    }
    const s = document.createElement('span');
    s.textContent = msg.text;
    d.append(s);
    return d;
  }
  function add(msg) {
    if (msg.n != null) { if (seen.has(msg.n)) return; seen.add(msg.n); }
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.append(line(msg));
    while (log.childElementCount > 80) log.firstChild.remove();
    if (nearBottom) log.scrollTop = log.scrollHeight;
    if (!el.isConnected || document.activeElement !== input) unread++;
  }
  function setHistory(list) {
    log.replaceChildren();
    seen.clear();
    for (const m of list) add(m);
    log.scrollTop = log.scrollHeight;
    unread = 0;
  }
  return {
    el, input, add, setHistory,
    get unread() { return unread; },
    clearUnread() { unread = 0; },
  };
}

/** 이름표(data-pname) 위로 이모지가 떠오르는 효과 */
export function floatEmoji(name, emoji) {
  const targets = [...document.querySelectorAll('[data-pname]')].filter((x) => x.dataset.pname === name && x.offsetParent);
  const r = targets[0]?.getBoundingClientRect();
  const x = r ? r.left + Math.min(r.width, 60) / 2 : innerWidth / 2;
  const y = r ? r.top : innerHeight / 3;
  const f = document.createElement('div');
  f.className = 'float-emoji';
  f.textContent = emoji;
  f.style.left = `${x}px`;
  f.style.top = `${y}px`;
  document.body.append(f);
  setTimeout(() => f.remove(), 1600);
}
