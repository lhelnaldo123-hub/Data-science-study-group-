// Tap a group's round icon to see it big (chat list and the top of the group chat).
// A photo shows full screen, an emoji shows large. If the group has no icon yet, the tap opens the chat as usual.
const $ = id => document.getElementById(id);
let box = null;

function build() {
  if (box) return box;
  box = document.createElement('div');
  box.id = 'iview'; box.className = 'ov'; box.hidden = true;
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Group picture');
  box.innerHTML = '<div id="ivname"></div><div id="ivpic"></div><button type="button" id="ivx" class="ic" aria-label="Close">✕</button>';
  document.body.append(box);
  box.addEventListener('click', close);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) close(); });
  return box;
}
function close() { if (box) { box.hidden = true; $('ivpic').textContent = ''; } }

function show() {
  const icon = ($('gname') && $('gname').dataset.icon) || '';
  if (!icon) return false;
  build();
  $('ivname').textContent = $('gname').textContent || 'Group';
  const pic = $('ivpic'); pic.textContent = '';
  if (/^data:image\//.test(icon)) {
    const im = document.createElement('img'); im.src = icon; im.alt = 'Group picture'; pic.append(im);
  } else {
    const e = document.createElement('span'); e.className = 'ivemo'; e.textContent = icon; pic.append(e);
  }
  box.hidden = false;
  return true;
}

// chat list: tap the avatar of the group row (runs before the row opens the chat)
const list = $('clist');
if (list) list.addEventListener('click', e => {
  const av = e.target.closest('.av'), row = av && av.closest('.crow');
  if (!row || row.dataset.open !== 'group') return;
  if (show()) { e.stopPropagation(); e.preventDefault(); }
}, true);

// inside the group chat: tap the icon in the top bar (no icon yet: open group info like the name does)
const gav = $('gav');
if (gav) {
  gav.style.cursor = 'pointer';
  gav.addEventListener('click', () => { if (!show() && $('ghead')) $('ghead').click(); });
}
