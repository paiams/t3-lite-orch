$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

$node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) {
    [Console]::Error.WriteLine('Node.js 22 or later is required. Install it from https://nodejs.org/ and make sure node is on PATH.')
    exit 1
}

$version = & $node.Source --version
if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
    [Console]::Error.WriteLine('Node.js 22 or later is required. Upgrade Node.js at https://nodejs.org/ and check node --version.')
    exit 1
}

if ($args.Count -eq 0) {
    $args = @('install')
}

& $node.Source (Join-Path $PSScriptRoot 'bin/cli.mjs') @args
exit $LASTEXITCODE
