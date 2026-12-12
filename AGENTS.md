# Find My Thing Agent Notes

Find My Thing is a public inventory service. Source belongs in C:\Users\user\Desktop\REX_PROJECTS\find-my-thing. Nginx, systemd and service inventory belong in C:\Users\user\Desktop\SERVER.

## Data boundary

- Find My Thing uses its own SQLite database at /var/lib/find-my-thing/find-my-thing.sqlite. Preserve visitor data during deploys.
- Keep personal Smart Storage data, environment files, credentials, backups and uploaded photos out of this project and its server runtime.
- Initial inventory must be fictional and created through the application's initialization code. For a database migration, make and verify a timestamped, online-consistent backup before applying it.

## Deployment

- Source is Git main. Enable the committed pre-push check with git config core.hooksPath .githooks.
- Run npm run check before deployment. Keep runtime files, dist, node_modules, .env, SQLite and logs out of Git.
- Push to vps, fast-forward the clean worktree in /opt/find-my-thing as deploy, rebuild on the server and restart find-my-thing.service with the SERVER root helper.
- Verify the public page and /api/health at https://find-my-thing.rexcorp.space/ and check the new service's status.
