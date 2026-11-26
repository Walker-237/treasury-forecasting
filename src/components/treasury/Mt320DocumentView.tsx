import type { OperationInterbancaire } from '../../lib/interbancaire'
import { computeOperationDerived } from '../../lib/interbancaireCalc'
import { Mt320Document } from './Mt320Document'

/** Read-only MT320 rendering of a saved operation — shared by EmpruntsPage (Détails modal, print view) and ControleMt320Page. */
export function Mt320DocumentView({ op }: { op: OperationInterbancaire }) {
  const computed = computeOperationDerived(op)
  return (
    <Mt320Document
      sens={op.sens}
      reference={op.reference}
      contrepartieBic={op.contrepartieBic}
      onContrepartieBicChange={() => {}}
      currency={op.currency}
      onCurrencyChange={() => {}}
      tradeDate={op.tradeDate}
      onTradeDateChange={() => {}}
      valueDate={op.valueDate}
      onValueDateChange={() => {}}
      terminationDate={op.terminationDate}
      onTerminationDateChange={() => {}}
      montant={String(op.montant)}
      onMontantChange={() => {}}
      tauxPct={String(op.tauxPct)}
      onTauxPctChange={() => {}}
      collateral={op.collateral}
      onCollateralChange={() => {}}
      valeurCollateral={String(op.valeurCollateral)}
      nomCollateral={op.nomCollateral ?? ''}
      onNomCollateralChange={() => {}}
      onValeurCollateralChange={() => {}}
      baseInteret={op.baseInteret}
      computed={computed}
      readOnly
      signedSlots={op.signedSlots}
      signers={op.signers}
      ticketTresorerie={op.ticketTresorerie}
    />
  )
}
