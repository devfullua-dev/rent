'use client'

import { useT } from '../src/components/i18n-provider.tsx'

export default function ErrorPage({ reset }: { reset: () => void }) {
  const t = useT()
  return (
    <div role="alert" className="alert">
      <h1>{t('error.internal')}</h1>
      <button type="button" onClick={reset}>
        {t('common.retry')}
      </button>
    </div>
  )
}
