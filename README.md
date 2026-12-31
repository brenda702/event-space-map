# Gridwell

A collaborative design tool that runs in the browser and installs as an app. Draw frames, shapes, vectors and text on an infinite canvas, edit with other people live, turn frames into clickable prototypes, and export to PNG, JPG, SVG or PDF.

Built with React, TypeScript, Vite, Tailwind CSS, Radix (shadcn-style components), Fabric.js, Zustand, Yjs and Supabase.

## Run it locally

You need Node 22 or later and a Supabase project.

```bash
npm install
cp .env.example .env.local   # then fill in the two values
npm run dev
```

## Set up the database

The SQL in `supabase/migrations` creates every table, index, trigger, security policy, storage bucket and Realtime rule.

1. Install the [Supabase CLI](https://supabase.com/docs/guides/cli) and link your project: `supabase link --project-ref YOUR-REF`
2. Apply the migrations: `supabase db push`. You can also paste the files, in order, into the SQL editor.
3. Deploy the two server functions. They check callers themselves, so JWT verification is off at the gateway:

   ```bash
   supabase functions deploy finalize-upload --no-verify-jwt
   supabase functions deploy shared-assets --no-verify-jwt
   ```

4. In the dashboard, open **Authentication > URL Configuration**. Set **Site URL** to where the app is hosted and add `https://YOUR-SITE/**` under **Redirect URLs**. Add `http://localhost:5173/**` for local work. Confirmation and password reset links go to the wrong place until this is done.
5. Set up **Authentication > SMTP Settings** before inviting anyone. Supabase's built-in mailer only sends to members of your Supabase organisation, a few messages an hour.
6. Optional: turn on Google under **Authentication > Sign In / Providers**. The app shows its Google button only when this is on.

## Deploy

Import the repository in Vercel. `vercel.json` sets the build, routing and security headers. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as environment variables for every environment, then deploy. Each push to `main` updates the live site.

If you host Supabase on your own domain, add that domain to `connect-src` in `vercel.json`.

## Tests

| Command | What it covers | Needs |
| --- | --- | --- |
| `npm test` | Geometry, auto layout, components, undo and merging | Node |
| `npm run test:db` | Every security rule, run against the real migrations | PostgreSQL 16+ installed |
| `npm run test:e2e` | Whole workflows in Chromium: drawing, saving, live editing, offline recovery, sharing, export | PostgreSQL and `npx playwright install chromium` |

The browser tests use a small stand-in for Supabase in `tests/stack`. It runs the real migrations, policies and edge functions on a real PostgreSQL server; only the HTTP and WebSocket layers are simplified. Set `CHROME_PATH` to use an installed Chrome, or `PG_BIN` if PostgreSQL is somewhere unusual.

## How it works

- **Document.** Each page is a Yjs document: a map of layers, each a map of properties. Two people changing different properties of one layer both keep their change. `src/features/editor/model/doc.ts` is the only place that writes to it, and undo covers only your own edits.
- **Canvas.** Fabric.js owns the canvas, viewport, culling and text editing. One renderer (`render/renderer.ts`) draws layers for the editor, thumbnails, exports, version previews and prototypes. Selection handles and guides live on a second canvas, so hovering never repaints artwork.
- **Live editing.** Changes are batched every 70 ms and sent over a private Supabase channel, `doc:<page>`. Presence, cursors and change notices use `file:<file>`. Cursor positions are never written to the database.
- **Saving.** Edits save 1.5 seconds after you pause. A save that finds a newer copy merges it and tries again. IndexedDB keeps a copy on the device, which covers crashes and offline work.
- **Components.** An instance stores only what differs from its main component, so edits to the main flow through while overrides stay.
- **Permissions.** PostgreSQL Row Level Security decides everything. The interface hides what you cannot do, but does not enforce it.

### Roles

| | View and comment | Edit | Share, trash, change access |
| --- | --- | --- | --- |
| File viewer, workspace viewer | Yes | | |
| File editor, workspace editor | Yes | Yes | |
| File owner, workspace owner or admin | Yes | Yes | Yes |

A file owner can also switch on **Anyone can view this file** under Share. Visitors then see it read-only without an account, at `/file/<id>`. To list a workspace's public files on the home page, run this once in the SQL editor:

```sql
update private.site set home_workspace = 'WORKSPACE-ID';
```

Drafts are private to their owner until shared. A file set to restricted is hidden from the rest of its workspace, including its admins.

## Known limits

- PDF export places a high-resolution image on the page. Use SVG when you need vectors.
- When two people edit the same text layer at the same moment, the last edit wins for that layer.
- Someone whose access is removed while connected can receive live updates until their session token renews, up to an hour. They cannot save, and cannot open the file again.
- Layer blur depends on canvas filters, which some older Safari versions lack.
- Phones get a preview with comments and prototypes. Editing needs a tablet or computer.
