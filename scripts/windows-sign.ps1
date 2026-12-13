# Run with PowerShell 7 on the Windows release computer.
[CmdletBinding()]
param(
    [ValidateSet('Check','Sign','Verify')] [string]$Mode='Check',
    [ValidatePattern('^[a-fA-F0-9]{40}$')] [string]$Thumbprint,
    [string]$SignTool,
    [ValidateSet('CurrentUser','LocalMachine')] [string]$Store='CurrentUser'
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $root
$paths=@(
    'Windows/クリエイター用/GAME-PORTAL.exe',
    'Windows/プレイ用/GAME-PORTAL-PLAY.exe',
    'HTML/プレイ用/起動補助/_runtime/GAME-PORTAL-WINDOWS.exe',
    'HTML/クリエイター用/起動補助/_runtime/GAME-PORTAL-WINDOWS.exe'
)
function Assert-PortalFiles([string]$Folder) {
    $actual=@(Get-ChildItem -LiteralPath (Join-Path $Folder Windows),(Join-Path $Folder HTML) -Filter *.exe -File -Recurse)
    if($actual.Count -ne $paths.Count){throw 'Unexpected number of executables'}
    foreach($path in $paths){
        $file=Get-Item -LiteralPath (Join-Path $Folder $path)
        if($file.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected link: $path"}
    }
    if((Get-FileHash (Join-Path $Folder $paths[2])).Hash -ne (Get-FileHash (Join-Path $Folder $paths[3])).Hash){throw 'Helper copies differ'}
}
function Test-PortalSignatures([string]$Folder){
    Assert-PortalFiles $Folder
    $invalid=0
    foreach($path in $paths){
        $file=Join-Path $Folder $path
        $sig=Get-AuthenticodeSignature -LiteralPath $file
        Write-Host "$path  $($sig.Status)"
        if($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or
           !$sig.TimeStamperCertificate -or ($Thumbprint -and $sig.SignerCertificate.Thumbprint -ne $Thumbprint)){
            $invalid++
        } elseif($Mode -ne 'Check'){
            & $SignTool verify /pa /all /tw $file
            if($LASTEXITCODE){throw "Verification failed: $path"}
        }
    }
    if($invalid){throw "$invalid missing or invalid timestamped signatures. Do not publish as signed."}
}
if($Mode -eq 'Check'){Test-PortalSignatures $root;return}
if(!$Thumbprint){throw 'Specify the approved publisher certificate thumbprint.'}
if(!$SignTool){
    $SignTool=Get-ChildItem "${env:ProgramFiles(x86)}/Windows Kits/10/bin/*/x64/signtool.exe" -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
$localTool=Join-Path $root '.tools/sdk-10.0.26100.9457/bin/10.0.26100.0/x64/signtool.exe'
if(!$SignTool -and (Test-Path -LiteralPath $localTool)){$SignTool=$localTool}
if(!$SignTool){throw 'Install Windows SDK Signing Tools or supply -SignTool.'}
$toolSignature=Get-AuthenticodeSignature -LiteralPath $SignTool
if($toolSignature.Status -ne 'Valid' -or $toolSignature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation,'){throw 'Expected Microsoft-signed SignTool'}
if($Mode -eq 'Verify'){Test-PortalSignatures $root;return}
$cert=Get-ChildItem "Cert:\$Store\My" -CodeSigningCert | Where-Object Thumbprint -eq $Thumbprint
if(!$cert -or !$cert.HasPrivateKey -or !$cert.Verify()){throw 'Valid code signing certificate with private key required'}
if((git status --porcelain -- Windows HTML LICENSE) -or $LASTEXITCODE){throw 'Commit and review all distribution changes first'}
$revision=git rev-parse --verify HEAD
if($LASTEXITCODE){throw 'Missing source revision'}
$stage=Join-Path $root ('offline-release/signing-'+[guid]::NewGuid())
New-Item -ItemType Directory -Path $stage | Out-Null
$inputZip=Join-Path $stage 'unsigned.zip'
git archive --format=zip "--output=$inputZip" $revision -- Windows HTML
if($LASTEXITCODE){throw 'Archive failed'}
$work=Join-Path $stage 'work'
Expand-Archive -LiteralPath $inputZip -DestinationPath $work
Assert-PortalFiles $work
$options=@('sign','/sha1',$Thumbprint,'/fd','SHA256','/tr','http://timestamp.digicert.com','/td','SHA256')
if($Store -eq 'LocalMachine'){$options+='/sm'}
foreach($path in $paths[0..2]){
    $target=Join-Path $work $path
    if((Get-AuthenticodeSignature -LiteralPath $target).Status -ne 'NotSigned'){throw "Expected unsigned input: $path"}
    & $SignTool @options $target
    if($LASTEXITCODE){throw "Signing failed: $path"}
}
Copy-Item -LiteralPath (Join-Path $work $paths[2]) -Destination (Join-Path $work $paths[3]) -Force
Test-PortalSignatures $work
$zip=Join-Path $stage "candidate.zip"
Compress-Archive -LiteralPath (Join-Path $work Windows),(Join-Path $work LICENSE) -DestinationPath $zip
# Validate the exact archive that will be distributed, including both roles.
$extracted=Join-Path $stage 'extracted'
Expand-Archive -LiteralPath $zip -DestinationPath $extracted
$archived=@(Get-ChildItem -LiteralPath $extracted -Recurse -File -Filter '*.exe')
if($archived.Count -ne 2){throw 'Unexpected Windows ZIP contents'}
foreach($path in $paths[0..1]){
    $copy=Join-Path $extracted $path
    if((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath (Join-Path $work $path)).Hash){
        throw "Signed ZIP mismatch: $path"
    }
    & $SignTool verify /pa /all /tw $copy
    if($LASTEXITCODE){throw "ZIP signature verification failed: $path"}
}
$zip=(Rename-Item -LiteralPath $zip -NewName "GAME-PORTAL-Windows-$($revision.Substring(0,8)).zip" -PassThru).FullName
Get-FileHash -LiteralPath $zip
Write-Host "Verified files: $work"
