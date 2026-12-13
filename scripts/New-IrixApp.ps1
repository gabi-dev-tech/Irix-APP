# Creates D:\Documents\Tests\Irix-APP from this project and installs it.
# Run from the folder that already contains the Irix-APP sources:
#   powershell -ExecutionPolicy Bypass -File .\scripts\New-IrixApp.ps1
param(
  [string]$Destination = "D:\Documents\Tests\Irix-APP"
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "npm is not on PATH. Install Node.js LTS and open PowerShell again."
}

$source = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$dest = [System.IO.Path]::GetFullPath($Destination)

if (-not (Test-Path -LiteralPath (Join-Path $source "package.json"))) {
  throw "package.json was not found next to scripts/. Copy the Irix-APP folder first."
}

New-Item -ItemType Directory -Force -Path $dest | Out-Null

$same = $source.TrimEnd("\") -eq $dest.TrimEnd("\")
if (-not $same) {
  & robocopy $source $dest /E /XD node_modules dist .git /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
  if ($LASTEXITCODE -ge 8) {
    throw "robocopy failed with exit code $LASTEXITCODE"
  }
  $global:LASTEXITCODE = 0
}

Set-Location -LiteralPath $dest
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }

npm run test:protocol
if ($LASTEXITCODE -ne 0) { throw "protocol tests failed with exit code $LASTEXITCODE" }

Write-Host ""
Write-Host "Irix-APP ready at $dest"
Write-Host "Dev server:    npm run dev"
Write-Host "PWA build:     npm run build"
Write-Host "PWA preview:   npm run preview"
