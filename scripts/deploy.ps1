$ErrorActionPreference = 'Stop'
$runtime = '/opt/find-my-thing'
$publicUrl = 'https://find-my-thing.rexcorp.space'
$helper = Join-Path $env:USERPROFILE 'Desktop\SERVER\scripts\invoke-home-root.ps1'

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  $localStatus = git status --porcelain
  if ($LASTEXITCODE -ne 0) { throw 'Could not inspect local Git status.' }
  if ($localStatus) { throw "Local worktree is dirty. $localStatus" }
  $localBranch = git branch --show-current
  if ($LASTEXITCODE -ne 0 -or $localBranch -ne 'main') { throw 'Deploy from main.' }

  $serverStatus = ssh -o BatchMode=yes rex-home-deploy "git -C $runtime status --porcelain"
  if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the server worktree.' }
  if ($serverStatus) { throw "Server worktree is dirty. $serverStatus" }
  if (!(Test-Path -LiteralPath $helper)) { throw "Missing server helper $helper" }

  npm.cmd run check
  if ($LASTEXITCODE -ne 0) { throw 'Local checks failed.' }
  git push vps main
  if ($LASTEXITCODE -ne 0) { throw 'Git push failed.' }

  $deployScript = @'
set -euo pipefail
cd /opt/find-my-thing
test -z "$(runuser -u deploy -- git status --porcelain)"
test "$(runuser -u deploy -- git branch --show-current)" = main
test "$(runuser -u deploy -- git remote get-url origin)" = /srv/git/find-my-thing.git
runuser -u deploy -- git pull --ff-only
runuser -u deploy -- npm ci --include=dev
runuser -u deploy -- npm run check
systemctl restart find-my-thing.service
systemctl is-active find-my-thing.service
curl --noproxy '*' -fsS --retry 5 --retry-connrefused --retry-delay 1 --max-time 10 http://127.0.0.1:3616/api/health |
  jq -e '.ok == true and .storage == "sqlite"'
'@
  $taskScript = Join-Path $env:TEMP ('find-my-thing-deploy-' + [guid]::NewGuid().ToString('N') + '.sh')
  try {
    [IO.File]::WriteAllText($taskScript, $deployScript)
    & $helper -ScriptPath $taskScript
  } finally { Remove-Item -LiteralPath $taskScript -ErrorAction SilentlyContinue }

  curl.exe --fail --max-time 30 --silent --show-error -o NUL -w "%{http_code}\n" "$publicUrl/"
  if ($LASTEXITCODE -ne 0) { throw 'Public page check failed.' }
  $response = curl.exe --fail --max-time 30 --silent --show-error "$publicUrl/api/health"
  if ($LASTEXITCODE -ne 0) { throw 'Public health check failed.' }
  $health = $response | ConvertFrom-Json
  if (!$health.ok -or $health.storage -ne 'sqlite') { throw 'Unexpected public storage health.' }
  $health | ConvertTo-Json -Compress
} finally { Pop-Location }
