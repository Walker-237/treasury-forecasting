# 03-create-agency-and-user-lists.ps1
# (name kept as-is to match what you already run; it no longer creates any
# agency-related list — see below)
#
# Creates the one new list this app needs but doesn't have yet:
#   - Tresorerie_Utilisateurs  : maps an M365 identity to an app role
#
# There is no agency/branch layer in this app — every submitter is an
# individual internal DFT agent (see SUBMITTER_UNIT = 'DFT' in
# SaisieAgencesPage.tsx). So this list has no Agences master list and no
# lookup field: an Agent's identity IS the scoping, there's no unit above it.
#
# Safe to re-run: skips any list/field that already exists instead of failing.
# Does NOT touch permissions (run 02-style permission scripts separately).
#
# Usage (in PowerShell 7 -> pwsh):
#   .\scripts\03-create-agency-and-user-lists.ps1
#   .\scripts\03-create-agency-and-user-lists.ps1 -ClientId "<entra-app-id>"   # if PnP asks for one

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

# --- Tresorerie_Utilisateurs --------------------------------------------
Write-Host "`n=== Tresorerie_Utilisateurs ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Utilisateurs" | Out-Null

Ensure-Field -ListTitle "Tresorerie_Utilisateurs" -FieldDisplayName "Utilisateur" -FieldXml @'
<Field Type="User" Name="Utilisateur" DisplayName="Utilisateur" Required="TRUE" UserSelectionMode="PeopleOnly" />
'@

Ensure-Field -ListTitle "Tresorerie_Utilisateurs" -FieldDisplayName "Role" -FieldXml @'
<Field Type="Choice" Name="Role" DisplayName="Role" Required="TRUE" Format="Dropdown">
  <Default>Agent</Default>
  <CHOICES>
    <CHOICE>Administrateur</CHOICE>
    <CHOICE>Tresorier</CHOICE>
    <CHOICE>Agent</CHOICE>
  </CHOICES>
</Field>
'@

Ensure-Field -ListTitle "Tresorerie_Utilisateurs" -FieldDisplayName "Actif" -FieldXml @'
<Field Type="Boolean" Name="Actif" DisplayName="Actif" Required="TRUE">
  <Default>1</Default>
</Field>
'@

Ensure-Field -ListTitle "Tresorerie_Utilisateurs" -FieldDisplayName "AssignePar" -FieldXml @'
<Field Type="User" Name="AssignePar" DisplayName="AssignePar" Required="FALSE" UserSelectionMode="PeopleOnly" />
'@

Ensure-Field -ListTitle "Tresorerie_Utilisateurs" -FieldDisplayName "DateAssignation" -FieldXml @'
<Field Type="DateTime" Name="DateAssignation" DisplayName="DateAssignation" Required="FALSE" Format="DateTime" />
'@

Write-Host "`nDone. Tresorerie_Utilisateurs exists. Next steps:" -ForegroundColor Green
Write-Host "  1. Add rows for your test accounts, e.g.:"
Write-Host "       admin@demobank.example      -> Role = Administrateur"
Write-Host "       tresorier@demobank.example  -> Role = Tresorier"
Write-Host "       agent@demobank.example      -> Role = Agent"
Write-Host "     (swap in real M365 addresses once you're past the temporary typed-email test login.)"
Write-Host "  2. Add yourself as an 'Administrateur' row too, so the app has at least one real admin."
Write-Host "  3. Run 'pac code add-data-source' for Tresorerie_Utilisateurs so the app can generate its model/service."
