# Windows PowerShell 5.1 / PowerShell 7. Never execute the selected file.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference='Stop'
$file=Get-Item -LiteralPath $Exe
if($file.PSIsContainer -or $file.Extension -ne '.exe'){throw '配布された EXE を指定してください。'}
$hash=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
$sig=Get-AuthenticodeSignature -LiteralPath $file.FullName
$state=try{(Get-MpComputerStatus -ErrorAction Stop).SmartAppControlState}catch{'取得できません'}
[pscustomobject]@{
    File=$file.Name
    SHA256=$hash
    Signature=$sig.Status.ToString()
    SmartAppControl=$state
} | Format-List
$log='Microsoft-Windows-CodeIntegrity/Operational'
try{
    $info=Get-WinEvent -ListLog $log -ErrorAction Stop
    if(!$info.IsEnabled){Write-Warning 'ログが無効です。';return}
    $query=@{LogName=$log;Id=3077,3033,3076;StartTime=(Get-Date).AddDays(-45)}
    $events=@(Get-WinEvent -FilterHashtable $query -ErrorAction Stop | ForEach-Object {
        $xml=[xml]$_.ToXml()
        $data=@{}
        foreach($item in $xml.Event.EventData.Data){$data[$item.GetAttribute('Name')]=$item.InnerText}
        $path=[string]$data['FileNameBuffer']
        $process=[string]$data['ProcessNameBuffer']
        $name=($path -split '[\\/]')[-1]
        $hostName=($process -split '[\\/]')[-1]
        if($file.Name -in @($name,$hostName) -or $path -match 'GamePortalDesktop[\\/]'){
            [pscustomobject]@{Time=$_.TimeCreated;Event=$_.Id;File=$name;Process=$hostName}
        }
    })
    if(!$events.Count){Write-Output '関連する記録はありません。原因は特定できません。';return}
    $events | Select-Object -First 10 | Format-Table -AutoSize
    Write-Output '同名ファイルの記録を含みます。警告の時刻と照合してください。3076 は監査記録です。'
}catch{
    if($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*'){Write-Output '対象期間の記録がありません。';return}
    Write-Warning '記録を読み取れません。Windows の保護履歴と警告に表示されたファイル名を確認してください。'
}
