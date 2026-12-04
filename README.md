# Nordica Birth

A personal, Milanote-style board for organizing midwifery resources, client education
materials, and links — freeform boards with draggable cards. Your data lives in
Supabase (a hosted database + file storage + login), so the same boards show up on
every device you log into.

## One-time setup (already mostly done)

1. **Supabase project** — create one at [supabase.com](https://supabase.com).
2. **Database + storage** — open the SQL Editor in your Supabase project, paste in
   the contents of [`schema.sql`](schema.sql), and run it. This creates the tables
   for your boards/cards and a private file storage bucket for images/PDFs/audio,
   all locked to your account only.
3. **Your login** — in **Authentication → Users**, add one user with your email and
   a password. That's what you'll log in with.
4. **Connect the app** — in **Project Settings → API**, copy the *Project URL* and
   the *anon public* key into [`config.js`](config.js), replacing the two
   placeholder values there.

## Hosting it (GitHub Pages)

1. Create a **public** GitHub repository (required for free Pages hosting).
2. Upload every file in this folder to it (drag-and-drop works fine via GitHub's
   web UI — Add file → Upload files).
3. In the repo, go to **Settings → Pages**, set "Deploy from branch" → `main` →
   `/ (root)`, save.
4. GitHub gives you a URL like `https://yourname.github.io/repo-name/` — that's
   your app, reachable from any device. Bookmark it.

Whenever the app's files change, just re-upload the changed ones the same way.

## Running it locally (for testing changes)

```bash
python3 serve.py
```

Then open **http://localhost:5173**. (`serve.py` disables browser caching, so edits
to these files always show up on refresh instead of a stale copy.) Or double-click
**`run.command`**, which does the same thing and opens the browser for you.

## What's in it

- **Boards** — each board is a colored icon tile in the sidebar; hover a tile to see
  its name. Double-click (or right-click) a tile, or click the tile next to the board's
  title, to change its name, color or icon, or delete it. The + tile
  at the bottom makes a new board. Each board remembers its own pan/zoom position.
  Drag a tile up or down to rearrange the boards; the order, colors and icons are saved
  with your boards, so they're the same on every device.
  - There are no sub-boards: every board is a full-size tile. (The `parent_id` column
    in `schema.sql` is left in place but no longer used.)
  - Colors and icons need two columns on the boards table (the `color` and `icon` lines
    in `schema.sql`). Icons are in `icons.js`: Isabel's own drawings first, then Tabler Icons (MIT License).
- **Cards** — add from the toolbar: Notepad, Comment, Checklist, Link, Table, Color
  swatch, Image, Document, Audio, YouTube/Vimeo Video, and Drawing.
  - **PDFs and other documents** show as a card with a file icon in the board's color,
    a title (taken from the file name; click it to rename), the file type and page
    count, and an optional one-line description you can type in.
  - **Links** look the same: a link icon in the board's color, a title (click it to
    rename; without one it shows the website), the address, an optional description,
    and a Visit button. Select the card to see "Change link".
  - Cards have no banner. Click one and drag from anywhere that isn't a control
    (a button, field, link, checkbox or the audio player) to move it. On a video or
    drawing, the first click selects it (so you can drag it); once selected, the next
    click plays the video or draws.
  - Text works in two steps: the first click selects the card, and clicking its text
    again starts editing. A card you just added from the toolbar is ready to type in.
  - **Delete a selected card with the Delete (or Backspace) key.** A "Deleted - Undo"
    bar appears; click Undo to get it back. If you're in the middle of typing in a card,
    Delete edits the text instead: press Escape first to stop editing, then Delete.
    There's also a small trash button on the corner of the selected card for when
    there's no keyboard (e.g. a phone).
  - **Copy, paste and duplicate cards** — click a card and press Cmd+C (Ctrl+C), then
    open any board and press Cmd+V to paste it where your cursor is. Cmd+D duplicates
    the selected card right next to it. Photos and documents get their own copy of the
    file. Copying text inside a note still copies just the text.
  - **Undo and redo** — adding, deleting, moving and resizing cards can be undone with
    Cmd+Z (Ctrl+Z on Windows) or the curved-arrow button in the top bar, and redone with
    Shift+Cmd+Z (Ctrl+Y) or the other arrow. Each board keeps its own history while the
    page is open. While you're typing in a card, Cmd+Z undoes the typing instead.
  - Resize from the bottom-right corner where available.
  - Delete a board with the × next to its name in the sidebar (click once to arm it,
    again to confirm).
  - Dragging and resizing only respond to a plain left-click. Right-click and Ctrl+click
    are ignored, and a drag always ends when the mouse button comes up (or the next time
    the mouse moves with no button held), so nothing can stay "stuck" to the cursor.
  - Drop files from Finder or another app straight onto the board (images, audio
    and PDFs/documents each become the matching card).
  - Drag things straight from a website (Pinterest, Google Images, an article…):
    a picture becomes an image card (the board keeps its own copy when the website
    allows it, otherwise it shows the picture from the website), a link becomes a link
    card (YouTube/Vimeo become video cards), and selected text becomes a note.
  - Copy something and press Cmd+V (Ctrl+V on Windows) on the board: a copied
    image or screenshot becomes an image card, a link becomes a link card (YouTube
    and Vimeo links become video cards), and any other text becomes a notepad. It
    lands where your cursor is. Pasting inside a note or comment just pastes text
    there, as usual.
- **Canvas** — the board shows an arrow cursor. Drag on an empty spot to draw a box and
  select every card it touches; Shift+click adds or removes a card; Cmd+A selects all.
  Everything selected moves, deletes, copies, pastes and duplicates together (and undoes
  together). To move around the board: scroll (two fingers on a trackpad), hold the space
  bar and drag, or drag with the middle mouse button; on a touch screen, drag with a
  finger. Ctrl/Cmd+scroll (or pinch) zooms. The board only reaches as far as your cards
  plus a little room, so you can't scroll your cards out of sight. Drag a card to the edge
  of the screen and the board scrolls that way and grows. The % button in the header
  recenters on your cards (zooming out if needed to show them all).
- **Storage** — your boards, cards, and uploaded files live in Supabase, gated by
  Row Level Security so only your logged-in account can ever read or write them.
- **Shared with the NARM quiz** — the quiz uses the same Supabase project and the
  same web address. The board keeps its own login (separate from the quiz's), and
  only `BOARD_OWNER_EMAIL` in `config.js` can open it; the database enforces the
  same email (the "Board owner only" block at the end of `schema.sql`).
- **Failed saves** — if a change can't be saved, a message appears at the bottom
  of the screen instead of the change quietly disappearing.

## Note on the free tier

Supabase's free tier pauses a project after 7 days with no activity — the app will
just show a connection error until you wake it back up with one click in the
Supabase dashboard. Nothing is lost, it just needs a nudge if you haven't opened
the board in a while.

## Updating the app

Browsers keep a copy of the app's files for a while. When you change any `.js` or
`.css` file, bump the `?v=` number everywhere it appears (in `index.html`, the
`import` lines at the top of `app.js`, `cardTypes.js` and `db.js`) so every device
loads the new version straight away. Keep the number identical in every file.
