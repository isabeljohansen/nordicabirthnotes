import { db, uid } from './db.js?v=20261207c';
import { DEFAULT_BOARD_COLOR, inkFor } from './icons.js?v=20261207c';

// Cache of blobId -> objectURL so we don't recreate them on every render.
const objectUrlCache = new Map();

export async function getBlobUrl(blobId) {
  if (objectUrlCache.has(blobId)) return objectUrlCache.get(blobId);
  const record = await db.getBlob(blobId);
  if (!record) return null;
  const url = URL.createObjectURL(record.blob);
  objectUrlCache.set(blobId, url);
  return url;
}

// Show a file the user just added straight from memory, instead of downloading
// the copy we just uploaded (slow for big photos, and the card would sit empty).
export function primeBlobUrl(blobId, blob) {
  if (!objectUrlCache.has(blobId)) objectUrlCache.set(blobId, URL.createObjectURL(blob));
}

export function revokeBlobUrl(blobId) {
  const url = objectUrlCache.get(blobId);
  if (url) {
    URL.revokeObjectURL(url);
    objectUrlCache.delete(blobId);
  }
}

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  return node;
}

export function parseVideoUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtube.com')) {
      const id = u.searchParams.get('v');
      if (id) return `https://www.youtube.com/embed/${id}`;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'embed' && parts[1]) return `https://www.youtube.com/embed/${parts[1]}`;
    }
    if (u.hostname === 'youtu.be') {
      const id = u.pathname.slice(1);
      if (id) return `https://www.youtube.com/embed/${id}`;
    }
    if (u.hostname.includes('vimeo.com')) {
      const parts = u.pathname.split('/').filter(Boolean);
      const id = parts[parts.length - 1];
      if (id) return `https://player.vimeo.com/video/${id}`;
    }
  } catch (e) {
    return null;
  }
  return null;
}

const svg = (inner) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

const ICONS = {
  notepad: svg('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>'),
  comment: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  checklist: svg('<path d="M21 10.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12.5"/><path d="m9 11 3 3L22 4"/>'),
  link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  table: svg('<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>'),
  swatch: svg('<circle cx="12" cy="12" r="8.5" stroke="none" style="fill:var(--swatch-icon)"/>'),
  image: svg('<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>'),
  document: svg('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>'),
  audio: svg('<path d="M2 10v3"/><path d="M6 6v11"/><path d="M10 3v18"/><path d="M14 8v7"/><path d="M18 5v13"/><path d="M22 10v3"/>'),
  video: svg('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 8 6 4-6 4Z"/>'),
  drawing: svg('<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>'),
};


// ---------- Document cards ----------

function fileExt(filename, mimeType) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(filename || '');
  if (m) return m[1].toUpperCase();
  if (mimeType === 'application/pdf') return 'PDF';
  return 'FILE';
}

export function prettyFileName(filename) {
  const base = (filename || 'Untitled').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  return base || 'Untitled';
}

function docMeta(ext, pages) {
  return pages ? `${ext} \u00b7 ${pages} page${pages === 1 ? '' : 's'}` : ext;
}

// The folded-corner shade: the tile color a touch darker.
function docShade(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.round(v * 0.9));
  return '#' + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function docBadge(ext, bg, ink, shade) {
  const label = ext.slice(0, 4);
  const size = label.length > 3 ? 8.5 : 10;
  return `<svg width="46" height="56" viewBox="0 0 46 56" aria-hidden="true">
    <path d="M6 1h24l14 14v36a4 4 0 0 1 -4 4h-34a4 4 0 0 1 -4 -4v-46a4 4 0 0 1 4 -4z" fill="${bg}"/>
    <path d="M30 1v10a4 4 0 0 0 4 4h10z" fill="${shade}"/>
    <rect x="0" y="33" width="31" height="15" rx="3" fill="${ink}"/>
    <text x="15.5" y="44" text-anchor="middle" font-size="${size}" font-weight="500" fill="#fff" font-family="Inter, sans-serif">${label}</text>
    <path d="M14 21.6l-2.6 -2.5a1.6 1.6 0 0 1 2.6 -2.1a1.6 1.6 0 0 1 2.6 2.1z" fill="none" stroke="${ink}" stroke-width="1.2" stroke-linejoin="round"/>
  </svg>`;
}

// Page count: pdf.js (loaded only when needed), with a quick text scan as a fallback.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
let pdfjsLoad = null;
async function countPdfPages(blobId) {
  try {
    const url = await getBlobUrl(blobId);
    if (!url) return null;
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    try {
      pdfjsLoad = pdfjsLoad || import(PDFJS + 'pdf.min.mjs');
      const pdfjs = await pdfjsLoad;
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
      const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      const n = doc.numPages;
      doc.destroy();
      return n;
    } catch (e) {
      const text = new TextDecoder('latin1').decode(bytes);
      const pages = (text.match(/\/Type\s*\/Page(?![a-z])/g) || []).length;
      return pages || null;
    }
  } catch (e) {
    return null;
  }
}

// Light colors get dark text on top, dark colors get white.
function isLightColor(hex) {
  const n = parseInt((hex || '#000000').slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 165;
}

// ---------- Link cards ----------

function siteName(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (e) {
    return url;
  }
}

// The address without the https:// and www., for the line under a link's title.
function shortUrl(url) {
  try {
    const u = new URL(url);
    const path = (u.pathname + u.search).replace(/\/$/, '');
    return u.hostname.replace(/^www\./, '') + path;
  } catch (e) {
    return url;
  }
}

function linkBadge(bg, ink) {
  return `<svg width="46" height="46" viewBox="0 0 46 46" aria-hidden="true">
    <rect x="0" y="0" width="46" height="46" rx="11" fill="${bg}"/>
    <g fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" transform="translate(11 11)">
      <path d="M10 13a5 5 0 0 0 7.5 .5l3 -3a5 5 0 0 0 -7 -7l-1.7 1.7"/>
      <path d="M14 11a5 5 0 0 0 -7.5 -.5l-3 3a5 5 0 0 0 7 7l1.7 -1.7"/>
    </g>
  </svg>`;
}

export const CARD_TYPES = {
  notepad: {
    label: 'Notepad', icon: ICONS.notepad,
    defaultSize: { w: 260, h: 200 },
    createData: () => ({ html: '' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      const editor = el('div', 'notepad-editor', { contenteditable: 'true' });
      editor.innerHTML = card.data.html || '';
      editor.setAttribute('data-placeholder', 'Type a note…');
      editor.addEventListener('input', () => ctx.saveData(card, { html: editor.innerHTML }));
      // Pasted text arrives as plain text so other websites' fonts and colors don't sneak in.
      editor.addEventListener('paste', (e) => {
        e.preventDefault();
        document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
      });
      body.appendChild(editor);

      // Formatting bar: floats above the note while you're typing in it.
      const bar = el('div', 'format-bar');
      const addBtn = (html, title, run, cls = '') => {
        const b = el('button', 'format-btn ' + cls, { type: 'button', title });
        b.innerHTML = html;
        b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the text selection
        b.addEventListener('click', () => { editor.focus(); run(); });
        bar.appendChild(b);
      };
      const heading = (tag) => () => {
        const now = (document.queryCommandValue('formatBlock') || '').toLowerCase();
        document.execCommand('formatBlock', false, now === tag ? 'div' : tag);
      };
      addBtn('H<small>1</small>', 'Heading', heading('h2'), 'fb-h');
      addBtn('H<small>2</small>', 'Subheading', heading('h3'), 'fb-h');
      addBtn('B', 'Bold (Cmd+B)', () => document.execCommand('bold'), 'fb-b');
      addBtn('I', 'Italic (Cmd+I)', () => document.execCommand('italic'), 'fb-i');
      addBtn('&bull;', 'Bulleted list', () => document.execCommand('insertUnorderedList'), 'fb-list');

      // Link button: turns the selected text into a link (or removes the link you're in).
      // A small address box replaces the buttons because pop-up prompts aren't allowed.
      const linkInput = el('input', 'format-link-input', { type: 'text', placeholder: 'Paste a link, press Enter' });
      let savedRange = null;
      const endLinking = () => { bar.classList.remove('linking'); linkInput.value = ''; };
      const linkBtn = el('button', 'format-btn fb-link', { type: 'button', title: 'Link' });
      linkBtn.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
      linkBtn.addEventListener('mousedown', (e) => e.preventDefault());
      linkBtn.addEventListener('click', () => {
        editor.focus();
        const sel = window.getSelection();
        const inLink = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('a');
        if (inLink && editor.contains(inLink)) {
          const r = document.createRange();
          r.selectNodeContents(inLink);
          sel.removeAllRanges(); sel.addRange(r);
          document.execCommand('unlink');
          return;
        }
        savedRange = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
        bar.classList.add('linking');
        linkInput.focus();
      });
      const applyLink = () => {
        let url = linkInput.value.trim();
        endLinking();
        if (!url) { editor.focus(); return; }
        if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = (url.includes('@') && !url.includes('/') ? 'mailto:' : 'https://') + url;
        editor.focus();
        const sel = window.getSelection();
        if (savedRange) { sel.removeAllRanges(); sel.addRange(savedRange); }
        if (sel.isCollapsed) {
          const a = document.createElement('a');
          a.href = url; a.textContent = url.replace(/^(https?:\/\/|mailto:)/, '');
          document.execCommand('insertHTML', false, a.outerHTML);
        } else {
          document.execCommand('createLink', false, url);
        }
        editor.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      };
      linkInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); applyLink(); }
        else if (e.key === 'Escape') { e.preventDefault(); endLinking(); editor.focus(); }
      });
      linkInput.addEventListener('blur', () => { if (bar.classList.contains('linking')) endLinking(); });
      bar.append(linkBtn, linkInput);

      // Links open with a click when you're just reading, or Cmd/Ctrl+click while typing.
      let wasEditing = false;
      editor.addEventListener('pointerdown', () => { wasEditing = document.activeElement === editor; }, true);
      editor.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[href]');
        if (a && (e.metaKey || e.ctrlKey || !wasEditing)) {
          e.preventDefault();
          window.open(a.href, '_blank', 'noopener');
        }
      });
      body.parentElement.appendChild(bar);
    },
  },

  comment: {
    label: 'Comment', icon: ICONS.comment,
    defaultSize: { w: 220, h: 60 },
    createData: () => ({ text: '' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      const editor = el('div', 'comment-editor', { contenteditable: 'true' });
      editor.innerText = card.data.text || '';
      editor.setAttribute('data-placeholder', 'Add a comment…');

      // Comments have no resize handle — height always fits the text. Everything around
      // the text (handle strip, border, the body's own padding) is measured live rather
      // than hardcoded, so it stays right if that CSS changes. Layout sizes (offsetHeight,
      // scrollHeight) are used on purpose: getBoundingClientRect shrinks/grows with the
      // board's zoom level and would make the bubble the wrong height unless zoom is 100%.
      function fitHeight() {
        const cs = getComputedStyle(body);
        const bodyPadding = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
        const chrome = card.h - body.offsetHeight + bodyPadding;
        // +2px safety margin: without it, a sub-pixel shortfall can make the
        // browser think the content overflows by a hair, which (even with
        // scrolling off) auto-scrolls to keep the caret visible and clips the
        // top line.
        const needed = Math.max(46, Math.ceil(editor.scrollHeight + chrome) + 2);
        if (Math.abs(needed - card.h) > 1) ctx.setCardSize(card, card.w, needed);
      }

      editor.addEventListener('input', () => {
        ctx.saveData(card, { text: editor.innerText });
        fitHeight();
      });
      body.appendChild(editor);
      fitHeight();
      // Re-measure whenever the text changes size on its own, e.g. when the web font
      // finishes loading after the bubble was first measured with a fallback font
      // (different letter widths => different wrapping => wrong height).
      new ResizeObserver(fitHeight).observe(editor);
    },
  },

  checklist: {
    label: 'Checklist', icon: ICONS.checklist,
    defaultSize: { w: 240, h: 220 },
    createData: () => ({ items: [{ id: uid(), text: '', done: false }] }),
    render(card, body, ctx) {
      body.innerHTML = '';
      const list = el('div', 'checklist');
      let focusEl = null;
      card.data.items.forEach((item, idx) => {
        const row = el('div', 'checklist-item');
        const cb = el('input', 'checklist-checkbox', { type: 'checkbox' });
        cb.checked = item.done;
        cb.addEventListener('change', () => {
          item.done = cb.checked;
          ctx.saveData(card, { items: card.data.items });
        });
        const text = el('div', 'checklist-text', { contenteditable: 'true' });
        text.innerText = item.text;
        text.setAttribute('data-placeholder', 'List item…');
        text.addEventListener('input', () => {
          item.text = text.innerText;
          ctx.saveData(card, { items: card.data.items });
        });
        text.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            card.data.items.splice(idx + 1, 0, { id: uid(), text: '', done: false });
            card.data._focusIndex = idx + 1;
            ctx.saveData(card, { items: card.data.items });
            ctx.rerender(card);
          }
        });
        if (idx === card.data._focusIndex) focusEl = text;
        const del = el('button', 'checklist-del', { text: '×' });
        del.addEventListener('click', () => {
          card.data.items.splice(idx, 1);
          if (card.data.items.length === 0) card.data.items.push({ id: uid(), text: '', done: false });
          ctx.saveData(card, { items: card.data.items });
          ctx.rerender(card);
        });
        row.append(cb, text, del);
        list.appendChild(row);
      });
      delete card.data._focusIndex;
      const addBtn = el('button', 'checklist-add', { text: '+ Add item' });
      addBtn.addEventListener('click', () => {
        card.data.items.push({ id: uid(), text: '', done: false });
        card.data._focusIndex = card.data.items.length - 1;
        ctx.saveData(card, { items: card.data.items });
        ctx.rerender(card);
      });
      body.append(list, addBtn);
      if (focusEl) focusEl.focus();
    },
  },

  link: {
    label: 'Link', icon: ICONS.link,
    defaultSize: { w: 300, h: 140 },
    createData: () => ({ url: '', title: '' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      if (card.data.url && !card.data._editing) {
        if (card.w < 280 || card.h < 130) ctx.setCardSize(card, Math.max(card.w, 300), Math.max(card.h, 140));
        const site = siteName(card.data.url);
        const bg = (ctx.boardColor && ctx.boardColor()) || DEFAULT_BOARD_COLOR;
        const wrap = el('div', 'doc-card link-card');
        const badge = el('div', 'doc-badge');
        badge.innerHTML = linkBadge(bg, inkFor(bg));

        const info = el('div', 'doc-info');
        const title = el('div', 'doc-title', { contenteditable: 'true', spellcheck: 'false' });
        title.textContent = card.data.title || site;
        title.setAttribute('data-placeholder', 'Title');
        const meta = el('div', 'doc-meta', { text: shortUrl(card.data.url), title: card.data.url });
        const desc = el('div', 'doc-desc', { contenteditable: 'true' });
        desc.textContent = card.data.description || '';
        desc.setAttribute('data-placeholder', 'Add a description\u2026');
        for (const [field, key] of [[title, 'title'], [desc, 'description']]) {
          field.addEventListener('input', () => ctx.saveData(card, { [key]: field.textContent.trim() }));
          field.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); field.blur(); }
          });
          field.addEventListener('paste', (e) => {
            e.preventDefault();
            const text = (e.clipboardData || window.clipboardData).getData('text/plain').replace(/\s+/g, ' ');
            document.execCommand('insertText', false, text);
          });
        }
        title.addEventListener('blur', () => {
          if (!title.textContent.trim()) {
            title.textContent = site;
            ctx.saveData(card, { title: '' });
          }
        });

        const actions = el('div', 'doc-actions');
        const editBtn = el('button', 'link-edit', { text: 'Change link' });
        editBtn.addEventListener('click', () => {
          card.data._editing = true;
          ctx.rerender(card);
        });
        const visit = el('a', 'doc-open', { href: card.data.url, target: '_blank', rel: 'noopener noreferrer', text: 'Visit' });
        actions.append(editBtn, visit);
        info.append(title, meta, desc, actions);
        wrap.append(badge, info);
        body.appendChild(wrap);
      } else {
        const form = el('div', 'link-form');
        const urlInput = el('input', 'link-input', { placeholder: 'Paste URL\u2026', type: 'url' });
        const titleInput = el('input', 'link-input', { placeholder: 'Title (optional)' });
        urlInput.value = card.data.url || '';
        titleInput.value = card.data.title || '';
        const saveBtn = el('button', 'link-save', { text: 'Save' });
        const save = () => {
          let url = urlInput.value.trim();
          if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
          card.data._editing = false;
          ctx.saveData(card, { url, title: titleInput.value.trim() });
          ctx.rerender(card);
        };
        saveBtn.addEventListener('click', save);
        for (const input of [urlInput, titleInput]) {
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
        }
        form.append(urlInput, titleInput, saveBtn);
        body.appendChild(form);
      }
    },
  },

  table: {
    label: 'Table', icon: ICONS.table,
    defaultSize: { w: 320, h: 200 },
    createData: () => ({ rows: [['', ''], ['', '']] }),
    render(card, body, ctx) {
      body.innerHTML = '';
      const wrap = el('div', 'table-wrap');
      const table = el('table', 'card-table');
      card.data.rows.forEach((row, r) => {
        const tr = el('tr');
        row.forEach((cellVal, c) => {
          const td = el('td');
          const cell = el('div', 'table-cell', { contenteditable: 'true' });
          cell.innerText = cellVal;
          cell.addEventListener('input', () => {
            card.data.rows[r][c] = cell.innerText;
            ctx.saveData(card, { rows: card.data.rows });
          });
          td.appendChild(cell);
          tr.appendChild(td);
        });
        table.appendChild(tr);
      });
      const controls = el('div', 'table-controls');
      const addRow = el('button', '', { text: '+ Row' });
      const addCol = el('button', '', { text: '+ Col' });
      const delRow = el('button', '', { text: '− Row' });
      const delCol = el('button', '', { text: '− Col' });
      addRow.addEventListener('click', () => {
        const cols = card.data.rows[0]?.length || 1;
        card.data.rows.push(new Array(cols).fill(''));
        ctx.saveData(card, { rows: card.data.rows });
        ctx.rerender(card);
      });
      addCol.addEventListener('click', () => {
        card.data.rows.forEach((row) => row.push(''));
        ctx.saveData(card, { rows: card.data.rows });
        ctx.rerender(card);
      });
      delRow.addEventListener('click', () => {
        if (card.data.rows.length > 1) card.data.rows.pop();
        ctx.saveData(card, { rows: card.data.rows });
        ctx.rerender(card);
      });
      delCol.addEventListener('click', () => {
        if (card.data.rows[0].length > 1) card.data.rows.forEach((row) => row.pop());
        ctx.saveData(card, { rows: card.data.rows });
        ctx.rerender(card);
      });
      controls.append(addRow, addCol, delRow, delCol);
      wrap.append(table, controls);
      body.appendChild(wrap);
    },
  },

  swatch: {
    label: 'Color', icon: ICONS.swatch,
    defaultSize: { w: 76, h: 180 },
    minSize: { w: 20, h: 30 },
    createData: () => ({ color: '#adcae1', label: '', tall: true }),
    render(card, body, ctx) {
      body.innerHTML = '';
      // Swatches used to be square cards with a circle inside; make older ones tall once.
      if (!card.data.tall) {
        card.data.tall = true; // set first, so the one save below carries it
        ctx.setCardSize(card, 120, 180);
      }
      // Just the color, filling the card. To change it: the small paint button that shows
      // on hover/selection (a real color input, so it works in every browser), or
      // double-click the swatch.
      const fill = el('div', 'swatch-fill');
      const colorBtn = el('label', 'swatch-color-btn', { title: 'Change color' });
      colorBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25"/><circle cx="7.5" cy="10.5" r=".6" fill="currentColor"/><circle cx="12" cy="7.5" r=".6" fill="currentColor"/><circle cx="16.5" cy="10.5" r=".6" fill="currentColor"/></svg>';
      const picker = el('input', 'swatch-picker', { type: 'color', 'aria-label': 'Change color' });
      colorBtn.appendChild(picker);
      const label = el('div', 'swatch-label', { contenteditable: 'true', spellcheck: 'false' });
      const paint = (color) => {
        fill.style.background = color;
        label.style.color = isLightColor(color) ? 'rgba(11, 31, 63, 0.72)' : 'rgba(255, 255, 255, 0.9)';
        label.setAttribute('data-placeholder', color);
      };
      paint(card.data.color);
      picker.value = card.data.color;
      picker.addEventListener('input', () => {
        paint(picker.value);
        ctx.saveData(card, { color: picker.value });
      });
      // Listen on the card body: while a card is pressed the body holds the pointer, so
      // the double-click arrives there rather than on the color itself.
      body.addEventListener('dblclick', (e) => {
        if (e.target === label || e.target === picker) return;
        try { picker.showPicker(); } catch { picker.click(); }
      });
      // A name (or the color's code) shows only on hover or when selected.
      label.textContent = card.data.label || '';
      label.addEventListener('input', () => ctx.saveData(card, { label: label.textContent.trim() }));
      label.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); label.blur(); }
      });
      fill.append(label, colorBtn);
      body.appendChild(fill);
    },
  },

  image: {
    label: 'Image', icon: ICONS.image,
    defaultSize: { w: 260, h: 200 },
    createData: () => ({ blobId: null, filename: '' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      if (!card.data.blobId && !card.data.src) {
        body.appendChild(makeFilePicker('image/*', async (file) => {
          const blobId = uid();
          await db.putBlob(blobId, file, { filename: file.name, mimeType: file.type });
          primeBlobUrl(blobId, file);
          ctx.saveData(card, { blobId, filename: file.name });
          ctx.rerender(card);
        }));
        return;
      }
      const img = el('img', 'image-el');
      img.draggable = false;
      // Fit the card box to the image's own aspect ratio the first time it loads,
      // so there's no letterboxed "invisible frame" around it. Once fitted, the
      // resize handle (locked to this ratio) keeps it that way permanently.
      img.onload = () => {
        if (card.data.sized) return;
        const nw = img.naturalWidth, nh = img.naturalHeight;
        if (!nw || !nh) return;
        const maxDim = 340;
        const scale = Math.min(1, maxDim / Math.max(nw, nh));
        // Flag first, so the single save below carries both the size and "fitted";
        // saved separately, a lost flag would make the image re-fit on every load.
        card.data.sized = true;
        ctx.setCardSize(card, Math.round(nw * scale), Math.round(nh * scale));
      };
      if (card.data.blobId) {
        getBlobUrl(card.data.blobId).then((url) => {
          if (url) img.src = url;
        });
      } else {
        // A picture shown straight from a website (one that didn't allow saving a copy).
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => {
          body.innerHTML = '';
          body.appendChild(el('div', 'image-missing', { text: 'This picture is no longer available on its website.' }));
        };
        img.src = card.data.src;
      }
      body.appendChild(img);
    },
  },

  document: {
    label: 'Document', icon: ICONS.document,
    defaultSize: { w: 300, h: 140 },
    createData: () => ({ blobId: null, filename: '', mimeType: '' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      if (!card.data.blobId) {
        body.appendChild(makeFilePicker('*/*', async (file) => {
          const blobId = uid();
          await db.putBlob(blobId, file, { filename: file.name, mimeType: file.type });
          primeBlobUrl(blobId, file);
          ctx.saveData(card, { blobId, filename: file.name, mimeType: file.type });
          ctx.rerender(card);
        }));
        return;
      }
      // Cards made before the redesign were smaller; give them room once.
      if (card.w < 280 || card.h < 130) ctx.setCardSize(card, Math.max(card.w, 300), Math.max(card.h, 140));

      const ext = fileExt(card.data.filename, card.data.mimeType);
      const bg = (ctx.boardColor && ctx.boardColor()) || DEFAULT_BOARD_COLOR;
      const wrap = el('div', 'doc-card');
      const badge = el('div', 'doc-badge');
      badge.innerHTML = docBadge(ext, bg, inkFor(bg), docShade(bg));

      const info = el('div', 'doc-info');
      const title = el('div', 'doc-title', { contenteditable: 'true', spellcheck: 'false' });
      title.textContent = card.data.title || prettyFileName(card.data.filename);
      title.setAttribute('data-placeholder', 'Title');
      const meta = el('div', 'doc-meta', { text: docMeta(ext, card.data.pageCount) });
      const desc = el('div', 'doc-desc', { contenteditable: 'true' });
      desc.textContent = card.data.description || '';
      desc.setAttribute('data-placeholder', 'Add a description\u2026');
      for (const [field, key] of [[title, 'title'], [desc, 'description']]) {
        field.addEventListener('input', () => ctx.saveData(card, { [key]: field.textContent.trim() }));
        field.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); field.blur(); }
        });
        field.addEventListener('paste', (e) => {
          e.preventDefault();
          const text = (e.clipboardData || window.clipboardData).getData('text/plain').replace(/\s+/g, ' ');
          document.execCommand('insertText', false, text);
        });
      }
      title.addEventListener('blur', () => {
        if (!title.textContent.trim()) {
          title.textContent = prettyFileName(card.data.filename);
          ctx.saveData(card, { title: '' });
        }
      });

      const actions = el('div', 'doc-actions');
      const openBtn = el('button', 'doc-open', { text: 'Open' });
      openBtn.addEventListener('click', async () => {
        // Open the tab right away, while the click still counts as the user's own:
        // browsers block a tab opened after waiting on the network.
        const win = window.open('', '_blank');
        openBtn.disabled = true;
        openBtn.textContent = 'Opening\u2026';
        let url = null;
        try {
          url = (await db.getBlobLink(card.data.blobId)) || (await getBlobUrl(card.data.blobId));
        } catch (e) {
          url = null;
        }
        openBtn.disabled = false;
        if (!url) {
          if (win) win.close();
          openBtn.textContent = 'Couldn\u2019t open';
          setTimeout(() => { openBtn.textContent = 'Open'; }, 4000);
          return;
        }
        openBtn.textContent = 'Open';
        if (win) {
          win.opener = null;
          win.location.href = url;
        } else {
          const a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener';
          a.click();
        }
      });
      actions.appendChild(openBtn);
      info.append(title, meta, desc, actions);
      wrap.append(badge, info);
      body.appendChild(wrap);

      // Count the pages once and remember it on the card.
      if (ext === 'PDF' && card.data.pageCount == null) {
        countPdfPages(card.data.blobId).then((n) => {
          if (n == null) return;
          ctx.saveData(card, { pageCount: n });
          meta.textContent = docMeta(ext, n);
        });
      }
    },
  },

  audio: {
    label: 'Audio', icon: ICONS.audio,
    defaultSize: { w: 260, h: 100 },
    createData: () => ({ blobId: null, filename: '' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      if (!card.data.blobId) {
        body.appendChild(makeFilePicker('audio/*', async (file) => {
          const blobId = uid();
          await db.putBlob(blobId, file, { filename: file.name, mimeType: file.type });
          primeBlobUrl(blobId, file);
          ctx.saveData(card, { blobId, filename: file.name });
          ctx.rerender(card);
        }));
        return;
      }
      const wrap = el('div', 'audio-wrap');
      const name = el('div', 'audio-name', { text: card.data.filename });
      const audio = el('audio', 'audio-player', { controls: 'true' });
      getBlobUrl(card.data.blobId).then((url) => {
        if (url) audio.src = url;
      });
      wrap.append(name, audio);
      body.appendChild(wrap);
    },
  },

  video: {
    label: 'Video', icon: ICONS.video,
    defaultSize: { w: 320, h: 200 },
    createData: () => ({ url: '', embedUrl: '' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      if (!card.data.embedUrl) {
        const form = el('div', 'video-form');
        const input = el('input', 'link-input', { placeholder: 'YouTube or Vimeo URL…' });
        const saveBtn = el('button', 'link-save', { text: 'Embed' });
        const hint = el('div', 'video-hint', { text: '' });
        saveBtn.addEventListener('click', () => {
          const embedUrl = parseVideoUrl(input.value.trim());
          if (!embedUrl) {
            hint.textContent = "Couldn't recognize that URL — try a full YouTube or Vimeo link.";
            return;
          }
          ctx.saveData(card, { url: input.value.trim(), embedUrl });
          ctx.rerender(card);
        });
        form.append(input, saveBtn, hint);
        body.appendChild(form);
        return;
      }
      const iframe = el('iframe', 'video-embed', {
        src: card.data.embedUrl,
        frameborder: '0',
        allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
        allowfullscreen: 'true',
      });
      body.appendChild(iframe);
      // An iframe swallows mouse presses, so the card couldn't be grabbed over the video.
      // The shield takes those presses until the card is selected, then steps aside so
      // the next click reaches the player.
      body.appendChild(el('div', 'drag-shield'));
    },
  },

  drawing: {
    label: 'Drawing', icon: ICONS.drawing,
    defaultSize: { w: 280, h: 220 },
    createData: () => ({ strokes: [], color: '#2b2b2b' }),
    render(card, body, ctx) {
      body.innerHTML = '';
      const wrap = el('div', 'drawing-wrap');
      const toolbar = el('div', 'drawing-toolbar');
      const colorInput = el('input', 'drawing-color', { type: 'color' });
      colorInput.value = card.data.color || '#2b2b2b';
      const clearBtn = el('button', '', { text: 'Clear' });
      toolbar.append(colorInput, clearBtn);

      const canvas = el('canvas', 'drawing-canvas');
      wrap.append(toolbar, canvas);
      body.appendChild(wrap);
      // Until selected, presses over the canvas move the card; once selected they draw.
      body.appendChild(el('div', 'drag-shield'));

      const dpr = window.devicePixelRatio || 1;
      function resizeCanvas() {
        const rect = canvas.getBoundingClientRect();
        canvas.width = Math.max(1, rect.width * dpr);
        canvas.height = Math.max(1, rect.height * dpr);
        redraw();
      }
      const ctx2d = canvas.getContext('2d');
      function redraw() {
        ctx2d.setTransform(1, 0, 0, 1, 0, 0);
        ctx2d.clearRect(0, 0, canvas.width, canvas.height);
        ctx2d.scale(dpr, dpr);
        for (const stroke of card.data.strokes) {
          ctx2d.strokeStyle = stroke.color;
          ctx2d.lineWidth = stroke.width;
          ctx2d.lineCap = 'round';
          ctx2d.lineJoin = 'round';
          ctx2d.beginPath();
          stroke.points.forEach((p, i) => {
            if (i === 0) ctx2d.moveTo(p.x, p.y);
            else ctx2d.lineTo(p.x, p.y);
          });
          ctx2d.stroke();
        }
      }
      new ResizeObserver(resizeCanvas).observe(canvas);

      let drawing = false;
      let current = null;
      canvas.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        drawing = true;
        canvas.setPointerCapture(e.pointerId);
        const rect = canvas.getBoundingClientRect();
        const k = rect.width / canvas.offsetWidth || 1; // undo the board's zoom
        current = { color: colorInput.value, width: 2.5, points: [{ x: (e.clientX - rect.left) / k, y: (e.clientY - rect.top) / k }] };
        card.data.strokes.push(current);
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!drawing) return;
        e.stopPropagation();
        const rect = canvas.getBoundingClientRect();
        const k = rect.width / canvas.offsetWidth || 1;
        current.points.push({ x: (e.clientX - rect.left) / k, y: (e.clientY - rect.top) / k });
        redraw();
      });
      const finish = () => {
        if (!drawing) return;
        drawing = false;
        ctx.saveData(card, { strokes: card.data.strokes, color: colorInput.value });
      };
      canvas.addEventListener('pointerup', finish);
      canvas.addEventListener('pointerleave', finish);
      clearBtn.addEventListener('click', () => {
        card.data.strokes = [];
        redraw();
        ctx.saveData(card, { strokes: [], color: colorInput.value });
      });
    },
  },
};

function makeFilePicker(accept, onFile) {
  const wrap = el('div', 'file-picker');
  const input = el('input', '', { type: 'file', accept });
  input.addEventListener('change', () => {
    if (input.files[0]) onFile(input.files[0]);
  });
  const label = el('div', 'file-picker-label', { text: 'Click to upload' });
  wrap.append(label, input);
  return wrap;
}
