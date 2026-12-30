# Install one explicitly supplied Windows Opensky installer. The one-click NSIS
# package installs per user. Compare the SHA-256 from the private repo first.
param(
  [Parameter(Mandatory)][string]$Installer,
  [Parameter(Mandatory)][string]$Sha256
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
  throw 'This command is for Windows.'
}
if ($Sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'Supply the 64-character SHA-256.' }
$file = Get-Item -LiteralPath $Installer -Force
if ($file.PSIsContainer -or $file.Extension -ne '.exe') {
  throw 'Supply the Setup executable downloaded from the private repository.'
}
$actual = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
if ($actual -ne $Sha256.ToUpperInvariant()) {
  throw 'The installer checksum does not match. Nothing was installed.'
}
$knownFolder = [IO.Path]::GetFolderPath([Environment+SpecialFolder]::UserProfile)
if (!$file.FullName.StartsWith($knownFolder, [StringComparison]::OrdinalIgnoreCase)) {
  Write-Warning 'You supplied a file outside your user folder. Continue only if you trust where it came from.'
}
$result = Start-Process -FilePath $file.FullName -ArgumentList '/S' -Wait -PassThru
if ($result.ExitCode -ne 0) { throw "Windows installer exited with $($result.ExitCode)." }
$installed = Join-Path $env:LOCALAPPDATA 'Programs\Opensky\Opensky.exe'
if (!(Test-Path -LiteralPath $installed -PathType Leaf)) {
  throw 'Installer finished, but the default Opensky app path was not found.'
}
Write-Host "Opensky installed to $installed"
