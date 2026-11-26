# 06-create-operations-titres-list.ps1
#
# Creates the securities-operations list:
#   - Tresorerie_Operations_Titres : one row per operation on a security —
#       swap, outright purchase/sale, securities borrowing/lending and repo.
#       The four workbook sheets ("Swap des Titres", "Achat et Vente",
#       "EMPRUNTS ET PRETS DE TITRE", and the "PENSION LIVREE" blocks) are four
#       views of this single row, discriminated by SensOperation — see the
#       header comment of src/lib/operationsTitres.ts.
#
# This is the ONLY list the securities workstream needs. Remboursement Titres
# and Reporting Titres are derived at runtime from this list plus
# Tresorerie_Portefeuille_Titres_Propre and Tresorerie_Obligations; they hold
# no state of their own and must NOT get a list.
#
# Safe to re-run: skips any list/field that already exists instead of failing.
# Does NOT touch permissions (run 02-style permission scripts separately).
#
# Usage (in PowerShell 7 -> pwsh):
#   .\scripts\06-create-operations-titres-list.ps1
#   .\scripts\06-create-operations-titres-list.ps1 -ClientId "<entra-app-id>"

param(
    [string]$SiteUrl = "https://demobank.sharepoint.com/sites/Tresorie",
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

# --- Tresorerie_Operations_Titres -----------------------------------------
# The built-in Title column carries CodeValeur (the security's ISIN). That is
# the join key back to Titre.codeIsin, and it is what makes a security show as
# indisponible in Portefeuille titres — see indisponibiliteParCodeIsin().
Write-Host "`n=== Tresorerie_Operations_Titres ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Operations_Titres" | Out-Null

Set-PnPField -List "Tresorerie_Operations_Titres" -Identity "Title" -Values @{ Title = "CodeValeur" }

# Choice rather than free text: SENS_META in src/lib/operationsTitres.ts keys
# off these exact eight strings to decide the tab, the indisponibilite motif
# and whether the security comes back on balance sheet. A typo here silently
# drops the operation out of every screen.
Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "SensOperation" -FieldXml @'
<Field Type="Choice" Name="SensOperation" DisplayName="SensOperation" Required="TRUE" Format="Dropdown">
  <CHOICES>
    <CHOICE>ACHAT TEMPORAIRE</CHOICE>
    <CHOICE>VENTE TEMPORAIRE</CHOICE>
    <CHOICE>ACHAT DEFINITIF</CHOICE>
    <CHOICE>VENTE DEFINITIVE</CHOICE>
    <CHOICE>EMPRUNT DE TITRE</CHOICE>
    <CHOICE>PRET DE TITRE</CHOICE>
    <CHOICE>MISE EN PENSION</CHOICE>
    <CHOICE>PRISE EN PENSION</CHOICE>
  </CHOICES>
</Field>
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "Nature" -FieldXml @'
<Field Type="Text" Name="Nature" DisplayName="Nature" Required="TRUE" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "Emetteur" -FieldXml @'
<Field Type="Text" Name="Emetteur" DisplayName="Emetteur" Required="TRUE" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "ContrepartieVendeur" -FieldXml @'
<Field Type="Text" Name="ContrepartieVendeur" DisplayName="ContrepartieVendeur" Required="FALSE" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "ContrepartieAcheteur" -FieldXml @'
<Field Type="Text" Name="ContrepartieAcheteur" DisplayName="ContrepartieAcheteur" Required="FALSE" />
'@

# Maturity of the security itself, not of the operation.
Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "EcheanceTitre" -FieldXml @'
<Field Type="DateTime" Name="EcheanceTitre" DisplayName="EcheanceTitre" Required="TRUE" Format="DateOnly" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "Montant" -FieldXml @'
<Field Type="Number" Name="Montant" DisplayName="Montant" Required="TRUE" Decimals="2" />
'@

# Percentage points, not a fraction: 5,75 means 5,75 %.
Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "Taux" -FieldXml @'
<Field Type="Number" Name="Taux" DisplayName="Taux" Required="FALSE" Decimals="4" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "PrixAcquisitionPct" -FieldXml @'
<Field Type="Number" Name="PrixAcquisitionPct" DisplayName="PrixAcquisitionPct" Required="FALSE" Decimals="4" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "PrixOperationPct" -FieldXml @'
<Field Type="Number" Name="PrixOperationPct" DisplayName="PrixOperationPct" Required="FALSE" Decimals="4" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "DateValeur" -FieldXml @'
<Field Type="DateTime" Name="DateValeur" DisplayName="DateValeur" Required="TRUE" Format="DateOnly" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "DerniereDateAnniversaire" -FieldXml @'
<Field Type="DateTime" Name="DerniereDateAnniversaire" DisplayName="DerniereDateAnniversaire" Required="FALSE" Format="DateOnly" />
'@

# Deliberately optional. An empty DateRetrocession on a temporary sens means an
# open operation with no agreed term: the security stays indisponible until the
# date is filled in or the row is deleted. Making it Required would force
# dealers to invent a date and would silently release collateral.
Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "DateRetrocession" -FieldXml @'
<Field Type="DateTime" Name="DateRetrocession" DisplayName="DateRetrocession" Required="FALSE" Format="DateOnly" />
'@

# Repo only. Haircut is the negotiated figure; cash is derived from it, but both
# are stored because the cash actually exchanged can be rounded by agreement.
Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "DecotePct" -FieldXml @'
<Field Type="Number" Name="DecotePct" DisplayName="DecotePct" Required="FALSE" Decimals="4" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "MontantCash" -FieldXml @'
<Field Type="Number" Name="MontantCash" DisplayName="MontantCash" Required="FALSE" Decimals="2" />
'@

Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "Commentaire" -FieldXml @'
<Field Type="Note" Name="Commentaire" DisplayName="Commentaire" Required="FALSE" NumLines="4" RichText="FALSE" />
'@

# Idempotency marker for the lazy retrocession settlement — see
# src/lib/retrocessionsSwap.ts. Without it, every app load would credit the
# returning amount again.
Ensure-Field -ListTitle "Tresorerie_Operations_Titres" -FieldDisplayName "Denouee" -FieldXml @'
<Field Type="Boolean" Name="Denouee" DisplayName="Denouee" Required="FALSE">
  <Default>0</Default>
</Field>
'@

# --- Collateral name on the interbank operations list ---------------------
# Free text by design: the collateral is tracked as an exposure, never matched
# back to a portfolio line — see src/pages/EmpruntsPage.tsx.
Write-Host "`n=== NomCollateral (operations interbancaires) ===" -ForegroundColor Cyan
Ensure-Field -ListTitle "Tresorerie_Operations_Interbancaires" -FieldDisplayName "NomCollateral" -FieldXml @'
<Field Type="Text" Name="NomCollateral" DisplayName="NomCollateral" Required="FALSE" />
'@

# --- Nouvelle date de valeur on both portfolio lists -----------------------
# Set when a swapped security returns; the original value date is left intact.
Write-Host "`n=== Nouvelle date de valeur (portefeuilles) ===" -ForegroundColor Cyan
foreach ($liste in @("Tresorerie_Portefeuille_Titres_Propre", "Tresorerie_Portefeuille_Titres_Clients")) {
    Ensure-Field -ListTitle $liste -FieldDisplayName "NouvelleDateValeur" -FieldXml @'
<Field Type="DateTime" Name="NouvelleDateValeur" DisplayName="NouvelleDateValeur" Required="FALSE" Format="DateOnly" />
'@
}

Write-Host "`nDone. Tresorerie_Operations_Titres exists. Next steps:" -ForegroundColor Green
Write-Host "  1. Run 'pac code add-data-source' for Tresorerie_Operations_Titres so the app generates its model/service."
Write-Host "  2. Report the generated internal column names back — src/lib/operationsTitres.ts still persists to localStorage and needs its recordToOperation/operationToPayload pair wired, same pattern as src/lib/obligations.ts."
Write-Host "  3. Re-run the 02-style permission script so Tresorier/Directeur roles can write to the new list."
