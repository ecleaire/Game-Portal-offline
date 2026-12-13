# Run on a GitHub-hosted Windows runner before submission and after signing.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Folder,
    [Parameter(Mandatory)][ValidateSet('Unsigned','Signed')][string]$State,
    [string]$Publisher
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$version=(Get-Content -LiteralPath "$PSScriptRoot/../desktop/desktop.json" -Raw | ConvertFrom-Json).version
$names=@('GAME-PORTAL.exe','GAME-PORTAL-PLAY.exe')
$items=@(Get-ChildItem -LiteralPath $Folder -Force)
if($items.Count -ne 2){throw 'The signing artifact must contain exactly two files.'}
foreach($name in $names){
    $file=Get-Item -LiteralPath (Join-Path $Folder $name)
    if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw "Unexpected link or directory: $name"}
    $meta=$file.VersionInfo
    if($meta.ProductName -cne 'GAME PORTAL' -or $meta.ProductVersion -cne $version -or $meta.OriginalFilename -cne $name){throw "Wrong edition or version: $name"}
    $sig=Get-AuthenticodeSignature -LiteralPath $file.FullName
    if($State -eq 'Unsigned'){
        if($sig.Status -ne 'NotSigned'){throw "Expected unsigned input: $name"}
    }elseif(!$Publisher -or $sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or
             !$sig.TimeStamperCertificate -or $sig.SignerCertificate.Subject -ne $Publisher){
        throw "Invalid signature, timestamp or publisher: $name"
    }
    Write-Host "$name $version $($sig.Status) $((Get-FileHash -LiteralPath $file.FullName).Hash)"
}
