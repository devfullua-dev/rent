import { ActionForm, Field, Hidden, Select } from '../../components/form.tsx'
import { ui } from '../../server/session.ts'
import { installHeatMeter } from './actions.ts'
import { checkInstallHeatMeter } from './checks.ts'
import { apartmentOptions, choose, type House } from './house-labels.ts'

export async function HeatMeterInstallation({ house }: { house: House }) {
  const { t } = await ui()
  const title = t('manager.install.title')
  return (
    <section aria-labelledby="install-title">
      <h2 id="install-title">{title}</h2>
      <ActionForm
        action={installHeatMeter}
        check={checkInstallHeatMeter}
        label={title}
        submitLabel={t('manager.install.submit')}
      >
        <Hidden name="house" value={house.house.id} />
        <Select
          name="apartmentId"
          label={t('manager.install.apartment')}
          options={choose(t, apartmentOptions(house, t))}
        />
        <Field name="serial" label={t('manager.install.serial')} autoComplete="off" />
        <Field name="initialValue" label={t('manager.install.initial')} inputMode="decimal" />
      </ActionForm>
    </section>
  )
}
