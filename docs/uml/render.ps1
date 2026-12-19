# Render docs/uml/*.puml to SVG + PNG (150 DPI).
# Usage: powershell -ExecutionPolicy Bypass -File docs/uml/render.ps1
# NOTE: keep this file ASCII-only; Windows PowerShell 5.1 reads .ps1 as ANSI by default.
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$jar = Join-Path $env:TEMP 'plantuml.jar'
$out = Join-Path $here 'out'

if (-not (Test-Path $jar)) {
  Write-Host '[uml] downloading plantuml.jar to temp ...'
  Invoke-WebRequest -Uri 'https://github.com/plantuml/plantuml/releases/latest/download/plantuml.jar' -OutFile $jar
}

New-Item -ItemType Directory -Force -Path $out | Out-Null

$files = Get-ChildItem $here -Filter *.puml | Select-Object -ExpandProperty FullName
if (-not $files) { throw "No .puml files found in $here" }

Write-Host '[uml] rendering SVG ...'
foreach ($f in $files) {
  & java -jar $jar -charset UTF-8 -tsvg -o $out $f
  if ($LASTEXITCODE -ne 0) { throw "PlantUML SVG failed: $f (exit $LASTEXITCODE)" }
}

Write-Host '[uml] rendering PNG (150 DPI) ...'
foreach ($f in $files) {
  & java -jar $jar -charset UTF-8 -tpng -Sdpi=150 -o $out $f
  if ($LASTEXITCODE -ne 0) { throw "PlantUML PNG failed: $f (exit $LASTEXITCODE)" }
}

Write-Host "[uml] done. output: $out"
Get-ChildItem $out | Select-Object Name, Length
