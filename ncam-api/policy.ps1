# Pass only non-sensitive options. Python reads credentials directly from the console.
$ErrorActionPreference = 'Stop'
$tool = Join-Path $PSScriptRoot 'policy.py'
if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3.12 -B $tool @args
} else {
    & python -B $tool @args
}
exit $LASTEXITCODE
