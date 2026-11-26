# 01-discover-sharepoint.ps1
# READ-ONLY. Changes nothing. Run this first to get the exact group names
# and confirm the target lists exist before touching any permissions.
#
# Usage (in PowerShell 7 -> pwsh):
#   .\scripts\01-discover-sharepoint.ps1
#   .\scripts\01-discover-sharepoint.ps1 -ClientId "<entra-app-id>"   # if PnP asks for one

param(
    [string]$SiteUrl = "https://demobank.sharepoint.com/sites/Tresorie-Liquidite",
    [string]$ClientId
)

$ErrorActionPreference = "Stop"
Import-Module PnP.PowerShell

$connectArgs = @{ Url = $SiteUrl; Interactive = $true }
if ($ClientId) { $connectArgs.ClientId = $ClientId }
Connect-PnPOnline @connectArgs

Write-Host "`n=== SHAREPOINT GROUPS (copy the exact Title values) ===" -ForegroundColor Cyan
Get-PnPGroup | Select-Object Id, Title, LoginName | Format-Table -AutoSize

Write-Host "`n=== TRESORERIE LISTS ===" -ForegroundColor Cyan
Get-PnPList |
    Where-Object { $_.Title -like "*resorerie*" -or $_.Title -like "*resorie*" } |
    Select-Object Title, Id, ItemCount, HasUniqueRoleAssignments |
    Format-Table -AutoSize

Write-Host "`n=== CURRENT PERMISSIONS PER LIST ===" -ForegroundColor Cyan
foreach ($name in @("Tresorerie_Soumissions_Agences", "Tresorerie_Mouvements", "Tresorerie_Historique")) {
    Write-Host "`n--- $name ---" -ForegroundColor Yellow
    try {
        $list = Get-PnPList -Identity $name -Includes RoleAssignments -ErrorAction Stop
        Write-Host ("Unique permissions (inheritance broken): {0}" -f $list.HasUniqueRoleAssignments)
        foreach ($ra in $list.RoleAssignments) {
            Get-PnPProperty -ClientObject $ra -Property Member, RoleDefinitionBindings | Out-Null
            $roles = ($ra.RoleDefinitionBindings | ForEach-Object { $_.Name }) -join ", "
            "{0,-45} => {1}" -f $ra.Member.Title, $roles
        }
    }
    catch {
        Write-Host "NOT FOUND or unreadable: $($_.Exception.Message)" -ForegroundColor Red
    }
}

Write-Host "`nDone. Nothing was modified." -ForegroundColor Green
