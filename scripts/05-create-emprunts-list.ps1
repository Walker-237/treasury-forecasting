# 05-create-emprunts-list.ps1
#
# Creates the loan/refinancing tracking list:
#   - Tresorerie_Emprunts : one row per loan/refinancing facility (Emprunts
#                            tab). Tableau d'amortissement derives its
#                            in-fine/bullet schedule from this list at
#                            runtime, no separate schedule list needed.
#
# Safe to re-run: skips any list/field that already exists instead of failing.
# Does NOT touch permissions (run 02-style permission scripts separately).
#
# Usage (in PowerShell 7 -> pwsh):
#   .\scripts\05-create-emprunts-list.ps1
#   .\scripts\05-create-emprunts-list.ps1 -ClientId "<entra-app-id>"   # if PnP asks for one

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

# --- Tresorerie_Emprunts --------------------------------------------------
Write-Host "`n=== Tresorerie_Emprunts ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Emprunts" | Out-Null

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "Type" -FieldXml @'
<Field Type="Choice" Name="Type" DisplayName="Type" Required="TRUE" Format="Dropdown">
  <Default>RefinancementHebdoBEAC</Default>
  <CHOICES>
    <CHOICE>RefinancementHebdoBEAC</CHOICE>
    <CHOICE>RefinancementJourLeJourBEAC</CHOICE>
    <CHOICE>EmpruntTermeInterbancaire</CHOICE>
    <CHOICE>RefinancementAutreInstitution</CHOICE>
  </CHOICES>
</Field>
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "Institution" -FieldXml @'
<Field Type="Text" Name="Institution" DisplayName="Institution" Required="TRUE" />
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "MontantPrincipal" -FieldXml @'
<Field Type="Number" Name="MontantPrincipal" DisplayName="MontantPrincipal" Required="TRUE" Decimals="2" />
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "Devise" -FieldXml @'
<Field Type="Text" Name="Devise" DisplayName="Devise" Required="TRUE">
  <Default>XAF</Default>
</Field>
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "TauxAnnuel" -FieldXml @'
<Field Type="Number" Name="TauxAnnuel" DisplayName="TauxAnnuel" Required="TRUE" Decimals="3" />
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "DateDeblocage" -FieldXml @'
<Field Type="DateTime" Name="DateDeblocage" DisplayName="DateDeblocage" Required="TRUE" Format="DateOnly" />
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "DateEcheance" -FieldXml @'
<Field Type="DateTime" Name="DateEcheance" DisplayName="DateEcheance" Required="TRUE" Format="DateOnly" />
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "Statut" -FieldXml @'
<Field Type="Choice" Name="Statut" DisplayName="Statut" Required="TRUE" Format="Dropdown">
  <Default>Actif</Default>
  <CHOICES>
    <CHOICE>Actif</CHOICE>
    <CHOICE>Rembourse</CHOICE>
  </CHOICES>
</Field>
'@

Ensure-Field -ListTitle "Tresorerie_Emprunts" -FieldDisplayName "Commentaire" -FieldXml @'
<Field Type="Note" Name="Commentaire" DisplayName="Commentaire" Required="FALSE" NumLines="4" RichText="FALSE" />
'@

Write-Host "`nDone. Tresorerie_Emprunts exists. Next steps:" -ForegroundColor Green
Write-Host "  1. Run 'pac code add-data-source' for Tresorerie_Emprunts so the app can generate its model/service."
Write-Host "  2. Swap src/lib/emprunts.ts over to the generated service (same phase-out pattern already noted for Tresorerie_Utilisateurs in src/lib/auth.ts)."
