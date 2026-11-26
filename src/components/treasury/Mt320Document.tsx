import {
  SIGNATURE_SLOTS,
  SIGNATURE_SLOT_LABELS,
  type SensInterbancaire,
  type SignatureSlot,
  type SlotSigner,
} from '../../lib/interbancaire'
import { champ20, champ87A, dateEmission, decomposeDateSwift, extraitCourt, ligneMontant, referenceReextraite, toSwiftDate } from '../../lib/formulas/mt320'
import { useSignatures, useSignaturesReady } from '../../lib/signatures'

interface Mt320ComputedFields {
  duree: number
  interets: number
  tva: number
  interetTva: number
  montantGlobal: number
}

interface Mt320DocumentProps {
  sens: SensInterbancaire
  reference: string
  contrepartieBic: string
  onContrepartieBicChange: (value: string) => void
  currency: string
  onCurrencyChange: (value: string) => void
  tradeDate: string
  onTradeDateChange: (value: string) => void
  valueDate: string
  onValueDateChange: (value: string) => void
  terminationDate: string
  onTerminationDateChange: (value: string) => void
  montant: string
  onMontantChange: (value: string) => void
  tauxPct: string
  onTauxPctChange: (value: string) => void
  collateral: boolean
  onCollateralChange: (value: boolean) => void
  valeurCollateral: string
  onValeurCollateralChange: (value: string) => void
  /** Désignation libre du collatéral — aucun rattachement au portefeuille. */
  nomCollateral: string
  onNomCollateralChange: (value: string) => void
  /** `:14D:` — base d'intérêt (360/365) ; le champ ne se saisit pas ici, il vient du sélecteur "Base d'intérêt" du formulaire. */
  baseInteret: number
  computed: Mt320ComputedFields
  /** Renders every field as plain text instead of inputs — for the details/print view. */
  readOnly?: boolean
  /** Authoritative completion state (SharePoint's shared boolean/Signataire columns) — see lib/interbancaire.ts's module header. */
  signedSlots?: SignatureSlot[]
  /** Who signed each slot and when, for slots that have a Signataire on record — see OperationInterbancaire.signers. */
  signers?: Partial<Record<SignatureSlot, SlotSigner>> | null
  /** Plain reference number typed on the surrounding form — shown here read-only, for the record. */
  ticketTresorerie?: string | null
}

/** Our own settlement BIC — constant across every operation, mirrors :82A: in the source MT320 slips. */
const OWN_BIC = 'DEMOCMCX'

/** N/O/P/Q — day/month/year read back off a composed SWIFT date line, e.g. "12/08/26". */
function decomposedShortDate(iso: string): string {
  if (!iso) return ''
  const d = decomposeDateSwift(`:30X:${toSwiftDate(iso)}`)
  return `${d.jour}/${d.mois}/${d.annee.slice(2)}`
}

function toDisplayDate(iso: string): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

const cellInput =
  'w-full border-0 bg-transparent px-1 py-0.5 text-right text-[11px] tabular-nums text-neutral-900 outline-none focus:bg-blue-50'
const cellLabel = 'border border-neutral-400 bg-white px-1.5 py-0.5 font-serif text-[11px] italic text-neutral-800'
const cellValue = 'border border-neutral-400 bg-white px-1.5 py-0.5 text-[11px]'

/**
 * Renders the "add prêt/emprunt" form as a live replica of the source
 * MT320 confirmation slip: raw SWIFT tag block on the left (computed,
 * read-only), the readable data table on the right (the actual editable
 * inputs), and the signature/contrôle grid at the bottom — same structure
 * as the source workbook's "MT320 PIB" / "MT320 EIB" sheets.
 */
export function Mt320Document({
  sens,
  reference,
  contrepartieBic,
  onContrepartieBicChange,
  currency,
  onCurrencyChange,
  tradeDate,
  onTradeDateChange,
  valueDate,
  onValueDateChange,
  terminationDate,
  onTerminationDateChange,
  montant,
  onMontantChange,
  tauxPct,
  onTauxPctChange,
  collateral,
  onCollateralChange,
  valeurCollateral,
  onValeurCollateralChange,
  nomCollateral,
  onNomCollateralChange,
  baseInteret,
  computed,
  readOnly = false,
  signedSlots,
  signers,
  ticketTresorerie = null,
}: Mt320DocumentProps) {
  const signatureImages = useSignatures()
  const signaturesReady = useSignaturesReady()
  const tagPrefix = sens === 'pib' ? 'PIB' : 'EIB'
  // L8/L9 — la référence relue depuis sa propre ligne SWIFT composée : tout
  // affichage de la référence ailleurs dans le bordereau doit passer par ici
  // plutôt que réutiliser la valeur saisie directement, pour rester
  // cohérent si "File Reference" (B7) change.
  const referenceCourte = referenceReextraite(reference)
  const referenceExtrait = extraitCourt(champ20(reference))

  return (
    <div className="border-2 border-blue-800 text-[11px]">
      <div className="border-b border-blue-800 py-1.5 text-center text-[15px] font-bold text-blue-700 underline">
        MT 320
      </div>

      <div className="grid grid-cols-2">
        {/* Left pane — raw SWIFT tag block, generated read-only from the fields on the right */}
        <div className="border-r border-blue-800 p-2 font-mono text-[10.5px] leading-[1.35] text-neutral-800">
          <div className="mb-1 flex items-baseline gap-2 font-sans text-[11px]">
            <span className="font-bold">DESTINATAIRE :</span>
            {readOnly ? (
              <span className="border-b border-dotted border-neutral-400 px-1 uppercase">{contrepartieBic || '—'}</span>
            ) : (
              <input
                type="text"
                value={contrepartieBic}
                onChange={(e) => onContrepartieBicChange(e.target.value.toUpperCase())}
                placeholder="BIC"
                className="w-32 border-0 border-b border-dotted border-neutral-400 bg-transparent px-1 uppercase outline-none focus:bg-blue-50"
              />
            )}
            <span className="ml-3 font-bold">Date</span>
            <span className="border-b border-dotted border-neutral-400 px-1">{toDisplayDate(tradeDate)}</span>
          </div>
          {/* I5 — date d'émission, et N° réf. courte (L8/L9), pour repérer le
              dossier d'un coup d'œil sans dérouler tout le bloc SWIFT. */}
          <div className="mb-1.5 flex items-center gap-2 font-sans text-[9.5px] text-neutral-500">
            <span>Émis le {toDisplayDate(dateEmission())}</span>
            <span className="ml-auto inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
              Réf. {referenceExtrait || referenceCourte || '—'}
            </span>
          </div>
          <div>:15A:</div>
          <div>{champ20(reference)}</div>
          <div>:21:NONREF</div>
          <div>:22A:NEWT</div>
          <div>:22B:CONF</div>
          <div>:82A:{OWN_BIC}</div>
          <div>{champ87A(contrepartieBic.trim().toUpperCase() || '—')}</div>
          <div>:15B:</div>
          <div>:17R:B</div>
          <div>
            :30T:{toSwiftDate(tradeDate)} <span className="text-neutral-400">({decomposedShortDate(tradeDate)})</span>
          </div>
          <div>
            :30V:{toSwiftDate(valueDate)} <span className="text-neutral-400">({decomposedShortDate(valueDate)})</span>
          </div>
          <div>
            :30P:{toSwiftDate(terminationDate)} <span className="text-neutral-400">({decomposedShortDate(terminationDate)})</span>
          </div>
          <div>
            :32B:{currency} {formatAmount(Number(montant) || 0)}
          </div>
          <div>
            :34E:{currency} {formatAmount(Number(valeurCollateral) || 0)}
          </div>
          <div>:37G: {tauxPct || '0'}</div>
          <div>:14D:ACT/{baseInteret > 0 ? baseInteret : 360}</div>
          <div>:15C:</div>
          <div>:57A:/8112</div>
          <div>BEACCMCXXXX</div>
          <div>:15D:</div>
          <div>:57A:/8101</div>
          <div>BEACCMCXXXX</div>
          <div>:37L:</div>
          {/* B31/B32 — :33B: prend l'entier inférieur des intérêts, :33E:
              l'entier supérieur de la TVA (pas « intérêts + TVA ») : l'écart
              d'une unité entre les deux couvre l'arrondi de règlement. */}
          <div>{ligneMontant(`:33B:${currency}`, computed.interets, 'inferieur')}</div>
          <div>{ligneMontant(`:33E:${currency}`, computed.tva, 'superieur')}</div>
        </div>

        {/* Right pane — the actual editable form, laid out like the sheet's readable table */}
        <table className="w-full border-collapse">
          <tbody>
            <tr>
              <td className={cellLabel}>File Refrence</td>
              <td className={`${cellValue} text-right font-mono`}>
                {reference}
                <span className="ml-1.5 rounded bg-emerald-100 px-1 text-[9.5px] font-bold text-emerald-800">{referenceExtrait}</span>
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>Currency</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block text-center uppercase`}>{currency}</span>
                ) : (
                  <input
                    type="text"
                    value={currency}
                    onChange={(e) => onCurrencyChange(e.target.value.toUpperCase())}
                    maxLength={3}
                    className={`${cellInput} text-center uppercase`}
                  />
                )}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>Trade Date</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block`}>{toDisplayDate(tradeDate)}</span>
                ) : (
                  <input type="date" value={tradeDate} onChange={(e) => onTradeDateChange(e.target.value)} className={cellInput} />
                )}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>Value Date</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block`}>{toDisplayDate(valueDate)}</span>
                ) : (
                  <input type="date" value={valueDate} onChange={(e) => onValueDateChange(e.target.value)} className={cellInput} />
                )}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>Termination Date</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block`}>{toDisplayDate(terminationDate)}</span>
                ) : (
                  <input
                    type="date"
                    value={terminationDate}
                    onChange={(e) => onTerminationDateChange(e.target.value)}
                    className={cellInput}
                  />
                )}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>Duration</td>
              <td className={`${cellValue} text-right tabular-nums`}>{computed.duree}</td>
            </tr>
            <tr>
              <td className={cellLabel}>Amount</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block`}>{formatAmount(Number(montant) || 0)}</span>
                ) : (
                  <input
                    type="text"
                    inputMode="decimal"
                    value={montant}
                    onChange={(e) => onMontantChange(e.target.value)}
                    className={cellInput}
                  />
                )}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>Basic Rate</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block`}>{tauxPct || '0'}</span>
                ) : (
                  <input
                    type="text"
                    inputMode="decimal"
                    value={tauxPct}
                    onChange={(e) => onTauxPctChange(e.target.value)}
                    className={cellInput}
                  />
                )}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>Final Value / Interest</td>
              <td className={`${cellValue} text-right tabular-nums`}>{formatAmount(computed.interets)}</td>
            </tr>
            <tr>
              <td className={cellLabel}>VAT</td>
              <td className={`${cellValue} text-right tabular-nums`}>{formatAmount(computed.tva)}</td>
            </tr>
            <tr>
              <td className={cellLabel}>Interest + VAT</td>
              <td className={`${cellValue} text-right tabular-nums`}>{formatAmount(computed.interetTva)}</td>
            </tr>
            <tr>
              <td className={cellLabel}>Final Amount to be settle</td>
              <td className={`${cellValue} text-right tabular-nums font-semibold`}>
                {formatAmount(computed.montantGlobal)}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>
                {readOnly ? (
                  <span className="flex items-center gap-1.5">
                    <span className={`inline-block h-3 w-3 rounded-sm border ${collateral ? 'border-blue-800 bg-blue-800' : 'border-neutral-400'}`} />
                    Collateral:
                  </span>
                ) : (
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={collateral}
                      onChange={(e) => onCollateralChange(e.target.checked)}
                      className="h-3 w-3"
                    />
                    Collateral:
                  </label>
                )}
              </td>
              <td className={cellValue} />
            </tr>
            <tr>
              <td className={cellLabel}>nom collateral</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block ${!collateral ? 'text-neutral-300' : ''}`}>
                    {collateral ? nomCollateral || '—' : '—'}
                  </span>
                ) : (
                  <input
                    type="text"
                    disabled={!collateral}
                    value={nomCollateral}
                    onChange={(e) => onNomCollateralChange(e.target.value)}
                    className={`${cellInput} disabled:bg-neutral-100`}
                  />
                )}
              </td>
            </tr>
            <tr>
              <td className={cellLabel}>valeur collateral</td>
              <td className={cellValue}>
                {readOnly ? (
                  <span className={`${cellInput} block ${!collateral ? 'text-neutral-300' : ''}`}>
                    {collateral ? formatAmount(Number(valeurCollateral) || 0) : '—'}
                  </span>
                ) : (
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={!collateral}
                    value={valeurCollateral}
                    onChange={(e) => onValeurCollateralChange(e.target.value)}
                    className={`${cellInput} disabled:bg-neutral-100`}
                  />
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="border-t border-blue-800 text-center text-[10.5px] font-semibold">
        Signature(s) autorisée(s) — définitives, non modifiables
      </div>
      <div className="grid grid-cols-4 border-t border-blue-800 text-center text-[9px] font-semibold">
        {SIGNATURE_SLOTS.map((slot, i) => (
          <div key={slot} className={i < SIGNATURE_SLOTS.length - 1 ? 'border-r border-blue-800 px-0.5 py-1' : 'px-0.5 py-1'}>
            {SIGNATURE_SLOT_LABELS[slot]}
          </div>
        ))}
      </div>
      <div className="grid h-14 grid-cols-4 border-t border-blue-800">
        {SIGNATURE_SLOTS.map((slot, i) => {
          const isSigned = signedSlots?.includes(slot) ?? false
          const signer = signers?.[slot]
          const image = signer ? signatureImages[signer.email] : undefined
          const signedDate = signer?.signedAt ? new Date(signer.signedAt).toLocaleDateString('fr-FR') : null
          return (
            <div
              key={slot}
              className={`flex flex-col items-center justify-center gap-0.5 px-1 ${i < SIGNATURE_SLOTS.length - 1 ? 'border-r border-blue-800' : ''}`}
            >
              {signer ? (
                image ? (
                  <>
                    <img src={image.dataUrl} alt={`Signature de ${image.displayName}`} className="h-8 object-contain" />
                    <span className="text-[8px] leading-none text-neutral-500">
                      {image.displayName}
                      {signedDate ? ` · ${signedDate}` : ''}
                    </span>
                  </>
                ) : !signaturesReady ? (
                  <span className="h-8 w-12 animate-pulse rounded bg-neutral-100" aria-hidden />
                ) : (
                  <span className="text-[8px] leading-none text-neutral-500">
                    {signer.email}
                    {signedDate ? ` · ${signedDate}` : ''}
                  </span>
                )
              ) : isSigned ? (
                <span className="text-[8px] italic leading-none text-neutral-400">Signé</span>
              ) : null}
            </div>
          )
        })}
      </div>
      {/* "Back office" et "Contrôle de gestion" avaient leur propre ligne ici avant
          de devenir deux créneaux de signature à part entière dans la grille
          ci-dessus — ne garder que "Contrôles", pour ne pas les afficher deux fois. */}
      <div className="border-t border-blue-800 text-center text-[10.5px] font-semibold">
        <div className="py-1">Contrôles</div>
      </div>
      <div className="h-8 border-t border-blue-800" />

      <div className="flex items-center gap-2 border-t border-blue-800 px-2 py-1.5 text-[10.5px]">
        <span className="font-semibold">Référence Amplitude :</span>
        <span className={ticketTresorerie ? 'text-neutral-800' : 'text-neutral-400'}>{ticketTresorerie || '—'}</span>
      </div>

      <div className="border-t border-blue-800 py-1 text-center text-[9px] text-neutral-400">
        Référence interne {tagPrefix}
      </div>
    </div>
  )
}
