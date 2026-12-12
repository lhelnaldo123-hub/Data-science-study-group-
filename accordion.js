// Tap a heading to open or close its section. Turns every <h3> in a container, plus the content under it, into a collapsible section.
// An element marked data-acc-end stops the section before it and is left where it is.
export function accordion(root) {
  if (!root || root.dataset.acc) return;
  root.dataset.acc = '1';
  let body = null;
  [...root.children].forEach(el => {
    if (el.tagName === 'H3') {
      body = document.createElement('div');
      body.className = 'acc-body'; body.hidden = true;
      el.classList.add('acc-h'); el.setAttribute('role', 'button'); el.tabIndex = 0; el.setAttribute('aria-expanded', 'false');
      el.after(body);
    } else if (el.hasAttribute('data-acc-end')) body = null;
    else if (body) body.append(el);
  });
  const toggle = h => {
    const b = h.nextElementSibling; if (!b || !b.classList.contains('acc-body')) return;
    b.hidden = !b.hidden; h.classList.toggle('open', !b.hidden); h.setAttribute('aria-expanded', String(!b.hidden));
  };
  root.addEventListener('click', e => { const h = e.target.closest('.acc-h'); if (h && h.parentElement === root) toggle(h); });
  root.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('acc-h') && e.target.parentElement === root) { e.preventDefault(); toggle(e.target); }
  });
}
