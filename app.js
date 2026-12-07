import { db, auth, uid, onSaveError } from './db.js?v=20261207c';
import { CARD_TYPES, revokeBlobUrl, primeBlobUrl, parseVideoUrl } from './cardTypes.js?v=20261207c';
import { BOARD_ICONS, BOARD_COLORS, DEFAULT_BOARD_COLOR, DEFAULT_BOARD_ICON, inkFor, boardIconSvg } from './icons.js?v=20261207c';

const LAST_BOARD_KEY = 'midwife-board:lastBoardId';
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const els = {
  boardList: document.getElementById('board-list'),
  newBoardBtn: document.getElementById('new-board-btn'),
  logoutBtn: document.getElementById('logout-btn'),
  boardName: document.getElementById('board-name'),
  boardTile: document.getElementById('board-tile'),
  toolbar: document.getElementById('toolbar'),
  viewport: document.getElementById('canvas-viewport'),
  world: document.getElementById('world'),
  zoomLevel: document.getElementById('zoom-level'),
  zoomIn: document.getElementById('zoom-in'),
  zoomOut: document.getElementById('zoom-out'),
  zoomReset: document.getElementById('zoom-reset'),
  undoBtn: document.getElementById('undo-btn'),
  redoBtn: document.getElementById('redo-btn'),
  loginScreen: document.getElementById('login-screen'),
  loginForm: document.getElementById('login-form'),
  loginEmail: document.getElementById('login-email'),
  loginPassword: document.getElementById('login-password'),
  loginError: document.getElementById('login-error'),
  appRoot: document.getElementById('app'),
};

let boards = [];
let currentBoard = null;
let cards = new Map(); // id -> card object
let cardEls = new Map(); // id -> DOM element
let maxZ = 1;
let view = { x: 0, y: 0, scale: 1 };

const WORLD_SIZE = 12000;
const WORLD_CENTER = 3000; // where an empty board starts (existing cards live around here)
// Breathing room kept around the cards, in board units: a little above and to the
// left, more to the right and below (where new things usually go).
const MARGIN_START = 40;
const MARGIN_END = 240;

function defaultView() {
  const rect = els.viewport.getBoundingClientRect();
  return {
    x: rect.width / 2 - WORLD_CENTER,
    y: rect.height / 2 - WORLD_CENTER,
    scale: 1,
  };
}

// The board only reaches as far as its cards plus a margin, so scrolling can never
// leave the cards out of sight. Moving a card toward an edge makes the board bigger.
function contentBounds() {
  let b = null;
  for (const c of cards.values()) {
    const x1 = c.x + c.w, y1 = c.y + c.h;
    if (!b) b = { x0: c.x, y0: c.y, x1, y1 };
    else {
      b.x0 = Math.min(b.x0, c.x); b.y0 = Math.min(b.y0, c.y);
      b.x1 = Math.max(b.x1, x1); b.y1 = Math.max(b.y1, y1);
    }
  }
  return b;
}
function clampAxis(v, a0, a1, s, size) {
  // Board bigger than the screen: no gap past its edges. Smaller: it stays fully on screen.
  const lo = Math.min(size - a1 * s, -a0 * s);
  const hi = Math.max(size - a1 * s, -a0 * s);
  return Math.min(hi, Math.max(lo, v));
}
function clampView() {
  const rect = els.viewport.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const s = view.scale;
  const b = contentBounds();
  if (!b) {
    view.x = rect.width / 2 - WORLD_CENTER * s;
    view.y = rect.height / 2 - WORLD_CENTER * s;
    return;
  }
  view.x = clampAxis(view.x, b.x0 - MARGIN_START, b.x1 + MARGIN_END, s, rect.width);
  view.y = clampAxis(view.y, b.y0 - MARGIN_START, b.y1 + MARGIN_END, s, rect.height);
}
// Centered on the cards at 100%, or zoomed out just enough to show them all.
function centeredView() {
  const rect = els.viewport.getBoundingClientRect();
  const b = contentBounds();
  const cx = b ? (b.x0 + b.x1) / 2 : WORLD_CENTER;
  const cy = b ? (b.y0 + b.y1) / 2 : WORLD_CENTER;
  let scale = 1;
  if (b) {
    const pad = 60;
    scale = Math.min(1, (rect.width - pad * 2) / (b.x1 - b.x0), (rect.height - pad * 2) / (b.y1 - b.y0));
    scale = Math.max(0.2, scale);
  }
  return { x: rect.width / 2 - cx * scale, y: rect.height / 2 - cy * scale, scale };
}

function applyView({ clamp = true } = {}) {
  if (clamp) clampView();
  // The dot grid is drawn on the viewport (so it covers cards placed anywhere, even at
  // negative positions) and moves with the board.
  const grid = 28 * view.scale;
  els.viewport.style.backgroundSize = `${grid}px ${grid}px`;
  els.viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
  els.world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  els.zoomLevel.textContent = Math.round(view.scale * 100) + '%';
}

function screenToWorld(sx, sy) {
  return { x: (sx - view.x) / view.scale, y: (sy - view.y) / view.scale };
}

// ---------- Init ----------

let initStarted = false;
async function init() {
  if (initStarted) return;
  initStarted = true;
  boards = await db.getAllBoards();
  if (boards.length === 0) {
    const board = { id: uid(), name: 'My First Board', createdAt: Date.now(), view: null, parentId: null, color: DEFAULT_BOARD_COLOR, icon: DEFAULT_BOARD_ICON };
    await db.putBoard(board);
    boards.push(board);
  }
  boards.sort((a, b) => a.createdAt - b.createdAt);
  normalizeParents();

  const lastId = localStorage.getItem(LAST_BOARD_KEY);
  const initial = boards.find((b) => b.id === lastId) || boards[0];

  renderSidebar();
  buildToolbar();
  wireGlobalEvents();
  await loadBoard(initial.id);
}

// ---------- Confirm-click helper (replaces window.confirm, which browser
// automation/some environments silently auto-dismiss, and which blocks the UI) ----------

function confirmClick(button, label, onConfirm) {
  let confirming = false;
  let revertTimer = null;
  const originalText = button.textContent;
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!confirming) {
      confirming = true;
      button.textContent = label;
      button.classList.add('confirming');
      revertTimer = setTimeout(() => {
        confirming = false;
        button.textContent = originalText;
        button.classList.remove('confirming');
      }, 2500);
      return;
    }
    clearTimeout(revertTimer);
    confirming = false;
    button.textContent = originalText;
    button.classList.remove('confirming');
    onConfirm();
  });
}

// ---------- Sidebar ----------

// Boards form a two-level tree: top-level boards, and sub-boards inside them. `boards` is
// kept in tree order (a board followed by its sub-boards) and that order is saved in the
// createdAt timestamps, so there's no separate "order" column to maintain.
// The sidebar shows each board as a colored icon tile (name on hover); sub-boards are
// smaller tiles under their parent and are always shown.
const collapsed = new Set();
function saveCollapsed() {}
// Sub-boards are switched off: every board is a top-level tile of the same size.
const subBoardsOn = () => false;
const kidsOf = (id) => boards.filter((b) => b.parentId === id);

// A sub-board only counts if its parent exists and is itself top-level.
function normalizeParents() {
  for (const b of boards) {
    const parent = b.parentId && boards.find((p) => p.id === b.parentId);
    if (!subBoardsOn() || !parent || parent.parentId) b.parentId = null;
  }
}

function paintTile(tile, board, size) {
  const bg = board.color || DEFAULT_BOARD_COLOR;
  tile.style.background = bg;
  tile.style.color = inkFor(bg);
  tile.innerHTML = boardIconSvg(board.icon, size);
}

function renderSidebar() {
  els.boardList.innerHTML = '';
  const drawRow = (board, isSub) => {
    const item = document.createElement('div');
    item.className = 'board-item' + (isSub ? ' sub' : '') + (currentBoard && board.id === currentBoard.id ? ' active' : '');
    item.dataset.id = board.id;
    item.setAttribute('role', 'button');
    item.setAttribute('aria-label', board.name);
    item.tabIndex = 0;

    const tile = document.createElement('div');
    tile.className = 'board-tile';
    paintTile(tile, board, 28);
    item.appendChild(tile);

    item.addEventListener('click', () => {
      if (!boardDragJustEnded) loadBoard(board.id);
    });
    item.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') loadBoard(board.id);
    });
    item.addEventListener('pointerdown', (e) => startBoardDrag(e, item));
    els.boardList.appendChild(item);
  };
  for (const board of boards.filter((b) => !b.parentId)) {
    drawRow(board, false);
    kidsOf(board.id).forEach((kid) => drawRow(kid, true));
  }
  updateHeaderTile();
}

function updateHeaderTile() {
  if (!currentBoard) return;
  paintTile(els.boardTile, currentBoard, 24);
}

// Open the parents of a board so it's visible in the sidebar.
function revealBoard() {}

// ---------- Board name tooltip ----------

const boardTip = document.createElement('div');
boardTip.id = 'board-tip';
document.body.appendChild(boardTip);
function showBoardTip(item) {
  const board = boards.find((b) => b.id === item.dataset.id);
  if (!board || els.boardList.classList.contains('reordering') || boardMenu.isConnected) return;
  const rc = item.querySelector('.board-tile').getBoundingClientRect();
  boardTip.textContent = board.name;
  boardTip.style.top = rc.top + rc.height / 2 + 'px';
  boardTip.style.left = rc.right + 10 + 'px';
  boardTip.classList.add('show');
}
function hideBoardTip() {
  boardTip.classList.remove('show');
}
els.boardList.addEventListener('pointerover', (e) => {
  const item = e.target.closest('.board-item');
  if (item && e.pointerType === 'mouse') showBoardTip(item);
});
els.boardList.addEventListener('pointerout', (e) => {
  const item = e.target.closest('.board-item');
  if (item && !item.contains(e.relatedTarget)) hideBoardTip();
});
els.boardList.addEventListener('scroll', hideBoardTip);
for (const btn of [els.newBoardBtn, els.logoutBtn]) {
  btn.addEventListener('pointerover', () => {
    const rc = btn.getBoundingClientRect();
    boardTip.textContent = btn.getAttribute('aria-label');
    boardTip.style.top = rc.top + rc.height / 2 + 'px';
    boardTip.style.left = rc.right + 10 + 'px';
    boardTip.classList.add('show');
  });
  btn.addEventListener('pointerout', hideBoardTip);
}

// ---------- Board settings (name, color, icon, sub-board, delete) ----------

const boardMenu = document.createElement('div');
boardMenu.id = 'board-menu';
let boardMenuFor = null;
let styleSaveTimer = null;

function saveBoardStyle(board) {
  clearTimeout(styleSaveTimer);
  styleSaveTimer = setTimeout(() => {
    db.putBoard(board).catch((err) => showToast("Couldn't save that change: " + (err.message || err)));
  }, 250);
}

function closeBoardMenu() {
  if (!boardMenu.isConnected) return;
  const nameInput = boardMenu.querySelector('.board-menu-name');
  if (nameInput) commitBoardName(boardMenuFor, nameInput.value);
  boardMenu.remove();
  boardMenuFor = null;
}

function commitBoardName(board, value) {
  const name = (value || '').trim();
  if (!board || !name || name === board.name) return;
  board.name = name;
  if (currentBoard && currentBoard.id === board.id) els.boardName.textContent = name;
  renderSidebar();
  db.putBoard(board).catch((err) => showToast("Couldn't rename that board: " + (err.message || err)));
}

function openBoardMenu(board, anchorEl, { focusName = false } = {}) {
  closeBoardMenu();
  hideBoardTip();
  boardMenuFor = board;
  boardMenu.innerHTML = '';

  const label = (text) => {
    const l = document.createElement('div');
    l.className = 'board-menu-label';
    l.textContent = text;
    return l;
  };

  const nameInput = document.createElement('input');
  nameInput.className = 'board-menu-name';
  nameInput.value = board.name;
  nameInput.maxLength = 80;
  nameInput.setAttribute('aria-label', 'Board name');
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitBoardName(board, nameInput.value); nameInput.blur(); }
  });
  nameInput.addEventListener('blur', () => commitBoardName(board, nameInput.value));

  const swatches = document.createElement('div');
  swatches.className = 'board-menu-swatches';
  for (const c of BOARD_COLORS) {
    const s = document.createElement('button');
    s.type = 'button';
    s.className = 'board-menu-swatch' + ((board.color || DEFAULT_BOARD_COLOR) === c.bg ? ' on' : '');
    s.style.background = c.bg;
    s.setAttribute('aria-label', 'Color ' + c.bg);
    s.addEventListener('click', () => {
      board.color = c.bg;
      swatches.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
      s.classList.add('on');
      renderSidebar();
      // Document and link cards on this board take its color.
      if (currentBoard && currentBoard.id === board.id) {
        for (const c of cards.values()) if (c.type === 'document' || (c.type === 'link' && !c.data._editing)) ctx.rerender(c);
      }
      saveBoardStyle(board);
    });
    swatches.appendChild(s);
  }

  const iconGrid = document.createElement('div');
  iconGrid.className = 'board-menu-icons';
  for (const name of Object.keys(BOARD_ICONS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'board-menu-icon' + ((board.icon || DEFAULT_BOARD_ICON) === name ? ' on' : '');
    b.innerHTML = boardIconSvg(name, 24);
    b.setAttribute('aria-label', 'Icon ' + name.replace(/-/g, ' '));
    b.addEventListener('click', () => {
      board.icon = name;
      iconGrid.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      renderSidebar();
      saveBoardStyle(board);
    });
    iconGrid.appendChild(b);
  }

  const actions = document.createElement('div');
  actions.className = 'board-menu-actions';
  if (!board.parentId && subBoardsOn()) {
    const addSub = document.createElement('button');
    addSub.type = 'button';
    addSub.className = 'board-menu-btn';
    addSub.textContent = 'Add sub-board';
    addSub.addEventListener('click', () => {
      commitBoardName(board, nameInput.value);
      closeBoardMenu();
      addBoard(board);
    });
    actions.appendChild(addSub);
  }
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'board-menu-btn danger';
  del.textContent = 'Delete board';
  del.title = kidsOf(board.id).length ? 'Its sub-boards are kept' : '';
  confirmClick(del, 'Click again to delete', () => {
    boardMenu.remove();
    boardMenuFor = null;
    deleteBoard(board);
  });
  actions.appendChild(del);

  boardMenu.append(label('Name'), nameInput, label('Color'), swatches, label('Icon'), iconGrid, actions);
  document.body.appendChild(boardMenu);

  // Place it beside the tile, kept on screen.
  const rc = anchorEl.getBoundingClientRect();
  const mh = boardMenu.offsetHeight;
  const mw = boardMenu.offsetWidth;
  const top = Math.max(8, Math.min(rc.top - 8, window.innerHeight - mh - 8));
  const sidebarRight = document.getElementById('sidebar').getBoundingClientRect().right;
  const left = Math.min(Math.max(rc.right + 12, sidebarRight + 10), window.innerWidth - mw - 8);
  boardMenu.style.top = top + 'px';
  boardMenu.style.left = left + 'px';
  if (focusName) {
    nameInput.focus();
    nameInput.select();
  }
}

document.addEventListener('pointerdown', (e) => {
  if (!boardMenu.isConnected) return;
  if (boardMenu.contains(e.target) || e.target.closest('#board-tile')) return;
  closeBoardMenu();
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && boardMenu.isConnected) closeBoardMenu();
});

// Double-click (or right-click) a tile to change its name, color or icon. Delegated,
// because clicking a board re-draws the list between the two clicks of a double-click.
function boardMenuFromEvent(e) {
  const item = e.target.closest('.board-item');
  if (!item) return;
  const board = boards.find((b) => b.id === item.dataset.id);
  if (!board) return;
  e.preventDefault();
  const fresh = els.boardList.querySelector(`.board-item[data-id="${board.id}"] .board-tile`);
  openBoardMenu(board, fresh || item);
}
els.boardList.addEventListener('dblclick', boardMenuFromEvent);
els.boardList.addEventListener('contextmenu', boardMenuFromEvent);
// The tile next to the board's title opens the same settings (handy on a phone).
els.boardTile.addEventListener('click', () => {
  if (!currentBoard) return;
  if (boardMenu.isConnected && boardMenuFor === currentBoard) { closeBoardMenu(); return; }
  openBoardMenu(currentBoard, els.boardTile);
});

// New boards (or sub-boards) start as "New board" and open their settings with the
// name selected, ready to type over.
async function addBoard(parent = null) {
  const board = {
    id: uid(),
    name: parent ? 'New sub-board' : 'New board',
    createdAt: Date.now(),
    view: null,
    parentId: parent ? parent.id : null,
    color: parent ? parent.color : DEFAULT_BOARD_COLOR,
    icon: DEFAULT_BOARD_ICON,
  };
  if (parent) {
    // Keep tree order: put it after the parent's last sub-board.
    const group = [parent, ...kidsOf(parent.id)];
    boards.splice(boards.indexOf(group[group.length - 1]) + 1, 0, board);
  } else {
    boards.push(board);
  }
  try {
    await db.putBoard(board);
    if (parent) await saveBoardOrder();
  } catch (err) {
    boards = boards.filter((b) => b !== board);
    renderSidebar();
    showToast("Couldn't create that board: " + (err.message || err));
    return;
  }
  await loadBoard(board.id);
  const tile = els.boardList.querySelector(`.board-item[data-id="${board.id}"] .board-tile`);
  if (tile) {
    tile.scrollIntoView({ block: 'nearest' });
    openBoardMenu(board, tile, { focusName: true });
  }
}

// ---------- Reorder & rename boards ----------

// Re-spaces the timestamps to match the current tree order. Only rows that actually
// changed (order or parent) are written.
async function saveBoardOrder(...alsoChanged) {
  const base = Math.min(...boards.map((b) => b.createdAt));
  const changed = new Set(alsoChanged);
  boards.forEach((b, i) => {
    const t = base + i * 1000;
    if (b.createdAt !== t) {
      b.createdAt = t;
      changed.add(b);
    }
  });
  try {
    await Promise.all([...changed].map((b) => db.putBoard(b)));
  } catch (err) {
    showToast("Couldn't save the new board order: " + (err.message || err));
  }
}

// Works out where a dragged board would land for a pointer at (x, y), or null.
// Result: {type: 'before'|'after'|'afterGroup'|'into', ref: board}
function computeDrop(dragged, groupRows, x, y) {
  const canNest = subBoardsOn() && kidsOf(dragged.id).length === 0;
  const rows = [...els.boardList.querySelectorAll('.board-item')].filter((r) => !groupRows.includes(r));
  if (!rows.length) return null;
  const boardOf = (row) => boards.find((b) => b.id === row.dataset.id);
  const first = rows[0].getBoundingClientRect();
  if (y < first.top) return { type: 'before', ref: boardOf(rows[0]), row: rows[0] };
  let row = rows.find((r) => { const rc = r.getBoundingClientRect(); return y >= rc.top && y < rc.bottom; });
  let atEnd = false;
  if (!row) { row = rows[rows.length - 1]; atEnd = true; }
  const rc = row.getBoundingClientRect();
  const frac = atEnd ? 1 : (y - rc.top) / rc.height;
  const target = boardOf(row);
  const kids = kidsOf(target.id).filter((k) => !groupRows.some((g) => g.dataset.id === k.id));
  const isLastKid = target.parentId && kidsOf(target.parentId).filter((k) => k.id !== dragged.id).pop() === target;

  if (!target.parentId) {
    if (!canNest) return frac < 0.5 ? { type: 'before', ref: target, row } : { type: 'afterGroup', ref: target, row };
    if (frac < 0.3) return { type: 'before', ref: target, row };
    if (frac <= 0.7 || (kids.length && !collapsed.has(target.id))) return { type: 'into', ref: target, row };
    return { type: 'afterGroup', ref: target, row };
  }
  const parent = boards.find((b) => b.id === target.parentId);
  if (!canNest) return { type: 'afterGroup', ref: parent, row };
  if (frac < 0.5) return { type: 'before', ref: target, row };
  if (isLastKid && x < rc.left + 30) return { type: 'afterGroup', ref: parent, row };
  return { type: 'after', ref: target, row };
}

function applyDrop(dragged, drop) {
  const own = kidsOf(dragged.id);
  const rest = boards.filter((b) => b !== dragged && !own.includes(b));
  const tops = rest.filter((b) => !b.parentId);
  const kids = new Map(tops.map((t) => [t.id, rest.filter((b) => b.parentId === t.id)]));
  const insert = (list, ref, offset) => list.splice(list.indexOf(ref) + offset, 0, dragged);
  const { type, ref } = drop;
  if (type === 'into') {
    dragged.parentId = ref.id;
    kids.get(ref.id).push(dragged);
    if (collapsed.delete(ref.id)) saveCollapsed();
  } else if ((type === 'before' || type === 'after') && ref.parentId) {
    dragged.parentId = ref.parentId;
    insert(kids.get(ref.parentId), ref, type === 'before' ? 0 : 1);
  } else {
    dragged.parentId = null;
    insert(tops, ref, type === 'before' ? 0 : 1);
  }
  kids.set(dragged.id, own);
  return tops.flatMap((t) => [t, ...(kids.get(t.id) || [])]);
}

// Press and drag a board to reorder it, drop it onto another board to nest it as a
// sub-board, or drag a sub-board out to the left to make it top-level again.
// A plain click still opens the board.
let boardDragJustEnded = false;
function startBoardDrag(e, item) {
  if (!isPrimaryPress(e) || e.target.closest('.board-item-del, .board-item-add, .board-item-toggle, .board-rename-input')) return;
  const dragged = boards.find((b) => b.id === item.dataset.id);
  if (!dragged) return;
  const startY = e.clientY;
  let dragging = false;
  let drop = null;
  let groupRows = [item];
  let line = null;

  const clearHints = () => {
    if (line) { line.remove(); line = null; }
    els.boardList.querySelectorAll('.drop-into').forEach((r) => r.classList.remove('drop-into'));
  };
  const showHint = () => {
    clearHints();
    if (!drop) return;
    if (drop.type === 'into') { drop.row.classList.add('drop-into'); return; }
    const listRect = els.boardList.getBoundingClientRect();
    const rows = [...els.boardList.querySelectorAll('.board-item')].filter((r) => !groupRows.includes(r));
    let refRow = drop.row;
    let atTop = drop.type === 'before';
    let indent = drop.ref.parentId ? 20 : 6;
    if (drop.type === 'afterGroup') {
      const ids = new Set([drop.ref.id, ...kidsOf(drop.ref.id).map((k) => k.id)]);
      refRow = rows.filter((r) => ids.has(r.dataset.id)).pop() || drop.row;
      indent = 6;
    }
    const rc = refRow.getBoundingClientRect();
    line = document.createElement('div');
    line.className = 'drop-line';
    line.style.top = (atTop ? rc.top : rc.bottom) - listRect.top + els.boardList.scrollTop + 'px';
    line.style.left = indent + 'px';
    els.boardList.appendChild(line);
  };

  trackDrag(e, item, {
    capture: false,
    onMove(ev) {
      const dy = ev.clientY - startY;
      if (!dragging) {
        if (Math.abs(dy) < DRAG_THRESHOLD) return;
        dragging = true;
        hideBoardTip();
        closeBoardMenu();
        // A board being moved takes its sub-boards with it; tuck them away while dragging.
        const ownIds = new Set(kidsOf(dragged.id).map((k) => k.id));
        els.boardList.querySelectorAll('.board-item').forEach((r) => {
          if (ownIds.has(r.dataset.id)) { groupRows.push(r); r.style.display = 'none'; }
        });
        item.classList.add('dragging');
        els.boardList.classList.add('reordering');
      }
      item.style.transform = `translateY(${dy}px)`;
      drop = computeDrop(dragged, groupRows, ev.clientX, ev.clientY);
      showHint();
    },
    onEnd() {
      clearHints();
      els.boardList.classList.remove('reordering');
      if (!dragging) return;
      boardDragJustEnded = true; // swallow the click that follows the release
      setTimeout(() => { boardDragJustEnded = false; }, 150);
      if (drop) {
        const before = boards.map((b) => b.id + ':' + b.parentId).join();
        const next = applyDrop(dragged, drop);
        const after = next.map((b) => b.id + ':' + b.parentId).join();
        if (before !== after) {
          boards = next;
          saveBoardOrder(dragged);
        }
      }
      renderSidebar();
    },
  });
}

els.newBoardBtn.addEventListener('click', () => addBoard());

async function deleteBoard(board) {
  const boardCards = await db.getCardsByBoard(board.id);
  for (const card of boardCards) {
    await cleanupCardBlobs(card);
    await db.deleteCard(card.id);
  }
  // Sub-boards are kept and become top-level boards.
  const orphans = kidsOf(board.id);
  orphans.forEach((k) => { k.parentId = null; });
  await Promise.all(orphans.map((k) => db.putBoard(k)));
  await db.deleteBoard(board.id);
  boards = boards.filter((b) => b.id !== board.id);
  collapsed.delete(board.id);
  if (currentBoard && currentBoard.id === board.id) {
    if (boards.length > 0) {
      await loadBoard(boards.find((b) => !b.parentId).id);
    } else {
      const fresh = { id: uid(), name: 'My First Board', createdAt: Date.now(), view: null, parentId: null, color: DEFAULT_BOARD_COLOR, icon: DEFAULT_BOARD_ICON };
      await db.putBoard(fresh);
      boards.push(fresh);
      await loadBoard(fresh.id);
    }
  }
  renderSidebar();
}

els.boardName.addEventListener('blur', async () => {
  if (!currentBoard) return;
  const name = els.boardName.textContent.trim() || 'Untitled board';
  currentBoard.name = name;
  els.boardName.textContent = name;
  await db.putBoard(currentBoard);
  renderSidebar();
});
els.boardName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    els.boardName.blur();
  }
});

// ---------- Board loading ----------

// Loading a board is a network round-trip, so a second call can start before the
// first finishes (clicking the open board twice, or hopping between boards). Without
// the checks below, both loads would draw the board's cards: every card shown twice,
// stacked exactly on top of each other, each copy saving over the other's size and
// position, so images seem to resize and move by themselves.
let loadSeq = 0;
async function loadBoard(boardId) {
  const target = boards.find((b) => b.id === boardId);
  if (!target) return;
  if (currentBoard && currentBoard.id === boardId) return; // already showing (or loading) it

  const seq = ++loadSeq;
  selectedIds.clear();
  selectedCardId = null;
  els.world.classList.remove('multi-select');
  currentBoard = target;
  revealBoard(target);
  localStorage.setItem(LAST_BOARD_KEY, boardId);

  els.boardName.textContent = target.name;
  els.world.innerHTML = '';
  cards.clear();
  cardEls.clear();
  maxZ = 1;
  view = target.view || defaultView();
  applyView({ clamp: false });
  renderSidebar();

  let boardCards;
  try {
    boardCards = await db.getCardsByBoard(boardId);
  } catch (err) {
    if (seq === loadSeq) {
      currentBoard = null; // so clicking the board again retries
      renderSidebar();
      showToast("Couldn't load that board: " + (err.message || err));
    }
    return;
  }
  if (seq !== loadSeq) return; // the user moved on to another board while this loaded

  for (const card of boardCards) {
    cards.set(card.id, card);
    maxZ = Math.max(maxZ, card.zIndex || 1);
  }
  for (const card of cards.values()) {
    renderCard(card);
  }
  view = target.view ? { ...target.view } : centeredView();
  applyView();
  updateUndoButtons();
}

// ---------- Toolbar ----------

// Thin dividers after these types group the icons: text/notes | data/media | rich media.
const TOOLBAR_DIVIDE_AFTER = new Set(['link', 'document']);

function buildToolbar() {
  els.toolbar.innerHTML = '';
  for (const [type, def] of Object.entries(CARD_TYPES)) {
    const btn = document.createElement('button');
    btn.className = 'tool-btn';
    btn.innerHTML = def.icon;
    btn.title = def.label;
    btn.setAttribute('aria-label', 'Add ' + def.label.toLowerCase());
    btn.addEventListener('click', () => {
      // End editing wherever it is, right now: some browsers don't move focus when a
      // button is clicked, and typing would otherwise still go to the old card.
      const active = document.activeElement;
      if (active && isEditingField(active)) active.blur();
      addCard(type, { edit: true });
    });
    els.toolbar.appendChild(btn);
    if (TOOLBAR_DIVIDE_AFTER.has(type)) {
      const divider = document.createElement('span');
      divider.className = 'tool-divider';
      els.toolbar.appendChild(divider);
    }
  }
}

// opts.center (world coords) places the card exactly there (used for file drops);
// omitted, it centers on the current viewport with a small random jitter so
// repeated toolbar clicks don't stack perfectly on top of each other.
// opts.data merges over the type's default data (used to pre-fill a dropped file).
// opts.size overrides the type's default {w, h} (used to fit pasted text).
const CARDS_TYPED_INTO = new Set(['notepad', 'comment', 'checklist', 'table']);
async function addCard(type, opts = {}) {
  if (!currentBoard) return;
  const def = CARD_TYPES[type];
  const size = opts.size || def.defaultSize;
  let center = opts.center;
  let jitter = 0;
  if (!center) {
    const rect = els.viewport.getBoundingClientRect();
    center = screenToWorld(rect.width / 2, rect.height / 2);
    jitter = 40;
  }
  const card = {
    id: uid(),
    boardId: currentBoard.id,
    type,
    x: center.x - size.w / 2 + (Math.random() * jitter - jitter / 2),
    y: center.y - size.h / 2 + (Math.random() * jitter - jitter / 2),
    w: size.w,
    h: size.h,
    zIndex: ++maxZ,
    data: { ...def.createData(), ...(opts.data || {}) },
    createdAt: Date.now(),
  };
  // Show it (and, for text cards, put the cursor in it) straight away, then save in the
  // background. Waiting for the save first meant anything typed in that gap went to
  // whatever card had the cursor before. Saves for a card are ordered, so this is safe.
  cards.set(card.id, card);
  renderCard(card);
  if (!opts.quiet) selectCard(card);
  if (opts.edit && CARDS_TYPED_INTO.has(type)) {
    const field = cardEls.get(card.id)?.querySelector('[contenteditable]');
    if (field) field.focus();
  }
  try {
    await db.putCard(card);
  } catch (err) {
    const el = cardEls.get(card.id);
    if (el) el.remove();
    cards.delete(card.id);
    cardEls.delete(card.id);
    deselect(card.id);
    showToast("Couldn't add that: " + (err.message || err));
    return null;
  }
  if (!opts.quiet) record({ type: 'add', card });
  return card;
}

// ---------- Images dragged from websites ----------

// The best picture in dragged web content: the largest size offered in srcset, else src.
function imageFromHtml(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html'); // parsed only, never run
  const img = doc.querySelector('img');
  if (!img) return '';
  let best = img.getAttribute('src') || '';
  let bestW = 0;
  for (const part of (img.getAttribute('srcset') || '').split(',')) {
    const [u, d] = part.trim().split(/\s+/);
    const w = d && d.endsWith('w') ? parseFloat(d) : d && d.endsWith('x') ? parseFloat(d) * 1000 : 1;
    if (u && w > bestW) { best = u; bestW = w; }
  }
  try { return new URL(best, img.baseURI === 'about:blank' ? undefined : img.baseURI).href; } catch { return /^(https?:|data:image)/i.test(best) ? best : ''; }
}

function looksLikeImage(url) {
  return /^data:image\//i.test(url) || /^https?:\/\/\S+\.(jpe?g|png|gif|webp|avif|svg)(\?\S*)?$/i.test(url);
}

function fileNameFromUrl(url, type) {
  if (/^data:/i.test(url)) return 'image.' + ((type || '').split('/')[1] || 'png');
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    if (/\.[a-z0-9]{2,5}$/i.test(last)) return last;
    return (last || 'image') + '.' + ((type || 'image/jpeg').split('/')[1] || 'jpg');
  } catch { return 'image.jpg'; }
}

// Save a copy of the picture to the board when the website allows it; otherwise show it
// straight from the website.
async function addWebImage(url, point) {
  let blob = null;
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (res.ok) {
      const b = await res.blob();
      if (b.type.startsWith('image/')) blob = b;
    }
  } catch { blob = null; }
  if (blob) {
    const file = new File([blob], fileNameFromUrl(url, blob.type), { type: blob.type });
    await addFileCard(file, point);
    return;
  }
  await addCard('image', { center: point, data: { blobId: null, src: url, filename: fileNameFromUrl(url) } });
  showToast('Added from the website. That site doesn\u2019t allow saving a copy, so it loads from there.');
}

// Any file becomes the matching card: images -> image, audio -> audio player,
// everything else (PDFs, docs, ...) -> document.
async function addFileCard(file, point) {
  const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('audio/') ? 'audio' : 'document';
  const filename = file.name || (kind === 'image' ? 'pasted-image.png' : 'pasted-file');
  const blobId = uid();
  await db.putBlob(blobId, file, { filename, mimeType: file.type });
  primeBlobUrl(blobId, file);
  const data = kind === 'document' ? { blobId, filename, mimeType: file.type } : { blobId, filename };
  await addCard(kind, { center: point, data });
}

// ---------- Paste ----------

const escapeHtml = (str) => str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function showToast(message, action) {
  let toast = document.getElementById('toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.toggle('has-action', !!action);
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      toast.classList.remove('show');
      action.onClick();
    });
    toast.appendChild(btn);
  }
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), action ? 8000 : 4500);
}

// Pasted text becomes a video card (YouTube/Vimeo link), a link card (any other
// URL), or a notepad. It's always escaped, never inserted as HTML, so pasting
// from a web page can't inject markup into a note.
function cardForText(text) {
  const t = text.trim();
  if (/^(https?:\/\/|www\.)\S+$/i.test(t)) {
    const url = /^https?:/i.test(t) ? t : 'https://' + t;
    const embedUrl = parseVideoUrl(url);
    if (embedUrl) return { type: 'video', data: { url, embedUrl } };
    return { type: 'link', data: { url, title: '' } };
  }
  const lines = t.split(/\r?\n/).reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 36)), 0);
  const h = Math.min(440, Math.max(110, Math.round(lines * 19.5 + 52)));
  return { type: 'notepad', data: { html: escapeHtml(t).replace(/\r?\n/g, '<br>') }, size: { w: 280, h } };
}

// Paste where the cursor is if it's over the board, otherwise mid-screen. Pasting
// again without moving the mouse steps each new card down-right, so they don't
// pile up exactly on top of each other.
let lastPointer = null;
let lastPaste = null;
function pastePoint() {
  const rect = els.viewport.getBoundingClientRect();
  const p = lastPointer;
  const overBoard = p && p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom;
  const base = overBoard
    ? screenToWorld(p.x - rect.left, p.y - rect.top)
    : screenToWorld(rect.width / 2, rect.height / 2);
  if (lastPaste && Math.hypot(base.x - lastPaste.base.x, base.y - lastPaste.base.y) < 8) {
    lastPaste.count += 1;
  } else {
    lastPaste = { base, count: 0 };
  }
  return { x: base.x + lastPaste.count * 30, y: base.y + lastPaste.count * 30 };
}

async function addFromClipboard(files, text) {
  let point = pastePoint();
  const nudge = () => { point = { x: point.x + 30, y: point.y + 30 }; };
  if (files.length) {
    for (const file of files) {
      await addFileCard(file, point);
      nudge();
    }
    lastPaste.count += files.length - 1;
    return;
  }
  const { type, data, size } = cardForText(text);
  await addCard(type, { center: point, data, size });
}

// ---------- Copy, paste and duplicate cards ----------
// Select a card and press Cmd+C (Ctrl+C), then Cmd+V on any board, or Cmd+D to duplicate
// it in place. The copied card is remembered in this browser, so it survives switching
// boards or reloading. Its plain text goes on the system clipboard too, for other apps.
const CARD_CLIP_KEY = 'midwife-board:copiedCard';
const CARD_MIME = 'application/x-nordica-card';
let copiedCard = null;
try { copiedCard = JSON.parse(localStorage.getItem(CARD_CLIP_KEY) || 'null'); } catch { /* ignore */ }
let copyEventFired = false;

function htmlToText(html) {
  const div = document.createElement('div');
  div.innerHTML = (html || '').replace(/<(br|\/div|\/p|\/h[1-6]|\/li)>/gi, '\n$&');
  return div.textContent.replace(/\n{3,}/g, '\n\n').trim();
}
function cardAsText(card) {
  const d = card.data || {};
  switch (card.type) {
    case 'notepad': return htmlToText(d.html);
    case 'comment': return d.text || '';
    case 'checklist': return (d.items || []).map((i) => (i.done ? '[x] ' : '[ ] ') + i.text).join('\n');
    case 'link': return [d.title, d.url].filter(Boolean).join('\n');
    case 'table': return (d.rows || []).map((r) => r.join('\t')).join('\n');
    case 'video': return d.url || '';
    case 'color': return [d.label, d.color].filter(Boolean).join(' ');
    default: return d.title || d.filename || CARD_TYPES[card.type].label;
  }
}
// A copy holds one or more cards, with their layout relative to each other.
function copyCards(list) {
  const x0 = Math.min(...list.map((c) => c.x));
  const y0 = Math.min(...list.map((c) => c.y));
  const items = list.map((card) => {
    const { _editing, ...data } = card.data || {};
    return { type: card.type, w: card.w, h: card.h, dx: card.x - x0, dy: card.y - y0, data: JSON.parse(JSON.stringify(data)) };
  });
  // Never empty, so a paste can recognise it.
  const text = list.map((c) => cardAsText(c) || CARD_TYPES[c.type].label).join('\n\n');
  const snap = { items, text };
  copiedCard = snap;
  try { localStorage.setItem(CARD_CLIP_KEY, JSON.stringify(snap)); } catch { /* ignore */ }
  return snap;
}

// Older copies (from before several cards could be copied) held a single card.
const snapItems = (snap) => (snap.items ? snap.items : [{ type: snap.type, w: snap.w, h: snap.h, dx: 0, dy: 0, data: snap.data }]);

async function pasteCards(snap, center) {
  const items = snapItems(snap).filter((it) => CARD_TYPES[it.type]);
  if (!items.length) return;
  const at = center || pastePoint();
  const gw = Math.max(...items.map((it) => it.dx + it.w));
  const gh = Math.max(...items.map((it) => it.dy + it.h));
  const made = [];
  for (const it of items) {
    const data = JSON.parse(JSON.stringify(it.data || {}));
    if (data.blobId) {
      // Each card gets its own copy of the file, so deleting one never affects the other.
      const newId = uid();
      if (!(await db.copyBlob(data.blobId, newId))) {
        showToast("Couldn't copy one of the files, so that card was skipped");
        continue;
      }
      data.blobId = newId;
    }
    const c = { x: at.x - gw / 2 + it.dx + it.w / 2, y: at.y - gh / 2 + it.dy + it.h / 2 };
    const card = await addCard(it.type, { center: c, data, size: { w: it.w, h: it.h }, quiet: true });
    if (card) made.push(card);
  }
  if (!made.length) return;
  const parts = made.map((card) => ({ type: 'add', card }));
  record(parts.length === 1 ? parts[0] : { type: 'group', parts, undone: 'Paste undone', redone: 'Pasted again' });
  setSelection(made.map((c) => c.id));
  showToast(made.length === 1 ? 'Pasted' : `Pasted ${made.length} cards`);
}

function duplicateCards(list) {
  if (!list.length) return;
  const snap = copyCards(list);
  const x0 = Math.min(...list.map((c) => c.x)), y0 = Math.min(...list.map((c) => c.y));
  const x1 = Math.max(...list.map((c) => c.x + c.w)), y1 = Math.max(...list.map((c) => c.y + c.h));
  const center = { x: (x0 + x1) / 2 + 30, y: (y0 + y1) / 2 + 30 };
  pasteCards(snap, center).catch((err) => showToast("Couldn't duplicate that: " + (err.message || err)));
}

const selectedForCopy = (target) => {
  if (els.appRoot.classList.contains('hidden') || !currentBoard || !selectedIds.size) return [];
  if (target instanceof Element && target.closest('[contenteditable], input, textarea')) return [];
  const sel = window.getSelection();
  if (sel && sel.toString()) return []; // copying selected text, as usual
  return selectedCards();
};
const copiedMessage = (n) => (n === 1 ? 'Copied' : `Copied ${n} cards`) + '. Open any board and press ' + (isMac ? 'Cmd' : 'Ctrl') + '+V to paste.';

document.addEventListener('copy', (e) => {
  const list = selectedForCopy(e.target);
  if (!list.length || !e.clipboardData) return;
  const snap = copyCards(list);
  e.preventDefault();
  e.clipboardData.setData('text/plain', snap.text);
  try { e.clipboardData.setData(CARD_MIME, JSON.stringify(snap)); } catch { /* some browsers allow plain text only */ }
  copyEventFired = true;
  showToast(copiedMessage(list.length));
});

document.addEventListener('paste', (e) => {
  if (els.appRoot.classList.contains('hidden') || !currentBoard) return;
  // Pasting into a note, comment, checklist item, table cell or text field
  // should just paste text there, as usual.
  const target = e.target instanceof Element ? e.target : document.body;
  if (target.closest('[contenteditable], input, textarea')) return;
  const cd = e.clipboardData;
  if (!cd) return;
  // Read everything now: the clipboard is only readable during this event.
  const files = Array.from(cd.files || []);
  const text = cd.getData('text/plain') || '';
  // A card copied from the board?
  let snap = null;
  try { snap = JSON.parse(cd.getData(CARD_MIME) || 'null'); } catch { snap = null; }
  if (!snap && copiedCard && !files.length && text === copiedCard.text) snap = copiedCard;
  if (snap && snapItems(snap).some((it) => CARD_TYPES[it.type])) {
    e.preventDefault();
    pasteCards(snap).catch((err) => showToast("Couldn't paste that: " + (err.message || err)));
    return;
  }
  if (!files.length && !text.trim()) return;
  e.preventDefault();
  addFromClipboard(files, text).catch((err) => showToast("Couldn't paste that: " + (err.message || err)));
});

// ---------- Card rendering ----------

const persistTimers = new Map();
function schedulePersist(card) {
  clearTimeout(persistTimers.get(card.id));
  persistTimers.set(card.id, setTimeout(() => db.putCard(card), 300));
}

const ctx = {
  saveData(card, patch) {
    // Updates in-memory data synchronously so any immediate rerender (e.g. clicking
    // "+ Row" right after typing) always reflects the latest value; only the disk
    // write is debounced.
    Object.assign(card.data, patch);
    schedulePersist(card);
  },
  rerender(card) {
    const el = cardEls.get(card.id);
    if (!el) return;
    const body = el.querySelector('.card-body');
    CARD_TYPES[card.type].render(card, body, ctx);
  },
  boardColor() {
    return currentBoard ? currentBoard.color : null;
  },
  setCardSize(card, w, h) {
    card.w = w;
    card.h = h;
    const el = cardEls.get(card.id);
    if (el) {
      el.style.width = w + 'px';
      el.style.height = h + 'px';
    }
    db.putCard(card);
  },
};

const TRASH_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

function renderCard(card) {
  const def = CARD_TYPES[card.type];
  const el = document.createElement('div');
  el.className = 'card card-' + card.type;
  el.style.left = card.x + 'px';
  el.style.top = card.y + 'px';
  el.style.width = card.w + 'px';
  el.style.height = card.h + 'px';
  el.style.zIndex = card.zIndex || 1;

  const body = document.createElement('div');
  body.className = 'card-body';

  // Comments auto-size to their text (see cardTypes.js), so they get no manual
  // resize handle at all.
  const resizeHandle = card.type === 'comment' ? null : document.createElement('div');
  if (resizeHandle) resizeHandle.className = 'resize-handle';

  // No banner on cards. The only chrome is this small trash button, and it only shows
  // while the card is selected (it's the way to delete without a keyboard, e.g. on a phone).
  const trash = document.createElement('button');
  trash.type = 'button';
  trash.className = 'card-trash';
  trash.title = 'Delete (or press the Delete key)';
  trash.setAttribute('aria-label', 'Delete');
  trash.innerHTML = TRASH_ICON;
  trash.addEventListener('click', () => removeCard(card));

  el.appendChild(body);
  if (resizeHandle) el.appendChild(resizeHandle);
  // Swatches also get a handle on their right edge that changes only the width.
  const widthHandle = card.type === 'swatch' ? document.createElement('div') : null;
  if (widthHandle) {
    widthHandle.className = 'resize-edge-x';
    el.appendChild(widthHandle);
  }
  el.appendChild(trash);
  els.world.appendChild(el);
  cardEls.set(card.id, el);

  def.render(card, body, ctx);

  if (resizeHandle) wireCardResize(card, el, resizeHandle, { lockAspect: card.type === 'image' });
  if (widthHandle) wireCardResize(card, el, widthHandle, { axis: 'x' });
  wireBodyDrag(card, el, body);

  // Any press on the card (capture phase, so nothing inside can swallow it) selects it,
  // brings it to the front, and ends editing in any other text field.
  el.addEventListener('pointerdown', (e) => {
    pressedOnSelected = selectedCardId === card.id;
    const active = document.activeElement;
    if (active && isEditingField(active) && !active.contains(e.target) && !e.target.closest('.format-bar')) active.blur();
    if (e.shiftKey) {
      // Shift+click adds a card to the selection, or takes it out.
      const ids = new Set(selectedIds);
      if (ids.has(card.id)) ids.delete(card.id); else ids.add(card.id);
      setSelection(ids);
      pressedOnSelected = false;
    } else if (!selectedIds.has(card.id)) {
      selectCard(card);
    }
    // (Pressing a card that's part of a group keeps the group, so dragging moves them all.)
    bringToFront(card, el);
  }, true);
}

function bringToFront(card, el) {
  const alreadyOnTop = [...cards.values()].every((c) => c === card || c.zIndex < card.zIndex);
  if (alreadyOnTop) return;
  card.zIndex = ++maxZ;
  el.style.zIndex = card.zIndex;
  db.putCard(card);
}

// Only a plain left-button press starts a drag. On a Mac, Ctrl+click and a two-finger
// click open the right-click menu, which swallows the "button released" event; a drag
// begun from one of those never ends and keeps following the mouse.
const isPrimaryPress = (e) => e.button === 0 && !e.ctrlKey;

// Runs one pointer drag, from the press that started it until the button is released.
// Listens on the window and ends on pointerup, pointercancel, lost capture, the window
// losing focus, OR any pointer move that arrives with no button held. That last one is
// the safety net: if a "button released" event is ever missed (it happens on some
// trackpads and browsers), the drag still ends on the next mouse move instead of
// staying stuck to the cursor and resizing or moving a card on every move afterwards.
let endActiveDrag = null;
// capture: false skips routing the mouse to `target`. Capture is needed over iframes/canvases,
// but it also makes the browser aim the follow-up "click" at `target` instead of the child
// that was pressed, which would swallow clicks on things inside it (the board list).
function trackDrag(e, target, { onMove, onEnd, capture = true }) {
  if (endActiveDrag) endActiveDrag({ type: 'superseded' }); // never two drags at once
  const id = e.pointerId;
  if (capture) {
    try { target.setPointerCapture(id); } catch (_) { /* pointer already gone */ }
  }
  let finished = false;

  const move = (ev) => {
    if (ev.pointerId !== id) return;
    if (ev.buttons === 0) { end(ev); return; }
    onMove(ev);
  };
  const up = (ev) => { if (ev.pointerId === id) end(ev); };
  const end = (ev) => {
    if (finished) return;
    finished = true;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    window.removeEventListener('blur', end);
    target.removeEventListener('lostpointercapture', end);
    if (endActiveDrag === end) endActiveDrag = null;
    try { target.releasePointerCapture(id); } catch (_) { /* already released */ }
    onEnd(ev);
  };

  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  window.addEventListener('blur', end);
  target.addEventListener('lostpointercapture', end);
  endActiveDrag = end;
}

// Cards have no handle bar: press anywhere on a card that isn't a real control and
// drag to move it. We preventDefault on pointerdown so the browser never starts its
// own text-selection/image drag, which would fight our drag. Text works in two steps:
// the first click selects the card (so you can drag it or press Delete), and clicking
// the text of an already-selected card starts editing it. Once you're editing, presses
// inside that text field are left alone so normal text selection and caret movement work.
const DRAG_THRESHOLD = 5;
function placeCaretAt(editor, x, y) {
  editor.focus();
  let range = null;
  if (document.caretRangeFromPoint) {
    range = document.caretRangeFromPoint(x, y);
  } else if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) {
      range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
    }
  }
  if (range) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

// Things that must keep their own behaviour when clicked: buttons, form fields, links,
// the audio player, iframes and canvases. Everything else on a card is surface to grab.
const NATIVE_CONTROLS = 'button, input, select, textarea, audio, a[href], iframe, canvas';
const isNativeControl = (node) => !!(node.closest && node.closest(NATIVE_CONTROLS));

function wireBodyDrag(card, el, body) {
  body.addEventListener('pointerdown', (e) => {
    if (!isPrimaryPress(e) || isNativeControl(e.target)) return;
    const editable = e.target.closest('[contenteditable]');
    if (editable && document.activeElement === editable) return; // already editing: native text editing
    if (spaceDown) return; // space+drag pans the board, even over a card
    if (!selectedIds.has(card.id)) return; // shift+click just took it out of the selection
    const wasSelected = pressedOnSelected;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const originX = card.x;
    const originY = card.y;
    const viewX0 = view.x;
    const viewY0 = view.y;
    // Everything selected moves together.
    const group = selectedCards();
    const origins = new Map(group.map((c) => [c.id, { x: c.x, y: c.y }]));
    let dragging = false;
    let lastEv = null;
    let edgeTimer = null;

    // Keep the card under the pointer, even while the board scrolls underneath it.
    const place = () => {
      const dx = (lastEv.clientX - startX - (view.x - viewX0)) / view.scale;
      const dy = (lastEv.clientY - startY - (view.y - viewY0)) / view.scale;
      for (const c of group) {
        const o = origins.get(c.id);
        c.x = o.x + dx;
        c.y = o.y + dy;
        const cel = cardEls.get(c.id);
        if (cel) { cel.style.left = c.x + 'px'; cel.style.top = c.y + 'px'; }
      }
    };
    // Dragging a card to the edge of the screen scrolls the board that way, and the
    // board grows to make room.
    const edgeScroll = () => {
      edgeTimer = null;
      if (!dragging || !lastEv) return;
      const r = els.viewport.getBoundingClientRect();
      const EDGE = 50, MAX = 14;
      const push = (d) => (d < EDGE ? MAX * Math.min(1, (EDGE - d) / EDGE) : 0);
      const sx = push(lastEv.clientX - r.left) - push(r.right - lastEv.clientX);
      const sy = push(lastEv.clientY - r.top) - push(r.bottom - lastEv.clientY);
      if (!sx && !sy) return;
      view.x += sx;
      view.y += sy;
      applyView();
      place();
      edgeTimer = requestAnimationFrame(edgeScroll);
    };

    trackDrag(e, body, {
      onMove(ev) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging) {
          if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
          dragging = true;
        }
        lastEv = ev;
        place();
        if (!edgeTimer) edgeTimer = requestAnimationFrame(edgeScroll);
      },
      onEnd(ev) {
        if (edgeTimer) cancelAnimationFrame(edgeTimer);
        edgeTimer = null;
        if (dragging) {
          if (view.x !== viewX0 || view.y !== viewY0) persistView();
          if (card.x !== originX || card.y !== originY) {
            const parts = group.map((c) => ({ type: 'move', cardId: c.id, from: origins.get(c.id), to: { x: c.x, y: c.y } }));
            record(parts.length === 1 ? parts[0] : { type: 'group', parts, undone: 'Move undone', redone: 'Moved again' });
          }
          for (const c of group) if (c !== card) db.putCard(c);
          db.putCard(card);
        } else if (selectedIds.size > 1 && !ev.shiftKey && ev.type === 'pointerup') {
          selectCard(card); // a plain click on one card of a group selects just that card
        } else if (editable && wasSelected && ev.type === 'pointerup') {
          placeCaretAt(editable, ev.clientX, ev.clientY);
        }
      },
    });
  });
}

function wireCardResize(card, el, handle, opts = {}) {
  handle.addEventListener('pointerdown', (e) => {
    if (!isPrimaryPress(e)) return;
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const originW = card.w;
    const originH = card.h;
    const ratio = originW / originH;
    if (opts.lockAspect) card.data.sized = true;

    trackDrag(e, handle, {
      onMove(ev) {
        const dx = (ev.clientX - startX) / view.scale;
        const dy = (ev.clientY - startY) / view.scale;
        if (opts.lockAspect) {
          // Project the drag onto the box's own diagonal so resizing (from any
          // direction off the corner) always keeps the original aspect ratio —
          // this is what makes it feel like resizing the image itself, not a
          // separately-shaped frame around it.
          const t = (dx * ratio + dy) / (ratio * ratio + 1);
          card.w = Math.max(30, originW + t * ratio);
          card.h = card.w / ratio;
        } else {
          const min = CARD_TYPES[card.type].minSize || { w: 100, h: 60 };
          if (opts.axis !== 'y') card.w = Math.max(min.w, originW + dx);
          if (opts.axis !== 'x') card.h = Math.max(min.h, originH + dy);
        }
        el.style.width = card.w + 'px';
        el.style.height = card.h + 'px';
      },
      onEnd() {
        if (card.w !== originW || card.h !== originH) {
          record({ type: 'resize', cardId: card.id, from: { w: originW, h: originH }, to: { w: card.w, h: card.h } });
        }
        db.putCard(card);
      },
    });
  });
}

async function cleanupCardBlobs(card) {
  if (card.data && card.data.blobId) {
    revokeBlobUrl(card.data.blobId);
    await db.deleteBlob(card.data.blobId);
  }
}

// ---------- Selection, delete key, undo ----------

// Selection: one card or several. `selectedCardId` is the card when exactly one is
// selected (text editing, the trash button and resizing only apply then).
let selectedCardId = null;
const selectedIds = new Set();
let pressedOnSelected = false; // was the card already selected (alone) when the current press began?

function refreshSelection() {
  selectedCardId = selectedIds.size === 1 ? [...selectedIds][0] : null;
  els.world.classList.toggle('multi-select', selectedIds.size > 1);
}
function setSelection(ids) {
  const next = new Set(ids);
  for (const id of selectedIds) if (!next.has(id)) cardEls.get(id)?.classList.remove('selected');
  selectedIds.clear();
  for (const id of next) {
    if (!cards.has(id)) continue;
    selectedIds.add(id);
    cardEls.get(id)?.classList.add('selected');
  }
  refreshSelection();
}
function deselect(id) {
  if (!selectedIds.delete(id)) return;
  cardEls.get(id)?.classList.remove('selected');
  refreshSelection();
}
const selectedCards = () => [...selectedIds].map((id) => cards.get(id)).filter(Boolean);

function selectCard(card) {
  setSelection(card ? [card.id] : []);
}

const isEditingField = (node) => !!(node && node.closest && node.closest('[contenteditable], input, textarea, select'));

// ---------- Undo / redo ----------
// Adding, deleting, moving and resizing cards can be undone (Cmd/Ctrl+Z, or the arrow
// buttons in the top bar) and redone (Shift+Cmd+Z or Ctrl+Y). Each board keeps its own
// history while the page is open. A card taken off the board keeps its uploaded file
// for a while so it can come back; the file is discarded when that's no longer possible.
const HISTORY_LIMIT = 100;
const FILE_KEEP_MS = 10 * 60 * 1000;
let undoStack = [];
let redoStack = [];

function updateUndoButtons() {
  const here = (stack) => !!currentBoard && stack.some((e) => e.boardId === currentBoard.id);
  els.undoBtn.disabled = !here(undoStack);
  els.redoBtn.disabled = !here(redoStack);
}

function forgetEntry(entry) {
  if (entry.parts) entry.parts.forEach(forgetEntry);
  clearTimeout(entry.fileTimer);
  if (entry.cardGone) cleanupCardBlobs(entry.card).catch(() => {});
}

// While a card is off the board because of this entry, keep its file only so long.
function setGone(entry, gone) {
  entry.cardGone = gone;
  clearTimeout(entry.fileTimer);
  if (gone && entry.card.data && entry.card.data.blobId) {
    entry.fileTimer = setTimeout(() => {
      const holds = (e) => e === entry || (e.parts && e.parts.includes(entry));
      undoStack = undoStack.filter((e) => !holds(e));
      redoStack = redoStack.filter((e) => !holds(e));
      forgetEntry(entry);
      updateUndoButtons();
    }, FILE_KEEP_MS);
  }
}

function record(entry) {
  if (!currentBoard) return;
  entry.boardId = currentBoard.id;
  undoStack.push(entry);
  if (undoStack.length > HISTORY_LIMIT) forgetEntry(undoStack.shift());
  redoStack.forEach(forgetEntry);
  redoStack = [];
  updateUndoButtons();
}

function placeCardEl(card) {
  const el = cardEls.get(card.id);
  if (!el) return;
  el.style.left = card.x + 'px';
  el.style.top = card.y + 'px';
  el.style.width = card.w + 'px';
  el.style.height = card.h + 'px';
}

// Take a card off the board (the database row too), or put it back.
async function takeCardOff(card) {
  const el = cardEls.get(card.id);
  if (el) el.remove();
  deselect(card.id);
  cards.delete(card.id);
  cardEls.delete(card.id);
  await db.deleteCard(card.id);
}
async function putCardBack(card) {
  await db.putCard(card);
  if (currentBoard && card.boardId === currentBoard.id && !cards.has(card.id)) {
    cards.set(card.id, card);
    renderCard(card);
    selectCard(card);
  }
}

// Each kind of change knows how to go back and forward again.
const CHANGES = {
  // Several changes made at once (moving or deleting a selection, pasting a group).
  group: {
    async back(e) { for (const part of [...e.parts].reverse()) await CHANGES[part.type].back(part); },
    async forward(e) { for (const part of e.parts) await CHANGES[part.type].forward(part); },
    undone: 'Undone', redone: 'Redone',
  },
  move: {
    async back(e) { const c = cards.get(e.cardId); if (c) { Object.assign(c, e.from); placeCardEl(c); await db.putCard(c); } },
    async forward(e) { const c = cards.get(e.cardId); if (c) { Object.assign(c, e.to); placeCardEl(c); await db.putCard(c); } },
    undone: 'Move undone', redone: 'Moved again',
  },
  resize: {
    async back(e) { const c = cards.get(e.cardId); if (c) { Object.assign(c, e.from); placeCardEl(c); await db.putCard(c); } },
    async forward(e) { const c = cards.get(e.cardId); if (c) { Object.assign(c, e.to); placeCardEl(c); await db.putCard(c); } },
    undone: 'Resize undone', redone: 'Resized again',
  },
  delete: {
    async back(e) { await putCardBack(e.card); setGone(e, false); },
    async forward(e) { const c = cards.get(e.card.id) || e.card; e.card = c; await takeCardOff(c); setGone(e, true); },
    undone: 'Restored', redone: 'Deleted again',
  },
  add: {
    async back(e) { const c = cards.get(e.card.id) || e.card; e.card = c; await takeCardOff(c); setGone(e, true); },
    async forward(e) { await putCardBack(e.card); setGone(e, false); },
    undone: 'Removed', redone: 'Added back',
  },
};

let historyBusy = false;
async function stepHistory(from, to, dir) {
  if (historyBusy || !currentBoard) return;
  let i = -1;
  for (let k = from.length - 1; k >= 0; k--) if (from[k].boardId === currentBoard.id) { i = k; break; }
  if (i < 0) return;
  const entry = from.splice(i, 1)[0];
  historyBusy = true;
  try {
    await CHANGES[entry.type][dir === 'undo' ? 'back' : 'forward'](entry);
    to.push(entry);
    const msgs = entry.undone ? entry : CHANGES[entry.type];
    showToast(dir === 'undo' ? msgs.undone : msgs.redone);
  } catch (err) {
    from.splice(i, 0, entry);
    showToast("Couldn't " + dir + ' that: ' + (err.message || err));
  } finally {
    historyBusy = false;
    updateUndoButtons();
  }
}
const undo = () => stepHistory(undoStack, redoStack, 'undo');
const redo = () => stepHistory(redoStack, undoStack, 'redo');

async function removeCards(list) {
  if (list.length === 1) return removeCard(list[0]);
  const parts = [];
  for (const card of list) {
    try {
      await takeCardOff(card);
    } catch (err) {
      if (currentBoard && card.boardId === currentBoard.id && !cards.has(card.id)) {
        cards.set(card.id, card);
        renderCard(card);
      }
      showToast("Couldn't delete that: " + (err.message || err));
      continue;
    }
    const part = { type: 'delete', card };
    setGone(part, true);
    parts.push(part);
  }
  if (!parts.length) return;
  record({ type: 'group', parts, undone: 'Restored', redone: 'Deleted again' });
  showToast(`Deleted ${parts.length} cards`, { label: 'Undo', onClick: undo });
}

async function removeCard(card) {
  const entry = { type: 'delete', card };
  try {
    await takeCardOff(card);
  } catch (err) {
    // The database refused: don't pretend it's gone.
    if (currentBoard && card.boardId === currentBoard.id && !cards.has(card.id)) {
      cards.set(card.id, card);
      renderCard(card);
    }
    showToast("Couldn't delete that: " + (err.message || err));
    return;
  }
  record(entry);
  setGone(entry, true);
  showToast('Deleted', { label: 'Undo', onClick: undo });
}

document.addEventListener('keydown', (e) => {
  if (els.appRoot.classList.contains('hidden') || !currentBoard) return;
  const editing = isEditingField(document.activeElement);
  if (e.key === 'Escape') {
    if (editing) document.activeElement.blur(); // stop editing, card stays selected
    else selectCard(null);
    return;
  }
  if (editing) return; // Delete/Backspace/Cmd+Z belong to the text being edited
  // Backspace counts too: on a Mac the key labelled "delete" sends Backspace.
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.size) {
    e.preventDefault();
    removeCards(selectedCards());
    return;
  }
  if (e.key === ' ' && !e.repeat) {
    e.preventDefault();
    spaceDown = true;
    els.viewport.classList.add('space-pan');
    return;
  }
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && !e.shiftKey && key === 'a') {
    e.preventDefault();
    setSelection(cards.keys());
    return;
  }
  if (mod && !e.shiftKey && key === 'c' && selectedIds.size) {
    // The copy event normally does the work; if a browser skips it (nothing selected
    // on the page), copy the cards here instead.
    copyEventFired = false;
    const list = selectedCards();
    setTimeout(() => {
      if (copyEventFired || !list.length) return;
      const snap = copyCards(list);
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(snap.text).catch(() => {});
      showToast(copiedMessage(list.length));
    }, 0);
    return;
  }
  if (mod && !e.shiftKey && key === 'd' && selectedIds.size) {
    e.preventDefault();
    duplicateCards(selectedCards());
    return;
  }
  if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if (mod && ((key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey && !e.metaKey))) { e.preventDefault(); redo(); }
});

document.addEventListener('keyup', (e) => {
  if (e.key === ' ') { spaceDown = false; els.viewport.classList.remove('space-pan'); }
});
window.addEventListener('blur', () => { spaceDown = false; els.viewport.classList.remove('space-pan'); });

// ---------- Pan & zoom ----------
// Dragging on the empty board draws a selection box. To move around: scroll (two
// fingers on a trackpad), hold the space bar and drag, drag with the middle mouse
// button, or drag with a finger on a touch screen.
let spaceDown = false;

// Draw a box on the empty board to select every card it touches. Shift adds to the
// current selection. A plain click on the empty board clears the selection.
function startMarquee(e) {
  const rect = els.viewport.getBoundingClientRect();
  const startX = e.clientX - rect.left;
  const startY = e.clientY - rect.top;
  const base = e.shiftKey ? new Set(selectedIds) : new Set();
  if (!e.shiftKey) selectCard(null);
  let box = null;
  trackDrag(e, els.viewport, {
    onMove(ev) {
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      if (!box) {
        if (Math.abs(x - startX) < DRAG_THRESHOLD && Math.abs(y - startY) < DRAG_THRESHOLD) return;
        box = document.createElement('div');
        box.className = 'marquee';
        els.viewport.appendChild(box);
      }
      const l = Math.min(x, startX), t = Math.min(y, startY);
      const w = Math.abs(x - startX), h = Math.abs(y - startY);
      Object.assign(box.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: h + 'px' });
      const a = screenToWorld(l, t);
      const b = screenToWorld(l + w, t + h);
      const ids = new Set(base);
      for (const c of cards.values()) {
        if (c.x < b.x && c.x + c.w > a.x && c.y < b.y && c.y + c.h > a.y) ids.add(c.id);
      }
      setSelection(ids);
    },
    onEnd() {
      if (box) box.remove();
    },
  });
}

function wireGlobalEvents() {
  els.viewport.addEventListener('pointerdown', (e) => {
    if (!spaceDown && e.target !== els.viewport && e.target !== els.world) return;
    const pan = spaceDown || e.button === 1 || e.pointerType === 'touch';
    if (!pan && !isPrimaryPress(e)) return;
    if (e.button === 1) e.preventDefault();
    const active = document.activeElement;
    if (active && isEditingField(active)) active.blur();
    if (!pan) { startMarquee(e); return; }
    if (!spaceDown) selectCard(null);
    els.viewport.classList.add('panning');
    const startX = e.clientX;
    const startY = e.clientY;
    const originX = view.x;
    const originY = view.y;

    trackDrag(e, els.viewport, {
      onMove(ev) {
        view.x = originX + (ev.clientX - startX);
        view.y = originY + (ev.clientY - startY);
        applyView();
      },
      onEnd() {
        els.viewport.classList.remove('panning');
        persistView();
      },
    });
  });

  els.viewport.addEventListener('wheel', (e) => {
    // Over a note (or any card) whose contents don't fit, the wheel scrolls that card
    // instead of moving the board. Pinch/Cmd-scroll still zooms.
    if (!e.ctrlKey && !e.metaKey) {
      const body = e.target.closest && e.target.closest('.card-body');
      if (body && (body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1)) return;
    }
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = els.viewport.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const before = screenToWorld(cx, cy);
      const factor = Math.exp(-e.deltaY * 0.01);
      view.scale = Math.min(3, Math.max(0.2, view.scale * factor));
      view.x = cx - before.x * view.scale;
      view.y = cy - before.y * view.scale;
    } else {
      view.x -= e.deltaX;
      view.y -= e.deltaY;
    }
    applyView();
    persistView();
  }, { passive: false });

  els.undoBtn.addEventListener('click', () => undo());
  els.redoBtn.addEventListener('click', () => redo());
  els.zoomIn.addEventListener('click', () => zoomBy(1.2));
  els.zoomOut.addEventListener('click', () => zoomBy(1 / 1.2));
  els.zoomReset.addEventListener('click', () => {
    view = centeredView();
    applyView();
    persistView();
  });
  window.addEventListener('resize', () => applyView());

  // Drag files in from Finder, another app, or a browser tab and drop them onto the board.
  // Drop files from Finder, or images, links and text dragged from any website.
  const DROP_TYPES = ['Files', 'text/uri-list', 'text/html', 'text/plain'];
  const intoTextField = (e) => e.target instanceof Element && !!e.target.closest('[contenteditable], input, textarea');
  els.viewport.addEventListener('dragover', (e) => {
    if (!e.dataTransfer) return;
    const types = Array.from(e.dataTransfer.types);
    if (!types.some((t) => DROP_TYPES.includes(t))) return;
    if (!types.includes('Files') && intoTextField(e)) return; // dropping text into a note: let it
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  els.viewport.addEventListener('drop', async (e) => {
    const dt = e.dataTransfer;
    if (!dt) return;
    const files = Array.from(dt.files || []);
    if (!files.length && intoTextField(e)) return;
    // Read everything now: drag data is only readable during this event.
    const html = dt.getData('text/html') || '';
    const uri = (dt.getData('text/uri-list') || '').split(/\r?\n/).find((l) => l && !l.startsWith('#')) || '';
    const text = dt.getData('text/plain') || '';
    if (!files.length && !html && !uri && !text.trim()) return;
    e.preventDefault();
    const rect = els.viewport.getBoundingClientRect();
    let point = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
    try {
      if (files.length) {
        for (const file of files) {
          await addFileCard(file, point);
          point = { x: point.x + 30, y: point.y + 30 };
        }
        return;
      }
      const imageUrl = imageFromHtml(html) || (looksLikeImage(uri) ? uri : '') || (looksLikeImage(text.trim()) ? text.trim() : '');
      if (imageUrl) {
        await addWebImage(imageUrl, point);
        return;
      }
      const { type, data, size } = cardForText(uri || text);
      await addCard(type, { center: point, data, size });
    } catch (err) {
      showToast("Couldn't add that: " + (err.message || err));
    }
  });

  window.addEventListener('pointermove', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; });
}

function zoomBy(factor) {
  const rect = els.viewport.getBoundingClientRect();
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const before = screenToWorld(cx, cy);
  view.scale = Math.min(3, Math.max(0.2, view.scale * factor));
  view.x = cx - before.x * view.scale;
  view.y = cy - before.y * view.scale;
  applyView();
  persistView();
}

let persistTimer = null;
function persistView() {
  if (!currentBoard) return;
  currentBoard.view = { ...view };
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => db.putBoard(currentBoard), 400);
}

// ---------- Auth gate ----------

async function boot() {
  const session = await auth.getSession();
  if (session) {
    showApp();
  } else {
    showLogin();
  }
}

function showLogin() {
  els.loginScreen.classList.remove('hidden');
  els.appRoot.classList.add('hidden');
  els.loginEmail.focus();
}

function showApp() {
  els.loginScreen.classList.add('hidden');
  els.appRoot.classList.remove('hidden');
  init();
}

els.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  els.loginError.textContent = '';
  const submitBtn = els.loginForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  try {
    await auth.signIn(els.loginEmail.value.trim(), els.loginPassword.value);
    els.loginPassword.value = '';
    showApp();
  } catch (err) {
    els.loginError.textContent =
      err && err.code === 'not_owner' ? 'This board is private. Use the board’s own login.' : 'Wrong email or password.';
  } finally {
    submitBtn.disabled = false;
  }
});

// A failed save used to be silent: the change stayed on screen but was gone on the
// next visit. Now it says so, and a stuck save never passes unnoticed.
onSaveError((err) => {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  showToast(
    offline
      ? 'You’re offline, so your last change didn’t save. Reconnect and make the change again.'
      : 'Your last change didn’t save (' + (err && err.message ? err.message : 'unknown error') + '). Try again or reload.',
    { label: 'Reload', onClick: () => location.reload() }
  );
});
els.logoutBtn.addEventListener('click', async () => {
  await auth.signOut();
  location.reload();
});

boot();
