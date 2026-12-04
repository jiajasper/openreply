# Administration

Platform administrators manage sign-in access and workspace membership at `/admin`.
The same login still opens the normal dashboard; platform administration is
separate from each workspace's Owner, Admin, or Member role. Platform status
does not automatically grant membership or campaign access in every workspace.

## Initial setup or upgrade

1. Set `BOOTSTRAP_ADMIN_EMAIL` to the first administrator's email.
2. Run `npm run db:migrate`, then `npm run access:bootstrap` before starting
   the updated web app. Render runs both in its pre-deploy command.
3. Sign in with that email and open **Administration** in the sidebar.

Bootstrap lowercases and trims emails. It imports `ALLOWED_EMAILS` if supplied,
or preserves existing registered emails if the list is empty. Unknown emails
cannot sign in. On a fresh installation only the configured administrator is
admitted unless an initial list is supplied. Bootstrap never modifies a
nonempty admission table, so later deploys cannot restore disabled users or
reset platform roles. Keep at least one functioning administrator login.
Changing `BOOTSTRAP_ADMIN_EMAIL` after initialization does not grant access.

## Onboard a person or another workspace

Under **People & access**, allow the person's email and choose an existing
workspace and role, or let OpenReply create their personal workspace. The
person can then sign in normally by email. They do not need to log in before
you assign their workspace. Ordinary workspace admins can invite only emails
already allowed by a platform administrator.

Under **Workspaces**, create a workspace with its owner's email, then manage
its name and members. Creating a workspace admits a new owner's email without
granting platform administration. Add an existing person to multiple workspaces
with **Add to workspace**. The sidebar selector changes the active workspace
and the server checks membership on every switch. Owners retain their Owner
role; ownership transfer is not part of this interface.

Grant platform administration deliberately in **People & access**. You cannot
disable your own sign-in or remove your own platform-admin role. Disabling
someone's sign-in invalidates their current sessions without deleting their
workspaces, campaigns, or connected Instagram accounts. Re-enabling them
restores sign-in; removed workspace memberships must be added separately.

Workspace MCP keys remain usable independently of a person's login access.
Revoke the relevant keys from the workspace details if their clients should
lose access too. Revocation is immediate and cannot be undone; create a new
key in that workspace's integration settings when needed. This interface
shows key metadata, never tokens or connected-account credentials.

Instagram connection still uses the workspace's normal Connect Instagram
flow and Meta's permissions and app-review requirements. Adding an email here
does not grant it access to a Meta app in development mode.

Lists show up to 200 results. Use search to find people and workspaces.
