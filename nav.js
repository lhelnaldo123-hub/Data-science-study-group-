// Floating navigation bubble: drag it anywhere, it snaps to a side, fades when idle, tap to open the menu.
const $ = id => document.getElementById(id);
const fab = $('fab'), btn = $('fabbtn'), menu = $('nav');
const KEY = 'sg-fab', S = 56, GAP = 8, IDLE = 4000;
let pos = {side: 'r', y: 0.45}, idle = null, drag = null, movedAt = 0;
try { Object.assign(pos, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}

const clampY = y => Math.min(Math.max(y, GAP), innerHeight - S - GAP);
const isOpen = () => !menu.hidden;

function place(snap) {
  fab.classList.toggle('snap', !!snap);
  fab.style.left = (pos.side === 'l' ? GAP : innerWidth - S - GAP) + 'px';
  fab.style.top = clampY(pos.y * innerHeight) + 'px';
  fab.classList.toggle('left', pos.side === 'l');
  fab.classList.toggle('low', pos.y > 0.5);
}
function wake() {
  fab.classList.add('awake'); clearTimeout(idle);
  if (!isOpen()) idle = setTimeout(() => fab.classList.remove('awake'), IDLE);
}
function setOpen(v) {
  menu.hidden = !v; btn.setAttribute('aria-expanded', v ? 'true' : 'false'); wake();
}

btn.addEventListener('pointerdown', e => {
  drag = {id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: fab.offsetLeft, oy: fab.offsetTop, on: false};
  try { btn.setPointerCapture(e.pointerId); } catch (x) {}
  wake();
});
btn.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
  if (!drag.on && Math.hypot(dx, dy) < 8) return;
  if (!drag.on) { drag.on = true; setOpen(false); fab.classList.remove('snap'); }
  fab.style.left = Math.min(Math.max(drag.ox + dx, GAP), innerWidth - S - GAP) + 'px';
  fab.style.top = clampY(drag.oy + dy) + 'px';
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.on) {
    movedAt = Date.now();
    pos = {side: fab.offsetLeft + S / 2 < innerWidth / 2 ? 'l' : 'r', y: fab.offsetTop / innerHeight};
    try { localStorage.setItem(KEY, JSON.stringify(pos)); } catch (x) {}
    place(true); wake();
  }
  drag = null;
}
btn.addEventListener('pointerup', endDrag);
btn.addEventListener('pointercancel', endDrag);
btn.addEventListener('click', () => { if (Date.now() - movedAt < 350) return; setOpen(!isOpen()); });

// pick an item: close the menu (app.js switches the screen)
menu.addEventListener('click', e => { if (e.target.closest('button')) setOpen(false); });
// tap anywhere else, or press Escape, to close
document.addEventListener('pointerdown', e => { if (isOpen() && !fab.contains(e.target)) setOpen(false); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen()) { setOpen(false); btn.focus(); } });
fab.addEventListener('focusin', wake);
addEventListener('resize', () => place(false));

place(false); wake();
