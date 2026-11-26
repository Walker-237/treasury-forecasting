# 02-apply-list-permissions.ps1
# DESTRUCTIVE. Breaks role inheritance and rewrites permissions on three lists.
# Run 01-discover-sharepoint.ps1 FIRST and paste the exact group Titles below.
#
# Usage (in PowerShell 7 -> pwsh):
#   # dry run - shows what it would do, changes nothing:
#   .\scripts\02-apply-list-permissions.ps1 -AgencyGroup "<exact>" -TreasuryGroup "<exact>" -DryRun
#
#   # for real:
#   .\scripts\02-apply-list-permissions.ps1 -AgencyGroup "<exact>" -TreasuryGroup "<exact>"

param(
    [Parameter(Mandatory = $true)][string]$AgencyGroup,
    [Parameter(Mandatory = $true)][string]$TreasuryGroup,
    [string]$SiteUrl = "https://demobank.sharepoint.com/sites/Tresorie-Liquidite",
    [string]$ClientId,

    # What agencies get on Mouvements/Historique.
    # "Read"  -> they can still see the dashboard but cannot write (recommended).
    # "None"  -> no access at all; agency users will NOT be able to load the dashboard.
    [ValidateSet("Read", "None")][string]$AgencyReadRole = "Read",

    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
Import-Module PnP.PowerShell

$connectArgs = @{ Url = $SiteUrl; Interactive = $true }
if ($ClientId) { $connectArgs.ClientId = $ClientId }
Connect-PnPOnline @connectArgs

# --- Preflight: fail BEFORE breaking anything -------------------------------
Write-Host "Preflight checks..." -ForegroundColor Cyan

foreach ($g in @($AgencyGroup, $TreasuryGroup)) {
    try { Get-PnPGroup -Identity $g -ErrorAction Stop | Out-Null; Write-Host "  OK  group: $g" -ForegroundColor Green }
    catch { throw "Group not found: '$g'. Run 01-discover-sharepoint.ps1 and copy the exact Title." }
}

$targets = @("Tresorerie_Soumissions_Agences", "Tresorerie_Mouvements", "Tresorerie_Historique")
foreach ($l in $targets) {
    try { Get-PnPList -Identity $l -ErrorAction Stop | Out-Null; Write-Host "  OK  list : $l" -ForegroundColor Green }
    catch { throw "List not found: '$l'. Create it in SharePoint before running this." }
}

# --- Permission matrix ------------------------------------------------------
$plan = @(
    @{ List = "Tresorerie_Soumissions_Agences"; Grants = @(
            @{ Group = $AgencyGroup;   Role = "Contribute" }
            @{ Group = $TreasuryGroup; Role = "Full Control" }
        )
    }
    @{ List = "Tresorerie_Mouvements"; Grants = @(
            @{ Group = $TreasuryGroup; Role = "Full Control" }
        ) + $(if ($AgencyReadRole -eq "Read") { @(@{ Group = $AgencyGroup; Role = "Read" }) } else { @() })
    }
    @{ List = "Tresorerie_Historique"; Grants = @(
            @{ Group = $TreasuryGroup; Role = "Full Control" }
        ) + $(if ($AgencyReadRole -eq "Read") { @(@{ Group = $AgencyGroup; Role = "Read" }) } else { @() })
    }
)

Write-Host "`nPlanned configuration:" -ForegroundColor Cyan
foreach ($step in $plan) {
    Write-Host "  $($step.List)" -ForegroundColor Yellow
    Write-Host "    break inheritance, clear all existing permissions"
    foreach ($g in $step.Grants) { Write-Host "    grant '$($g.Group)' => $($g.Role)" }
}

if ($DryRun) { Write-Host "`nDRY RUN - nothing was changed." -ForegroundColor Green; return }

Write-Host "`nApplying..." -ForegroundColor Cyan
foreach ($step in $plan) {
    Write-Host "`n--- $($step.List) ---" -ForegroundColor Yellow

    Set-PnPList -Identity $step.List -BreakRoleInheritance -ClearSubscopes
    Write-Host "  inheritance broken, permissions cleared"

    foreach ($g in $step.Grants) {
        Set-PnPListPermission -Identity $step.List -Group $g.Group -AddRole $g.Role
        Write-Host "  granted '$($g.Group)' => $($g.Role)" -ForegroundColor Green
    }
}

# --- Verify -----------------------------------------------------------------
Write-Host "`n=== VERIFICATION ===" -ForegroundColor Cyan
foreach ($step in $plan) {
    Write-Host "`n--- $($step.List) ---" -ForegroundColor Yellow
    $list = Get-PnPList -Identity $step.List -Includes RoleAssignments
    foreach ($ra in $list.RoleAssignments) {
        Get-PnPProperty -ClientObject $ra -Property Member, RoleDefinitionBindings | Out-Null
        $roles = ($ra.RoleDefinitionBindings | ForEach-Object { $_.Name }) -join ", "
        "{0,-45} => {1}" -f $ra.Member.Title, $roles
    }
}

Write-Host "`nDone." -ForegroundColor Green
