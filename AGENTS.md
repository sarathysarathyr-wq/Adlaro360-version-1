<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules (MatchQA, migrated from Bolt, then imported from a code archive)

- Team sign-in is username + password; `src/lib/username.ts` maps each username to a fixed internal login email (never mailed). Why: accounts are admin-provisioned and have no real email addresses.
- Account creation, password changes and removal go through admin-checked server functions in `src/lib/team.functions.ts`; public sign-up is disabled. Why: only admins may add people, and the service-role client must stay server-side.
- Roles live in `user_roles`; access to projects, chat and files is enforced by RLS (`has_role`, `is_team_member`, `is_project_member`). Why: the original app stored plaintext passwords in a public JSON row; the backend now owns authorization.
- Queries chat talks to the database and storage directly from the browser (`src/lib/queryDesk.ts`); author names, reply threading and screenshot counts are filled by database triggers. Why: replaces the old edge function without trusting client-supplied names.
- Product matching runs server-side (`src/lib/match/*`, `src/lib/match.functions.ts`) and is deterministic page parsing, no AI. Why: ported as-is from the Bolt edge function.
- Signed-in screens live under `src/routes/_authenticated/_shell/`, which renders the sidebar as a slide-in drawer (hidden by default, opened from a menu button, closed on every page change; state in `shell-context`); admin-only pages use `requireAdminRoute`. Why: one shared app frame with client-only session.
- Styling is the original MatchQA CSS in `src/styles/matchqa.css` and `src/styles/query-desk.css` (dark by default, `.light` class for light mode). Why: preserves the Bolt look.
- Screenshot records in `qd_screenshot_logs` are written by a database trigger and survive message deletion (message link set to null); only admins may delete them. Why: counts must stay permanent until an admin removes them.
- Shared Google Sheets are stored as links in `sheets` and shown in an in-app iframe; `src/lib/sheets-rules.ts` builds the address (members always get Google's read-only preview, only admins get the editor). Why: no Google API access is needed and view-only for members holds regardless of their Google permissions.
- Screenshot verifications are plain Queries replies whose text ends with a hidden `[screenshot:<id>]` reference, parsed by `src/lib/verification.ts`. Why: no schema change, and the reply trigger flattens `reply_to` to the thread root, so the reference is what ties an answer to the exact screenshot.
