import { randomUUID } from 'node:crypto'
import type { ReactNode } from 'react'
import { ActionForm, Field, Hidden, Select, TextArea } from '../../components/form.tsx'
import type { FieldErrors, FormAction } from '../../lib/form.ts'
import type { MessageKey } from '../../lib/i18n.ts'
import type { Answer } from '../../server/api.ts'
import { ui } from '../../server/session.ts'
import { changeOwner, correctFacts, correctHeat, correctReading, moveOwnership } from './actions.ts'
import {
  checkChangeOwner,
  checkCorrectFacts,
  checkCorrectHeat,
  checkCorrectReading,
  checkMoveOwnership,
} from './checks.ts'
import {
  accountOptions,
  apartmentOptions,
  choose,
  meterOptions,
  type House,
} from './house-labels.ts'

/** Every correction has its own key and needs a reason. */
async function Correction(props: {
  id: string
  title: MessageKey
  submit: MessageKey
  houseId: string
  action: FormAction
  check: (data: FormData) => FieldErrors | null
  children: ReactNode
}) {
  const { t } = await ui()
  return (
    <>
      <h3 id={props.id}>{t(props.title)}</h3>
      <ActionForm
        action={props.action}
        check={props.check}
        label={t(props.title)}
        submitLabel={t(props.submit)}
      >
        <Hidden name="house" value={props.houseId} />
        <Hidden name="idempotencyKey" value={randomUUID()} />
        {props.children}
        <TextArea name="reason" label={t('manager.reason')} />
      </ActionForm>
    </>
  )
}

export async function CorrectionForms({
  house,
  heat,
}: {
  house: House
  heat: Answer<'heatReadings'>['readings']
}) {
  const { t, format } = await ui()
  const houseId = house.house.id
  const monthOptions = (readings: typeof heat) =>
    choose(
      t,
      readings.map(({ month }) => ({ value: month, label: format.month(month) })),
    )
  const apartments = choose(t, apartmentOptions(house, t))
  // Only a closed month with a saved value can be corrected; an open one is simply saved again.
  const closed = heat.filter((reading) => reading.closed && reading.consumption !== null)
  return (
    <section aria-labelledby="correct-title">
      <h2 id="correct-title">{t('manager.correct.title')}</h2>
      <Correction
        id="correct-reading"
        title="manager.correct.reading"
        submit="manager.correct.reading.submit"
        houseId={houseId}
        action={correctReading}
        check={checkCorrectReading}
      >
        <Select
          name="meterId"
          label={t('manager.detail.meter')}
          options={choose(t, meterOptions(house, t, format))}
        />
        <Select name="month" label={t('manager.detail.month')} options={monthOptions(heat)} />
        <Field name="value" label={t('manager.correct.value')} inputMode="decimal" />
      </Correction>
      <Correction
        id="correct-facts"
        title="manager.correct.facts"
        submit="manager.correct.facts.submit"
        houseId={houseId}
        action={correctFacts}
        check={checkCorrectFacts}
      >
        <Select name="apartmentId" label={t('manager.correct.apartment')} options={apartments} />
        <Field name="validFrom" type="date" label={t('manager.detail.valid-from')} />
        <Field name="area" label={t('manager.correct.area')} inputMode="decimal" />
        <Field name="residents" label={t('manager.detail.residents')} inputMode="numeric" />
      </Correction>
      <Correction
        id="correct-owner"
        title="manager.correct.owner"
        submit="manager.correct.owner.submit"
        houseId={houseId}
        action={changeOwner}
        check={checkChangeOwner}
      >
        <Select name="apartmentId" label={t('manager.correct.apartment')} options={apartments} />
        <Select
          name="ownerId"
          label={t('manager.correct.new-owner')}
          options={choose(
            t,
            house.owners.map(({ id, name }) => ({ value: id, label: name })),
          )}
        />
        <Field
          name="accountNumber"
          label={t('manager.correct.account-number')}
          hint={t('manager.correct.account-number-hint')}
          inputMode="numeric"
          autoComplete="off"
        />
        <Field name="validFrom" type="date" label={t('manager.correct.owner-from')} />
      </Correction>
      <Correction
        id="correct-owner-date"
        title="manager.correct.owner-date"
        submit="manager.correct.owner-date.submit"
        houseId={houseId}
        action={moveOwnership}
        check={checkMoveOwnership}
      >
        <Select
          name="accountId"
          label={t('manager.detail.account')}
          options={choose(t, accountOptions(house, t, format))}
        />
        <Field name="validFrom" type="date" label={t('manager.correct.owner-from')} />
      </Correction>
      {closed.length === 0 ? (
        <p>{t('manager.correct.no-closed')}</p>
      ) : (
        <Correction
          id="correct-heat"
          title="manager.correct.heat"
          submit="manager.correct.heat.submit"
          houseId={houseId}
          action={correctHeat}
          check={checkCorrectHeat}
        >
          <Select
            name="month"
            label={t('manager.correct.closed-month')}
            options={monthOptions(closed)}
          />
          <Field name="consumption" label={t('manager.heat.consumption')} inputMode="decimal" />
        </Correction>
      )}
    </section>
  )
}
