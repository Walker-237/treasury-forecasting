# 04-create-agences-list.ps1
#
# Creates the Agence master list plus a lookup field on Tresorerie_Utilisateurs:
#   - Tresorerie_Agences      : simple named list of agences (organizational
#                                label only, see GestionUtilisateursPage.tsx —
#                                does not scope or filter any submission data)
#   - Tresorerie_Utilisateurs : gains an "Agence" lookup field pointing at
#                                Tresorerie_Agences.Title
#
# Safe to re-run: skips any list/field that already exists instead of failing.
# Does NOT touch permissions (run 02-style permission scripts separately).
#
# Usage (in PowerShell 7 -> pwsh):
#   .\scripts\04-create-agences-list.ps1
#   .\scripts\04-create-agences-list.ps1 -ClientId "<entra-app-id>"   # if PnP asks for one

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

# --- Tresorerie_Agences --------------------------------------------------
Write-Host "`n=== Tresorerie_Agences ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Agences" | Out-Null

Ensure-Field -ListTitle "Tresorerie_Agences" -FieldDisplayName "Actif" -FieldXml @'
<Field Type="Boolean" Name="Actif" DisplayName="Actif" Required="TRUE">
  <Default>1</Default>
</Field>
'@

# --- Tresorerie_Utilisateurs: Agence lookup -------------------------------
Write-Host "`n=== Tresorerie_Utilisateurs (Agence lookup) ===" -ForegroundColor Cyan
$agencesList = Get-PnPList -Identity "Tresorerie_Agences"
Ensure-Field -ListTitle "Tresorerie_Utilisateurs" -FieldDisplayName "Agence" -FieldXml @"
<Field Type="Lookup" Name="Agence" DisplayName="Agence" Required="FALSE" List="$($agencesList.Id)" ShowField="Title" />
"@

Write-Host "`nDone. Tresorerie_Agences exists and Tresorerie_Utilisateurs has an Agence lookup. Next steps:" -ForegroundColor Green
Write-Host "  1. Add rows to Tresorerie_Agences (Title = nom de l'agence)."
Write-Host "  2. Run 'pac code add-data-source' for Tresorerie_Agences so the app can generate its model/service."
Write-Host "  3. Swap src/lib/agences.ts and the Agence field in src/lib/rbac.ts over to the generated service (same phase-out pattern already noted for Tresorerie_Utilisateurs in src/lib/auth.ts)."
