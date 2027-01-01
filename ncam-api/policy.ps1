# update --execute prompts interactively in policy.py before plan approval. No skip switch.
# Pass only non-sensitive options. Python reads credentials directly from the console.
$ErrorActionPreference = 'Stop'
$resolvedCache = $null
$tool = Join-Path $PSScriptRoot 'policy.py'
# Windows npm installations may relocate the cache outside LOCALAPPDATA.
# Ask only for its directory, before Python prompts for any credentials.
if (($args -contains 'update' -or $args -contains 'owner' -or $args -contains 'install' -or $args -contains 'recover' -or $args -contains 'recover70' -or $args -contains 'realign89') -and -not $env:npm_config_cache -and
    -not (Get-Command wrangler -CommandType Application -ErrorAction SilentlyContinue) -and
    (Get-Command npx.cmd -ErrorAction SilentlyContinue) -and
    (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    $cache = npm.cmd config get cache
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $resolvedCache = $cache.Trim()
}
try {
    if ($resolvedCache) { $env:npm_config_cache = $resolvedCache }
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py -3.12 -B $tool @args
    } else {
        & python -B $tool @args
    }
    $result = $LASTEXITCODE
} finally {
    if ($resolvedCache) { Remove-Item Env:npm_config_cache }
}
exit $result
