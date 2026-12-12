// Chat wallpaper: pick a colour, add a light pattern, or use your own photo. Saved on this phone only.
// Settings > Chat wallpaper. The wallpaper shows behind the messages in the group chat and private chats.
const $ = id => document.getElementById(id);
const KEY = 'sg-wall';
const COLORS = [
  ['Sand', '#efeae2'], ['Mint', '#d3ecdf'], ['Sky', '#d2e6f6'], ['Lavender', '#e2daf4'],
  ['Rose', '#f5dce2'], ['Lemon', '#f4ecc6'], ['Slate', '#2f3b45'], ['Forest', '#173a30'], ['Night', '#0b141a']
];
// a tiny repeating pattern (dots and plus signs). Dark colours get white marks, light colours get black marks.
const doodle = dark => {
  const c = dark ? '%23fff' : '%23000';
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='72' height='72'%3E%3Cg fill='${c}' fill-opacity='.07'%3E%3Ccircle cx='10' cy='12' r='3'/%3E%3Ccircle cx='50' cy='44' r='2'/%3E%3Cpath d='M38 8h2v8h-2zM34 11h10v2H34zM12 50h2v8h-2zM8 53h10v2H8z'/%3E%3C/g%3E%3C/svg%3E") 0 0/72px 72px repeat`;
};
const isDark = hex => { const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255; return (r * 299 + g * 587 + b * 114) / 1000 < 110; };

let W = null;   // {t:'color', c:'#hex', d:bool}  or  {t:'photo', src:'data:...', dim:0-70}  or null for the default
try { W = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { W = null; }
const validColor = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const validPhoto = s => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
if (W && !(W.t === 'color' && validColor(W.c)) && !(W.t === 'photo' && validPhoto(W.src))) W = null;

const save = () => { try { W ? localStorage.setItem(KEY, JSON.stringify(W)) : localStorage.removeItem(KEY); return true; } catch (e) { return false; } };

function css() {
  if (!W) return '';
  if (W.t === 'color') return (W.d ? doodle(isDark(W.c)) + ', ' : '') + W.c;
  const d = Math.min(70, Math.max(0, +W.dim || 0)) / 100;
  return `linear-gradient(rgba(0,0,0,${d}),rgba(0,0,0,${d})), url("${W.src}") center/cover no-repeat`;
}
function apply() {
  const v = css(), r = document.documentElement.style;
  v ? r.setProperty('--wallbg', v) : r.removeProperty('--wallbg');
  paintUi();
}

function paintUi() {
  const grid = $('wpgrid'); if (!grid) return;
  grid.innerHTML = `<button type="button" class="wsw${!W ? ' on' : ''}" data-c="" aria-label="Default" style="background:var(--chat)"><span>Default</span></button>` +
    COLORS.map(([n, c]) => `<button type="button" class="wsw${W && W.t === 'color' && W.c === c ? ' on' : ''}" data-c="${c}" aria-label="${n}" style="background:${c}"><span style="color:${isDark(c) ? '#fff' : '#111'}">${n}</span></button>`).join('');
  $('wpdoodle').checked = !!(W && W.t === 'color' && W.d);
  $('wpdoodle').disabled = !(W && W.t === 'color');
  $('wpdimrow').hidden = !(W && W.t === 'photo');
  if (W && W.t === 'photo') $('wpdim').value = +W.dim || 0;
}

// shrink the chosen photo so it fits in the phone's small storage
function shrinkWall(file, max = 1080) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error('bad image')); };
    im.onload = () => {
      URL.revokeObjectURL(url);
      const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * s)); c.height = Math.max(1, Math.round(im.naturalHeight * s));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      let out = c.toDataURL('image/jpeg', 0.62);
      if (out.length > 900000) out = c.toDataURL('image/jpeg', 0.45);
      out.length < 1200000 ? ok(out) : no(new Error('too big'));
    };
    im.src = url;
  });
}

function wire() {
  if (!$('wpgrid') || $('wpgrid').dataset.w) return;
  $('wpgrid').dataset.w = '1';
  const say = (t, bad) => { const m = $('msg'); if (!m) return; m.textContent = t; m.className = bad ? 'bad' : ''; setTimeout(() => { m.textContent = ''; }, 3500); };
  const done = () => { if (!save()) say('Saved for now, but this phone has no room to keep it.', 1); apply(); };
  $('wpgrid').addEventListener('click', e => {
    const b = e.target.closest('.wsw'); if (!b) return;
    W = b.dataset.c ? {t: 'color', c: b.dataset.c, d: !!(W && W.t === 'color' && W.d)} : null; done();
  });
  $('wpdoodle').onchange = () => { if (W && W.t === 'color') { W.d = $('wpdoodle').checked; done(); } };
  $('wpdim').oninput = () => { if (W && W.t === 'photo') { W.dim = +$('wpdim').value; apply(); } };
  $('wpdim').onchange = () => { if (W && W.t === 'photo') done(); };
  $('wpphoto').onclick = () => $('wpfile').click();
  $('wpfile').onchange = async () => {
    const f = $('wpfile').files[0]; $('wpfile').value = ''; if (!f) return;
    try { W = {t: 'photo', src: await shrinkWall(f), dim: 20}; done(); }
    catch (err) { say('Could not use that photo. Try another one.', 1); }
  };
  $('wpreset').onclick = () => { W = null; done(); say('Wallpaper reset.'); };
  paintUi();
  if (window.lucide) try { lucide.createIcons(); } catch (e) {}
}

apply();
wire();
