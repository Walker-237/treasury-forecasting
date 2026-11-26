# 07-create-suivi-caisse-lists.ps1
#
# Creates the three lists behind the "Suivi de caisse" page:
#   - Tresorerie_Encaisse           : one row per agency, per currency, per day.
#       XAF rows come from the daily ENCAISSE_DEMO_JJMMAAAA.txt import; EUR / USD /
#       XOF / CHF rows are typed by hand (the text file only carries XAF).
#       Title carries the agency CODE — 5 digits with leading zeros, so it must
#       stay a text column, never a number.
#   - Tresorerie_Encaisse_Limites   : the XAF cash limit of each agency, keyed by
#       code (the "Limites" column of the original workbook).
#   - Tresorerie_Suivi_Agences      : one row per agency, saved automatically on
#       every import of the daily file; the only hand-typed column is
#       Responsable, the name of the person to contact for that agency.
#
# Nothing here is derived: re-importing a day's file replaces that day's XAF rows
# in the app (see remplacerEncaisseXaf in src/lib/suiviCaisseStore.ts). SharePoint
# cannot enforce a unique (Code, Devise, DateEncaisse) key, so the app owns that.
#
# Volume: ~95 agencies x 1 XAF row a day = ~24 000 rows a year. That is far under
# the list limit but past the 5 000-item view threshold within ~2 months, so
# Title and DateEncaisse are indexed below — any filtered query on them keeps
# working, and an unfiltered paged read (what the app does) is unaffected.
#
# Safe to re-run: skips any list/field that already exists instead of failing.
# Does NOT touch permissions (run 02-style permission scripts separately).
#
# Usage (in PowerShell 7 -> pwsh):
#   .\scripts\07-create-suivi-caisse-lists.ps1
#   .\scripts\07-create-suivi-caisse-lists.ps1 -ClientId "<entra-app-id>"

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

function Ensure-Index {
    param([string]$ListTitle, [string]$FieldName)
    Set-PnPField -List $ListTitle -Identity $FieldName -Values @{ Indexed = $true }
    Write-Host "    indexed '$FieldName'" -ForegroundColor Green
}

# --- Tresorerie_Encaisse ---------------------------------------------------
Write-Host "`n=== Tresorerie_Encaisse ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Encaisse" | Out-Null

# Title = code agence. Text on purpose: "00006" must not become 6.
Set-PnPField -List "Tresorerie_Encaisse" -Identity "Title" -Values @{ Title = "Code" }

Ensure-Field -ListTitle "Tresorerie_Encaisse" -FieldDisplayName "Agence" -FieldXml @'
<Field Type="Text" Name="Agence" DisplayName="Agence" Required="TRUE" />
'@

# Choice rather than free text: the page keys its XAF / devise tabs off these
# exact strings. XOF is kept because the source workbook tracks it as a column.
Ensure-Field -ListTitle "Tresorerie_Encaisse" -FieldDisplayName "Devise" -FieldXml @'
<Field Type="Choice" Name="Devise" DisplayName="Devise" Required="TRUE" Format="Dropdown">
  <Default>XAF</Default>
  <CHOICES>
    <CHOICE>XAF</CHOICE>
    <CHOICE>EUR</CHOICE>
    <CHOICE>USD</CHOICE>
    <CHOICE>XOF</CHOICE>
    <CHOICE>CHF</CHOICE>
  </CHOICES>
</Field>
'@

# Two decimals: the source file writes amounts as "9000000123,0".
Ensure-Field -ListTitle "Tresorerie_Encaisse" -FieldDisplayName "Montant" -FieldXml @'
<Field Type="Number" Name="Montant" DisplayName="Montant" Required="TRUE" Decimals="2" />
'@

# The day the balance is for (taken from the file name), not the day it was imported.
Ensure-Field -ListTitle "Tresorerie_Encaisse" -FieldDisplayName "DateEncaisse" -FieldXml @'
<Field Type="DateTime" Name="DateEncaisse" DisplayName="DateEncaisse" Required="TRUE" Format="DateOnly" />
'@

Ensure-Field -ListTitle "Tresorerie_Encaisse" -FieldDisplayName "FichierSource" -FieldXml @'
<Field Type="Text" Name="FichierSource" DisplayName="FichierSource" Required="FALSE" />
'@

# Free-text remark on that agency's cash for that day (XAF rows). Kept when the
# day's file is re-imported — see reporterCommentaires in src/lib/suiviCaisse.ts.
Ensure-Field -ListTitle "Tresorerie_Encaisse" -FieldDisplayName "Commentaire" -FieldXml @'
<Field Type="Note" Name="Commentaire" DisplayName="Commentaire" Required="FALSE" NumLines="4" RichText="FALSE" />
'@

Ensure-Index -ListTitle "Tresorerie_Encaisse" -FieldName "Title"
Ensure-Index -ListTitle "Tresorerie_Encaisse" -FieldName "DateEncaisse"

# --- Tresorerie_Encaisse_Limites -------------------------------------------
Write-Host "`n=== Tresorerie_Encaisse_Limites ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Encaisse_Limites" | Out-Null

Set-PnPField -List "Tresorerie_Encaisse_Limites" -Identity "Title" -Values @{ Title = "Code" }

Ensure-Field -ListTitle "Tresorerie_Encaisse_Limites" -FieldDisplayName "Agence" -FieldXml @'
<Field Type="Text" Name="Agence" DisplayName="Agence" Required="TRUE" />
'@

# No row = no limit known for that agency (DIRECTION GENERALE has none in the
# workbook); the page then skips the Respect / plan d'action columns for it.
Ensure-Field -ListTitle "Tresorerie_Encaisse_Limites" -FieldDisplayName "LimiteXAF" -FieldXml @'
<Field Type="Number" Name="LimiteXAF" DisplayName="LimiteXAF" Required="TRUE" Decimals="0" />
'@

# --- Tresorerie_Suivi_Agences ----------------------------------------------
Write-Host "`n=== Tresorerie_Suivi_Agences ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Suivi_Agences" | Out-Null

# Title = code agence, text on purpose ("00006" must not become 6).
Set-PnPField -List "Tresorerie_Suivi_Agences" -Identity "Title" -Values @{ Title = "Code" }

Ensure-Field -ListTitle "Tresorerie_Suivi_Agences" -FieldDisplayName "Agence" -FieldXml @'
<Field Type="Text" Name="Agence" DisplayName="Agence" Required="TRUE" />
'@

# Name of the person to contact. Free text for now; the e-mail will be looked up
# from the directory using this name once the automation is built.
Ensure-Field -ListTitle "Tresorerie_Suivi_Agences" -FieldDisplayName "Responsable" -FieldXml @'
<Field Type="Text" Name="Responsable" DisplayName="Responsable" Required="FALSE" />
'@

# --- Tresorerie_Parametres ---------------------------------------------------
# Un réglage par ligne : Title = clé, Valeur = valeur. Pour l'instant une seule ligne,
# RelanceDepassementActive (Yes / No) : l'interrupteur des relances automatiques par courriel
# des agences en dépassement. Le flux Power Automate lit cette ligne à chaque exécution et
# s'arrête si elle ne vaut pas "Yes" ; l'application l'écrit depuis Suivi de caisse.
Write-Host "`n=== Tresorerie_Parametres ===" -ForegroundColor Cyan
Ensure-List -Title "Tresorerie_Parametres" | Out-Null

Set-PnPField -List "Tresorerie_Parametres" -Identity "Title" -Values @{ Title = "Cle" }

Ensure-Field -ListTitle "Tresorerie_Parametres" -FieldDisplayName "Valeur" -FieldXml @'
<Field Type="Text" Name="Valeur" DisplayName="Valeur" Required="FALSE" />
'@

if (-not (Get-PnPListItem -List "Tresorerie_Parametres" | Where-Object { $_["Title"] -eq "RelanceDepassementActive" })) {
    Add-PnPListItem -List "Tresorerie_Parametres" -Values @{ Title = "RelanceDepassementActive"; Valeur = "Yes" } | Out-Null
    Write-Host "    added setting 'RelanceDepassementActive' = Yes" -ForegroundColor Green
}

Write-Host "`nDone. The Suivi de caisse lists and Tresorerie_Parametres exist. Next steps:" -ForegroundColor Green
Write-Host "  1. Run 'pac code add-data-source' for Tresorerie_Encaisse, Tresorerie_Encaisse_Limites and Tresorerie_Suivi_Agences so the app generates their models/services."
Write-Host "  2. Report the generated internal column names back — src/lib/suiviCaisseStore.ts still persists to localStorage and needs its recordToX / xToPayload pair wired per collection, same pattern as src/lib/agences.ts. Until then the data is per-browser only."
Write-Host "  3. Seed Tresorerie_Encaisse_Limites from src/lib/suiviCaisseSeed.ts (AGENCES_INITIALES) if the workbook limits should be the starting point."
Write-Host "  4. Re-run the 02-style permission script so Tresorier can write to the new lists, then grant 'Suivi de caisse' to the roles that need it in Gestion des privilèges."
