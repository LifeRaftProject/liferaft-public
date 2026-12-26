# Copies the Raspberry Pi's memory card into a file, writes a new one, or puts
# the old one back. "1 Copy the old card.cmd", "2 Write the new card.cmd" and
# "3 Put the old card back.cmd" start it.
#
#   card.ps1 look
#   card.ps1 copy  [-Folder card] [-Pretend FILE]
#   card.ps1 write [-Folder card] [-Pretend FILE]
#   card.ps1 back  [-Folder card] [-Pretend FILE]
#   card.ps1 fresh -Folder FOLDER [-Pretend FILE]    a card for somebody else, see tools/gift-card.sh
#
# Windows lets only administrators read a whole card, so it asks first. Copying
# never changes the card. The other two erase it, after a word has been typed.
param(
    [Parameter(Mandatory = $true)][ValidateSet("look", "copy", "write", "back", "fresh")][string]$What,
    [string]$Folder = "",
    [string]$Pretend = ""
)
$ErrorActionPreference = "Stop"
if (-not $Folder) { $Folder = Join-Path $PSScriptRoot "..\..\card" }
# Without the last backslash, which would swallow the quotation mark after it. The new window needs the whole path.
$Folder = [IO.Path]::GetFullPath($Folder).TrimEnd("\")
$me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
$admin = $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin -and -not $Pretend -and $What -ne "look") {
    Write-Host "Windows asks now whether PowerShell may make changes. Choose Yes."
    try {
        $window = Start-Process powershell.exe -Verb RunAs -PassThru -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", $What, "-Folder", "`"$Folder`""
    } catch {
        Write-Host "Windows didn't get a Yes, so nothing was done."
        exit 1
    }
    Write-Host "It goes on in the new window. This one closes by itself when that is done."
    # So that whoever started this learns how it went.
    $status = 1
    try {
        $null = $window.Handle
        $window.WaitForExit()
        if ($null -ne $window.ExitCode) { $status = $window.ExitCode }
    } catch {
        Write-Host "What came of it is in the other window."
    }
    exit $status
}
$host.UI.RawUI.WindowTitle = "Life Raft: $What"
$failed = 0
try {
    New-Item -ItemType Directory -Force $Folder | Out-Null
    $Folder = (Resolve-Path $Folder).Path
    Add-Type -Path (Join-Path $PSScriptRoot "Card.cs") -ReferencedAssemblies System.Core
    switch ($What) {
        "look" { [LifeRaft.Work]::Look() }
        "copy" {
            Write-Host "This saves everything on the memory card as a file on this computer. The card itself stays as it is.`n"
            [LifeRaft.Work]::Copy($Folder, $Pretend)
        }
        "write" {
            Write-Host "This puts Life Raft 2 on the memory card.`n"
            [LifeRaft.Work]::Write($Folder, $Pretend, "ERASE")
            Write-Host "Then put it into the Raspberry Pi and plug in the power. `"START HERE.html`" in this folder has the next steps:`n$Folder"
            Write-Host "If its Wi-Fi doesn't show up within five minutes, put the card back into this computer and open the file `"What happened`" on it."
        }
        "fresh" {
            Write-Host "This puts Life Raft on a memory card.`n"
            [LifeRaft.Work]::Fresh($Folder, $Pretend, "ERASE")
            Write-Host "Then put it into the Raspberry Pi and plug in the power. The printed sheet has the next steps."
        }
        "back" {
            Write-Host "This puts the old system back on the memory card, as it was when you copied it.`n"
            [LifeRaft.Work]::Back($Folder, $Pretend, "BACK")
        }
    }
} catch {
    $why = $_.Exception
    while ($why.InnerException) { $why = $why.InnerException }
    Write-Host "`n$($why.Message)" -ForegroundColor Yellow
    if ($why -isnot [LifeRaft.Trouble]) { Write-Host $why.ToString() }
    $failed = 1
}
if (-not $Pretend -and $What -ne "look") { Read-Host "`nPress Enter to close this window" | Out-Null }
exit $failed
