// Supabase-backed storage: boards, cards, blobs (files/images/audio/documents).
// Same `db` interface the app already used for IndexedDB, so app.js and
// cardTypes.js didn't need to change — only this file talks to the network.
import { SUPABASE_URL, SUPABASE_ANON_KEY, BOARD_OWNER_EMAIL } from './config.js?v=20261203q';

// The NARM quiz lives on the same web address (isabeljohansen.github.io) and uses
// the same Supabase project. Supabase keeps its login in the browser under a key
// named after the project, so by default both apps shared ONE login: signing into
// the quiz silently switched the board to that account. A board-only storage key
// keeps the two logins apart.
const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { storageKey: 'nordica-board-auth', persistSession: true, autoRefreshToken: true },
});

const BLOBS_BUCKET = 'blobs';

// Files uploaded before December 2026 sit in older folders (from logins that were
// later replaced). The owner can read the whole bucket, so look there too.
const LEGACY_BLOB_FOLDERS = ['c445aac3-d0ed-43a6-978c-7025f409f31e', '53a4c8b0-ab0e-4821-bc38-c104c994c511'];

// Called whenever a save to the database fails, so the app can say so instead of
// letting the change quietly disappear on the next visit.
let saveErrorHandler = null;
export function onSaveError(fn) {
  saveErrorHandler = fn;
}
function reportSaveError(error) {
  console.error('Save failed:', error);
  if (saveErrorHandler) saveErrorHandler(error);
}

const isOwner = (user) => !!user && (user.email || '').toLowerCase() === BOARD_OWNER_EMAIL.toLowerCase();

// Sub-boards need a `parent_id` column on the boards table (one SQL line; see schema.sql).
// The column is only written when it's known to exist, so an un-updated database keeps
// working exactly as before instead of failing every board save.
let hasParentColumn = false;
// Same idea for each board's sidebar color and icon (two columns, see schema.sql).
let hasStyleColumns = false;

function boardToRow(board) {
  const row = { id: board.id, name: board.name, created_at: new Date(board.createdAt).toISOString(), view: board.view ?? null };
  if (hasParentColumn) row.parent_id = board.parentId ?? null;
  if (hasStyleColumns) {
    row.color = board.color ?? null;
    row.icon = board.icon ?? null;
  }
  return row;
}
function rowToBoard(row) {
  return {
    id: row.id,
    name: row.name,
    createdAt: new Date(row.created_at).getTime(),
    view: row.view,
    parentId: row.parent_id ?? null,
    color: row.color ?? null,
    icon: row.icon ?? null,
  };
}
function cardToRow(card) {
  return {
    id: card.id,
    board_id: card.boardId,
    type: card.type,
    x: card.x,
    y: card.y,
    w: card.w,
    h: card.h,
    z_index: card.zIndex,
    data: card.data,
    created_at: new Date(card.createdAt).toISOString(),
  };
}
function rowToCard(row) {
  return {
    id: row.id,
    boardId: row.board_id,
    type: row.type,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    zIndex: row.z_index,
    data: row.data,
    createdAt: new Date(row.created_at).getTime(),
  };
}

function check(error) {
  if (error) throw error;
}

async function currentUserId() {
  const { data, error } = await client.auth.getUser();
  check(error);
  if (!data.user) throw new Error('Not signed in');
  return data.user.id;
}

// Saves for the same row go out one at a time, always carrying the row's LATEST
// state. Dragging, resizing and bumping a card to the front all fire saves without
// waiting for each other; sent in parallel, an older save can land last and quietly
// revert a newer edit (an image "resizing itself" back to an earlier size).
const writeQueues = new Map();

function saveLatest(table, id, toRow) {
  const key = `${table}:${id}`;
  const q = writeQueues.get(key) || { chain: Promise.resolve(), pending: false, cancelled: false };
  writeQueues.set(key, q);
  if (q.pending) return q.chain; // not started yet — it will pick up the newest state anyway
  q.pending = true;
  q.chain = q.chain.catch(() => {}).then(async () => {
    q.pending = false;
    if (q.cancelled) return;
    let error;
    try {
      ({ error } = await client.from(table).upsert(toRow()));
    } catch (networkError) {
      error = networkError;
    }
    if (error) {
      reportSaveError(error);
      throw error;
    }
  });
  return q.chain;
}

async function deleteRow(table, id) {
  const key = `${table}:${id}`;
  const q = writeQueues.get(key);
  if (q) {
    q.cancelled = true; // a save still waiting must not resurrect the row
    await q.chain.catch(() => {});
  }
  const { error } = await client.from(table).delete().eq('id', id);
  check(error);
  writeQueues.delete(key);
}

export const db = {
  // Boards
  async getAllBoards() {
    const { data, error } = await client.from('boards').select('*');
    check(error);
    hasParentColumn = data.some((row) => 'parent_id' in row);
    hasStyleColumns = data.some((row) => 'color' in row && 'icon' in row);
    return data.map(rowToBoard);
  },
  supportsSubBoards() {
    return hasParentColumn;
  },
  async putBoard(board) {
    await saveLatest('boards', board.id, () => boardToRow(board));
  },
  async deleteBoard(id) {
    await deleteRow('boards', id);
  },

  // Cards
  async getCardsByBoard(boardId) {
    const { data, error } = await client.from('cards').select('*').eq('board_id', boardId);
    check(error);
    return data.map(rowToCard);
  },
  async putCard(card) {
    await saveLatest('cards', card.id, () => cardToRow(card));
  },
  async deleteCard(id) {
    await deleteRow('cards', id);
  },

  // Blobs (files) — new uploads go to Supabase Storage under <userId>/<blobId>, in
  // a private bucket only the board owner can read or write (enforced by storage
  // policies, not just app-level checks).
  async putBlob(id, blob, meta = {}) {
    const uidPrefix = await currentUserId();
    let error;
    try {
      ({ error } = await client.storage
        .from(BLOBS_BUCKET)
        .upload(`${uidPrefix}/${id}`, blob, { contentType: meta.mimeType || blob.type || 'application/octet-stream', upsert: true }));
    } catch (networkError) {
      error = networkError;
    }
    if (error) {
      reportSaveError(error);
      throw error;
    }
  },
  async getBlob(id) {
    const uidPrefix = await currentUserId();
    for (const folder of [uidPrefix, ...LEGACY_BLOB_FOLDERS]) {
      const { data, error } = await client.storage.from(BLOBS_BUCKET).download(`${folder}/${id}`);
      if (!error && data) return { id, blob: data };
    }
    return null;
  },
  // A short-lived web link to a file, for opening it in its own tab. A real https
  // link works in every browser; a blob: link from a download often doesn't
  // (Safari, iPhone), and the download took long enough that the new tab was blocked.
  async getBlobLink(id, seconds = 3600) {
    const uidPrefix = await currentUserId();
    for (const folder of [uidPrefix, ...LEGACY_BLOB_FOLDERS]) {
      const { data, error } = await client.storage.from(BLOBS_BUCKET).createSignedUrl(`${folder}/${id}`, seconds);
      if (!error && data && data.signedUrl) return data.signedUrl;
    }
    return null;
  },
  // Copies a file to a new id (for a pasted or duplicated card), from wherever it's kept.
  async copyBlob(fromId, toId) {
    const uidPrefix = await currentUserId();
    for (const folder of [uidPrefix, ...LEGACY_BLOB_FOLDERS]) {
      const { error } = await client.storage.from(BLOBS_BUCKET).copy(`${folder}/${fromId}`, `${uidPrefix}/${toId}`);
      if (!error) return true;
    }
    return false;
  },
  async deleteBlob(id) {
    const uidPrefix = await currentUserId();
    const paths = [uidPrefix, ...LEGACY_BLOB_FOLDERS].map((folder) => `${folder}/${id}`);
    const { error } = await client.storage.from(BLOBS_BUCKET).remove(paths);
    check(error);
  },
};

export const auth = {
  async getSession() {
    const { data, error } = await client.auth.getSession();
    check(error);
    if (data.session && !isOwner(data.session.user)) {
      await client.auth.signOut();
      return null;
    }
    return data.session;
  },
  async signIn(email, password) {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    check(error);
    if (!isOwner(data.user)) {
      await client.auth.signOut();
      const notOwner = new Error('This board is private.');
      notOwner.code = 'not_owner';
      throw notOwner;
    }
  },
  async signOut() {
    await client.auth.signOut();
  },
};

export function uid() {
  return crypto.randomUUID();
}
