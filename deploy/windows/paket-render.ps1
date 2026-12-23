# Membuat paket "Motion Render" (zip) untuk komputer Windows anggota tim. Hasilnya ditaruh di
# <MOTION_STATE_DIR>/program/motion-render.zip di server (atau tunjuk lewat MOTION_RENDER_PROGRAM).
#   deploy\windows\paket-render.ps1 -Server https://domain -Ffmpeg <ffmpeg.exe versi 7+> -Keluar <folder>
param([Parameter(Mandatory)][string]$Server, [Parameter(Mandatory)][string]$Ffmpeg, [Parameter(Mandatory)][string]$Keluar, [string]$NodeVersi = '22.21.1')
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
if ($Server -notmatch '^https?://[A-Za-z0-9.:-]+$') { throw 'Server harus alamat tanpa garis miring di akhir' }
$src = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path 'apps\agen-render'
New-Item -ItemType Directory -Force $Keluar | Out-Null
$isi = Join-Path $Keluar 'Motion Render'
New-Item -ItemType Directory -Force $isi | Out-Null
$node = Join-Path $isi 'node.exe'
if (-not (Test-Path $node)) {
    Invoke-WebRequest "https://nodejs.org/dist/v$NodeVersi/win-x64/node.exe" -OutFile $node -UseBasicParsing
}
$sums = (Invoke-WebRequest "https://nodejs.org/dist/v$NodeVersi/SHASUMS256.txt" -UseBasicParsing).Content
$mau = ([regex]"([0-9a-f]{64})\s+win-x64/node\.exe").Match($sums).Groups[1].Value
if ((Get-FileHash $node -Algorithm SHA256).Hash -ne $mau.ToUpper()) { Remove-Item $node; throw 'node.exe tidak cocok dengan sidik resminya' }
Copy-Item $Ffmpeg (Join-Path $isi 'ffmpeg.exe') -Force
Copy-Item (Join-Path $src 'agen.mjs'), (Join-Path $src 'Motion Render.cmd'), (Join-Path $src 'BACA-DULU.txt') $isi -Force
[IO.File]::WriteAllText((Join-Path $isi 'server.json'), (ConvertTo-Json @{ server = $Server }))
$zip = Join-Path $Keluar 'motion-render.zip'
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path $isi -DestinationPath $zip -CompressionLevel Optimal
Get-Item $zip | Select-Object FullName, Length
