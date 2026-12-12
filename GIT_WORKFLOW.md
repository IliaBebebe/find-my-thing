# Git and deployment

| Target | Value |
| --- | --- |
| Local source | C:\Users\user\Desktop\REX_PROJECTS\find-my-thing |
| Branch | main |
| Git remote vps | rex-home-deploy:/srv/git/find-my-thing.git |
| Runtime checkout | /opt/find-my-thing, owned by deploy |
| Service | find-my-thing.service, 127.0.0.1:3616 |
| Public URL | https://find-my-thing.rexcorp.space/ |
| Demo database | /var/lib/find-my-thing/find-my-thing.sqlite |

## Update

1. Enable the committed hook once with git config core.hooksPath .githooks.
2. Review and commit the intended source changes. Keep .env, local data, SQLite, node_modules, dist and logs outside Git.
3. Run .\scripts\deploy.ps1 from the clean checkout. It checks both worktrees, runs npm run check, pushes vps/main, fast-forwards the server checkout, runs checks on the server and restarts the demo service.
4. Confirm the HTTPS page and /api/health (expected ok=true and storage=sqlite). First-time provisioning lives in SERVER/scripts/install-find-my-thing.sh.

The server starts with DEMO_MODE=true and stores viewable, editable demo records in its systemd state directory. Updates leave that directory intact. Make an online-consistent backup of the demo SQLite database before future migrations.

The hosted demo shares the Smart Storage AI provider credentials and settings. The demo reads them from /etc/find-my-thing.env with mode 0600, outside Git. When rotating the provider credentials, update that file too.
