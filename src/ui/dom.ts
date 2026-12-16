// Kleine DOM-Helfer, damit die Oberfläche ohne Framework übersichtlich bleibt.

type Attrs = Record<string, unknown> & { class?: string; style?: string };
type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'html') e.innerHTML = String(v);
    else if (k in e && typeof v !== 'string') (e as any)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c as Node | string);
  return e;
}

export function svg(markup: string, cls = 'icon'): SVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  const s = t.content.firstElementChild as SVGElement;
  s.classList.add(...cls.split(' '));
  return s;
}

const I = (inner: string, vb = '0 0 24 24') =>
  `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const icons = {
  back: I('<path d="M15 5l-7 7 7 7"/>'),
  close: I('<path d="M6 6l12 12M18 6L6 18"/>'),
  flip: I('<path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.2l1.5-2h6.6l1.5 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M8.6 12.2a3.5 3.5 0 0 1 6.2-1.6M15.4 13.8a3.5 3.5 0 0 1-6.2 1.6"/><path d="M15 8.8v1.9h-1.9M9 17.2v-1.9h1.9"/>'),
  grid: I('<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17"/>'),
  timer: I('<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2M9.5 3h5"/>'),
  light: I('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  film: I('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 3v18M16 3v18M4 7.5h4M4 12h4M4 16.5h4M16 7.5h4M16 12h4M16 16.5h4"/>'),
  more: I('<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>'),
  scan: I('<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="2.2"/>'),
  explore: I('<path d="M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9z"/><path d="M18.5 14.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/>'),
  refresh: I('<path d="M19 12a7 7 0 1 1-2.05-4.95M19 4.5V9h-4.5"/>'),
  draw: I('<rect x="5" y="6" width="14" height="12" rx="1" stroke-dasharray="2.5 2.2"/><path d="M15 16l4 4"/>'),
  pose: I('<circle cx="12" cy="4.8" r="2"/><path d="M12 7.5v6.5M12 9.5l-5-2.5M12 9.5l5-2.5M12 14l-3.5 6.5M12 14l3.5 6.5"/>'),
  photo: I('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5.5-5L6 19"/>'),
  share: I('<path d="M12 15V3.5M7.5 8L12 3.5 16.5 8"/><path d="M6 11H5a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 5 21h14a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 19 11h-1"/>'),
  heart: I('<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>'),
  heartFill: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/></svg>',
  trash: I('<path d="M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 13.5h9l1-13.5M10 10.5v6M14 10.5v6"/>'),
  copy: I('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>'),
  table: I('<rect x="4" y="5" width="9" height="11" rx="1" transform="rotate(-6 8.5 10.5)"/><rect x="11" y="8" width="9" height="11" rx="1" transform="rotate(5 15.5 13.5)"/>'),
  rows: I('<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>'),
  check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  level: I('<path d="M3 12h4M17 12h4"/><circle cx="12" cy="12" r="4"/>'),
  undo: I('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  arrowL: I('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  arrowR: I('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  arrowU: I('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  arrowD: I('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  zoomIn: I('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M11 8v6M8 11h6"/>'),
  zoomOut: I('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M8 11h6"/>'),
  rotCw: I('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>'),
  rotCcw: I('<path d="M4 11a8 8 0 1 1 2.3 5.7"/><path d="M4 5v6h6"/>'),
  sun: I('<circle cx="12" cy="12" r="3.5"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>'),
  info: I('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.1"/>'),
};

export type IconName = keyof typeof icons;

export function icon(name: IconName, cls = 'icon'): SVGElement {
  return svg(icons[name], cls);
}

export function button(label: string | Node, onClick: (e: MouseEvent) => void, attrs: Attrs = {}): HTMLButtonElement {
  return el('button', { type: 'button', ...attrs, onclick: onClick }, label);
}

export function iconButton(name: IconName, label: string, onClick: (e: MouseEvent) => void, attrs: Attrs = {}): HTMLButtonElement {
  const b = el('button', { type: 'button', class: `icon-btn ${attrs.class ?? ''}`, 'aria-label': label, title: label, onclick: onClick }, icon(name));
  for (const [k, v] of Object.entries(attrs)) if (k !== 'class' && v !== undefined) b.setAttribute(k, String(v));
  return b;
}

let toastTimer = 0;
export function toast(text: string, ms = 2400) {
  let t = document.getElementById('toast');
  if (!t) { t = el('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t!.classList.remove('show'), ms);
}

/** Einfaches Bestätigungs-Blatt von unten. */
export function confirmSheet(title: string, text: string, okLabel: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const close = (v: boolean) => { back.remove(); resolve(v); };
    const back = el('div', { class: 'sheet-backdrop', onclick: (e: Event) => { if (e.target === back) close(false); } },
      el('div', { class: 'sheet small', role: 'dialog', 'aria-modal': 'true' },
        el('h2', {}, title),
        el('p', { class: 'muted' }, text),
        el('div', { class: 'row gap' },
          button('Abbrechen', () => close(false), { class: 'btn ghost grow' }),
          button(okLabel, () => close(true), { class: `btn grow ${danger ? 'danger' : 'primary'}` }),
        ),
      ),
    );
    document.body.append(back);
  });
}

export function slider(opts: {
  label: string; min: number; max: number; step: number; value: number;
  format?: (v: number) => string; onInput: (v: number) => void; neutral?: number;
}): HTMLElement {
  const out = el('output', {}, (opts.format ?? String)(opts.value));
  const input = el('input', { type: 'range', min: String(opts.min), max: String(opts.max), step: String(opts.step), value: String(opts.value), 'aria-label': opts.label }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    out.textContent = (opts.format ?? String)(v);
    opts.onInput(v);
  });
  // Doppeltippen setzt auf neutral zurück
  input.addEventListener('dblclick', () => {
    const n = opts.neutral ?? 0;
    input.value = String(n);
    out.textContent = (opts.format ?? String)(n);
    opts.onInput(n);
  });
  return el('label', { class: 'slider' }, el('span', { class: 'slider-head' }, el('span', {}, opts.label), out), input);
}

export function chips<T extends string>(options: { value: T; label: string }[], current: T, onPick: (v: T) => void, cls = ''): HTMLElement {
  const wrap = el('div', { class: `chips ${cls}`, role: 'radiogroup' });
  const render = (cur: T) => {
    wrap.replaceChildren(...options.map((o) =>
      el('button', {
        type: 'button', class: `chip ${o.value === cur ? 'on' : ''}`, role: 'radio', 'aria-checked': String(o.value === cur),
        onclick: () => { render(o.value); onPick(o.value); },
      }, o.label)));
  };
  render(current);
  return wrap;
}

export function toggle(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const input = el('input', { type: 'checkbox', role: 'switch' }) as HTMLInputElement;
  input.checked = value;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'toggle' }, el('span', {}, label), input);
}

export const fmtSigned = (d = 0) => (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d).replace('.', ',');
export const fmtPct = (v: number) => `${Math.round(v * 100)}`;
