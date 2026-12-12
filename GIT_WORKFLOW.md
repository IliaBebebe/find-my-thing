# Git and deployment

| Target | Value |
| --- | --- |
| Local source | C:\Users\user\Desktop\REX_PROJECTS\find-my-thing |
| Branch | main |
| Git remote vps | rex-home-deploy:/srv/git/find-my-thing.git |
| Runtime checkout | /opt/find-my-thing, owned by deploy |
| Service | find-my-thing.service, 127.0.0.1:3616 |
| Public URL | https://find-my-thing.rexcorp.space/ |
| SQLite database | /var/lib/find-my-thing/find-my-thing.sqlite |

## Update

1. Enable the committed hook once with git config core.hooksPath .githooks.
2. Review and commit the intended source changes. Keep .env, local data, SQLite, node_modules, dist and logs outside Git.
3. Run .\scripts\deploy.ps1 from the clean checkout. It checks both worktrees, runs npm run check, pushes vps/main, fast-forwards the server checkout, runs checks on the server and restarts the service.
4. Confirm the HTTPS page and /api/health (expected ok=true and storage=sqlite). First-time provisioning lives in SERVER/scripts/install-find-my-thing.sh.

The server starts with DEMO_MODE=true and stores the shared catalog in its systemd state directory. Updates leave that directory intact. Make an online-consistent backup of the SQLite database before future migrations.

## First room-map deployment

1. Record the current revision and inventory counts. Collect numbers from printed box labels that have no registered box. Put those numbers in `BOX_LABEL_RESERVATIONS` in the server environment as a comma-separated list.
2. Verify a consistent database copy and rehearse the update against it. Check existing box links, item counts and order, photo contents, reserved numbers, and repeated startup. Record the backup path and verification result.
3. Use a maintenance window with writes paused. On the first SQLite startup with the map schema, the application writes a timestamped backup next to the database using `VACUUM INTO`, checks its integrity and compares the box records before migrating. Retain the verified backup outside the runtime checkout.
4. Verify `/api/health` reports `map: true`, then open an existing box link, open the map, and check a location lookup and the installed PWA update. Current clients send a revision when deleting a box. An older client can read the catalog and submit an unchanged set of items. An ambiguous item change or a delete without a revision returns `409 client_update_required`.
5. To roll back before accepting new writes, stop the service and restore the verified pre-migration backup with the previous source revision. If users have written data since the migration, retain the current database and reconcile those records before restoring an older copy.

An unmodified original demo catalog receives the fictional sample map during migration. A catalog with visitor changes starts with an empty map. Existing box keys and known printed reservations take priority over sample numbers.

The hosted service shares the Smart Storage AI provider credentials and settings. It reads them from /etc/find-my-thing.env with mode 0600, outside Git. When rotating the provider credentials, update that file too.
