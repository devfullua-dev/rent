import Link from 'next/link'
import type { Answer } from '../../server/api.ts'
import { ui } from '../../server/session.ts'

export async function HouseSwitcher({
  houses,
  current,
}: {
  houses: Answer<'houses'>['houses']
  current: string
}) {
  const { t } = await ui()
  if (houses.length < 2) return null
  return (
    <nav aria-label={t('manager.houses.label')}>
      <ul>
        {houses.map((house) => (
          <li key={house.id}>
            <Link
              href={`/manager/${house.id}`}
              aria-current={house.id === current ? 'page' : undefined}
            >
              {t('manager.houses.link', { number: house.number, address: house.address })}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
