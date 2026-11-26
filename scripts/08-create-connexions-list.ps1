# 08-create-connexions-list.ps1
#
# Creates the sign-in log this app needs for the Admin dashboard's "traffic"
# tile (see src/pages/AdminDashboardPage.tsx):
#   - Tresorerie_Connexions : one row per successful sign-in — who, and when.
#
# This is a log, not a master list: rows are only ever created, never
# updated or deleted by the app.
#
# Safe to re-run: skips any list/field that already exists instead of failing.
# Does NOT touch permissions (run 02-style permission scripts separately).
#
# Usage (in PowerShell 7 -> pwsh):
#   .\scripts\08-create-connexions-list.ps1
#   .\scripts\08-create-connexions-list.ps1 -ClientId "<entra-app-id>"   # if PnP asks for one

param(
    [string]$SiteUrl = "https://demobank.sharepoint.com/sites/Tresorie-Liquidite",
    [string]$ClientId
)

$ErrorActionPreference = "Stop"
Import-Module PnP.PowerShell

$connectArgs = @{ Url = $SiteUrl; Interactive = $true }
if ($ClientId) { $connectArgs.ClientId = $ClientId }
Connect-PnPOnline @connectArgs

function Ensure-List {
    param([string]$Title, [string]$Template = "GenericList")
    $existing = Get-PnPList -Identity $Title -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Host "  list '$Title' already exists, skipping creation" -ForegroundColor Yellow
        return $existing
    }
    $list = New-PnPList -Title $Title -Template $Template -OnQuickLaunch
    Write-Host "  created list '$Title'" -ForegroundColor Green
    return $list
}

function Ensure-Field {
    param([string]$ListTitle, [string]$FieldXml, [string]$FieldDisplayName)
    $existing = Get-PnPField -List $ListTitle -Identity $FieldDisplayName -ErrorAction SilentlyContinue
    if ($existing) {
        Write-Host "    field '$FieldDisplayName' already exists, skipping" -ForegroundColor Yellow
        return
    }
    Add-PnPFieldFromXml -List $ListTitle -FieldXml $FieldXml | Out-Null
    Write-Host "    added field '$FieldDisplayName'" -ForegroundColor Green
}

# --- Tresorerie_Connexions -------------------------------------------------
Write-Host "`n=== Tresorerie_Connexions ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Connexions" | Out-Null

Ensure-Field -ListTitle "Tresorerie_Connexions" -FieldDisplayName "Email" -FieldXml @'
<Field Type="Text" Name="Email" DisplayName="Email" Required="TRUE" />
'@

Ensure-Field -ListTitle "Tresorerie_Connexions" -FieldDisplayName "Role" -FieldXml @'
<Field Type="Text" Name="Role" DisplayName="Role" Required="FALSE" />
'@

Ensure-Field -ListTitle "Tresorerie_Connexions" -FieldDisplayName "DateConnexion" -FieldXml @'
<Field Type="DateTime" Name="DateConnexion" DisplayName="DateConnexion" Required="TRUE" Format="DateTime" />
'@

Write-Host "`nDone. Tresorerie_Connexions exists. Next steps:" -ForegroundColor Green
Write-Host "  1. Run 'pac code add-data-source' for Tresorerie_Connexions so the app can generate its model/service."
Write-Host "  2. Wire src/App.tsx's resolveIdentity/resolveRoleForEmail success paths to write one row per sign-in"
Write-Host "     (fire-and-forget, same pattern as triggerOperationReminder), and add the traffic tile to"
Write-Host "     src/pages/AdminDashboardPage.tsx once the generated service exists."
Write-Host "  3. Consider a retention/cleanup policy for this list — it grows one row per sign-in forever otherwise."
