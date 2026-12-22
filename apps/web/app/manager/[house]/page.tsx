import { idSchema } from '@kvartplata/contracts'
import { notFound } from 'next/navigation'
import { Notice } from '../../../src/components/notice.tsx'
import { Anomalies } from '../../../src/features/manager/anomalies.tsx'
import { Apartments } from '../../../src/features/manager/apartments.tsx'
import { CorrectionForms } from '../../../src/features/manager/correction-forms.tsx'
import { CorrectionList } from '../../../src/features/manager/correction-list.tsx'
import { Heat } from '../../../src/features/manager/heat.tsx'
import { HouseSwitcher } from '../../../src/features/manager/house-switcher.tsx'
import { HeatMeterInstallation } from '../../../src/features/manager/heat-meter.tsx'
import { MeterReplacement } from '../../../src/features/manager/meter-replacement.tsx'
import { read } from '../../../src/server/api.ts'
import { readCached, tags } from '../../../src/server/cache.ts'
import { requireUser, ui } from '../../../src/server/session.ts'

export default async function HousePage(props: {
  params: Promise<{ house: string }>
  searchParams: Promise<{ notice?: string | string[] }>
}) {
  await requireUser('manager')
  const id = idSchema.safeParse((await props.params).house)
  if (!id.success) notFound()
  const houseId = id.data
  const params = { houseId }
  // Only the house changes by nothing but actions of this page; the rest is read live.
  const [{ houses }, house, { anomalies }, { readings }, { corrections }] = await Promise.all([
    read('houses'),
    readCached('house', [tags.house(houseId)], params),
    read('anomalies', { params }),
    read('heatReadings', { params }),
    read('corrections', { params }),
  ])
  const { t } = await ui()
  return (
    <>
      <h1>
        {t('manager.title', { number: house.house.number, address: house.house.address })}
      </h1>
      <HouseSwitcher houses={houses} current={houseId} />
      <Notice code={(await props.searchParams).notice} />
      <Anomalies houseId={houseId} anomalies={anomalies} />
      <Apartments house={house} />
      <MeterReplacement house={house} />
      <HeatMeterInstallation house={house} />
      <Heat houseId={houseId} readings={readings} />
      <CorrectionForms house={house} heat={readings} />
      <CorrectionList house={house} corrections={corrections} />
    </>
  )
}
