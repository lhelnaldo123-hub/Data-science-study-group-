// Group name and icon editor. app.js imports { paintGroupEdit, iconHtml } from here.
import {doc, updateDoc} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const $ = id => document.getElementById(id);
const EMOJI = ['📚', '💻', '📊', '🧠', '🔬', '🧪', '📈', '🐍', '🤖', '🎯', '🚀', '💡', '🧮', '🗂️', '🌍', '⭐'];

// Inner HTML for a round avatar: a photo, an emoji, or the default "users" icon.
export function iconHtml(icon, esc = s => s) {
  if (!icon) return '<i data-lucide="users"></i>';
  if (String(icon).startsWith('data:image/')) {
    return `<img src="${esc(icon)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`;
  }
  return `<span style="font-size:1.35rem;line-height:1">${esc(icon)}</span>`;
}

// Shrink a chosen photo to a small square JPEG so the group document stays tiny.
function squarePhoto(file, size = 128) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error('bad image')); };
    im.onload = () => {
      URL.revokeObjectURL(url);
      const c = document.createElement('canvas'), x = c.getContext('2d');
      c.width = c.height = size;
      const s = Math.min(im.naturalWidth, im.naturalHeight);
      x.fillStyle = '#fff'; x.fillRect(0, 0, size, size);
      x.drawImage(im, (im.naturalWidth - s) / 2, (im.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      ok(c.toDataURL('image/jpeg', 0.8));
    };
    im.src = url;
  });
}

const refreshIcons = () => { try { window.lucide && window.lucide.createIcons(); } catch (e) {} };

export function paintGroupEdit(ctx) {
  const {db, gid, g, canEdit, say, esc, refresh} = ctx;
  const open = $('gedit'), row = $('gedrow');
  if (!open || !row) return;
  let icon = g.icon || '';

  open.hidden = !canEdit;
  row.hidden = true;
  const sec = open.closest('.acc-body');   // hide the whole "Name and icon" section for people who cannot edit
  if (sec) { sec.hidden = true; const hd = sec.previousElementSibling; if (hd) { hd.hidden = !canEdit; hd.classList.remove('open'); } }
  if (!canEdit) return;

  const preview = () => { $('gprev').innerHTML = iconHtml(icon, esc); refreshIcons(); };

  $('gemoji').innerHTML = EMOJI.map(e => `<button type="button" class="alt" data-e="${esc(e)}" style="width:44px;height:44px;margin:2px;font-size:1.3rem">${esc(e)}</button>`).join('');

  open.onclick = () => {
    row.hidden = !row.hidden;
    if (!row.hidden) { $('gnameedit').value = g.name || ''; icon = g.icon || ''; preview(); }
  };
  $('gemoji').onclick = e => { const b = e.target.closest('[data-e]'); if (b) { icon = b.dataset.e; preview(); } };
  $('gphoto').onclick = () => $('gfile').click();
  $('gfile').onchange = async () => {
    const f = $('gfile').files[0]; $('gfile').value = ''; if (!f) return;
    try { icon = await squarePhoto(f); preview(); }
    catch (err) { say('Could not use that photo. Try another one.', 1); }
  };
  $('gnoicon').onclick = () => { icon = ''; preview(); };
  $('gsave').onclick = async () => {
    const name = $('gnameedit').value.trim().slice(0, 40);
    if (!name) return say('Give the group a name.', 1);
    $('gsave').disabled = true;
    try {
      await updateDoc(doc(db, 'groups', gid), {name, icon});
      say('Group updated.');
      row.hidden = true;
      await refresh();
    } catch (err) { say(err.message, 1); }
    $('gsave').disabled = false;
  };
}

// ---- Admin panel: edit any group's name and icon from the group list ----
export function adminEditHtml(g, esc = s => s) {
  const av = String(g.icon || '').startsWith('data:image/')
    ? `<img src="${esc(g.icon)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`
    : esc(g.icon || (g.name || '?').trim().charAt(0).toUpperCase());
  return `<details><summary>Edit name and icon</summary>
    <div class="row"><span class="av" style="color:#fff;font-weight:700;overflow:hidden">${av}</span>
      <input data-gname="${esc(g.id)}" maxlength="40" value="${esc(g.name || '')}" aria-label="Group name"></div>
    <div class="row"><select data-gemo="${esc(g.id)}" aria-label="Icon">
      <option value="__keep">Keep current icon</option><option value="">No icon</option>
      ${EMOJI.map(e => `<option value="${esc(e)}">${esc(e)}</option>`).join('')}</select>
      <input type="file" accept="image/*" data-gpho="${esc(g.id)}" aria-label="Photo icon"></div>
    <button type="button" data-gsave="${esc(g.id)}">Save name and icon</button></details>`;
}

export function wireAdminEdit({db, say, reload}) {
  const box = $('glist');
  if (!box || box.dataset.gw) return;
  box.dataset.gw = '1';
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-gsave]'); if (!b) return;
    const id = b.dataset.gsave, card = b.closest('.card');
    const name = card.querySelector('[data-gname]').value.trim().slice(0, 40);
    if (!name) return say('Give the group a name.', 1);
    const emo = card.querySelector('[data-gemo]').value, f = card.querySelector('[data-gpho]').files[0];
    b.disabled = true;
    try {
      const patch = {name};
      if (f) patch.icon = await squarePhoto(f);
      else if (emo !== '__keep') patch.icon = emo;
      await updateDoc(doc(db, 'groups', id), patch);
      say('Group updated.');
      await reload();
    } catch (err) { say(err.message || 'Could not save.', 1); b.disabled = false; }
  });
}
