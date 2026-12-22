import { ActionForm, Field, Hidden, Select } from '../../components/form.tsx'
import { ui } from '../../server/session.ts'
import { replaceMeter } from './actions.ts'
import { checkReplaceMeter } from './checks.ts'
import { choose, meterOptions, type House } from './house-labels.ts'

export async function MeterReplacement({ house }: { house: House }) {
  const { t, format } = await ui()
  const title = t('manager.replace.title')
  const heat = house.apartments.some(({ meters }) => meters.some((m) => m.service === 'heat'))
  return (
    <section aria-labelledby="replace-title">
      <h2 id="replace-title">{title}</h2>
      <ActionForm
        action={replaceMeter}
        check={checkReplaceMeter}
        label={title}
        submitLabel={t('manager.replace.submit')}
      >
        <Hidden name="house" value={house.house.id} />
        <Select
          name="meterId"
          label={t('manager.replace.meter')}
          options={choose(t, meterOptions(house, t, format, true))}
        />
        <Field
          name="finalValue"
          label={t(heat ? 'manager.replace.final-mixed' : 'manager.replace.final')}
          hint={t('manager.replace.final-hint')}
          inputMode="decimal"
        />
        <Field name="serial" label={t('manager.replace.serial')} autoComplete="off" />
        <Field name="initialValue" label={t(heat ? 'manager.replace.initial-mixed' : 'manager.replace.initial')} inputMode="decimal" />
      </ActionForm>
    </section>
  )
}
