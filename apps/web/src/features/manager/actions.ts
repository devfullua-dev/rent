'use server'

import { idSchema, type RouteName } from '@kvartplata/contracts'
import { formValues, text, type FormState } from '../../lib/form.ts'
import type { MessageKey } from '../../lib/i18n.ts'
import { tags } from '../../server/cache.ts'
import { submit } from '../../server/submit.ts'
import { errorsOf, FORMS, type Form } from './forms.ts'

interface Change {
  route: RouteName
  form: Form
  /** Path parameters of the route, from the checked form and the house. */
  params?: (data: FormData, houseId: string) => Record<string, string>
  tags?: (houseId: string) => string[]
  notice: MessageKey
}

/** Nothing leaves before the whole form, its path parameters included, is right. */
async function change(data: FormData, { route, form, params, ...rest }: Change) {
  const house = idSchema.safeParse(text(data, 'house'))
  const fields = errorsOf(form, data)
  if (!house.success || fields) {
    const state: FormState = {
      status: 'error',
      code: 'validation-failed',
      values: formValues(data),
      ...(fields && { fields }),
    }
    return state
  }
  return submit({
    route,
    ...(params && { params: params(data, house.data) }),
    input: form.input(data),
    data,
    tags: rest.tags?.(house.data) ?? [],
    to: `/manager/${house.data}`,
    notice: rest.notice,
  })
}

export async function decideReading(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'decideReading',
    form: FORMS.decision,
    params: () => ({ readingId: text(data, 'readingId') }),
    notice:
      text(data, 'decision') === 'accepted'
        ? 'notice.manager-accepted'
        : 'notice.manager-rejected',
  })
}

export async function replaceMeter(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'replaceMeter',
    form: FORMS.replaceMeter,
    params: () => ({ meterId: text(data, 'meterId') }),
    tags: (houseId) => [tags.house(houseId)],
    notice: 'notice.manager-meter-replaced',
  })
}

export async function installHeatMeter(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'installHeatMeter',
    form: FORMS.installHeatMeter,
    params: () => ({ apartmentId: text(data, 'apartmentId') }),
    tags: (houseId) => [tags.house(houseId)],
    notice: 'notice.manager-heat-meter-installed',
  })
}

export async function saveHeat(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'saveHeat',
    form: FORMS.saveHeat,
    params: (__, houseId) => ({ houseId }),
    notice: 'notice.manager-heat-saved',
  })
}

export async function correctReading(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'correctReading',
    form: FORMS.correctReading,
    notice: 'notice.manager-corrected',
  })
}

export async function correctFacts(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'correctFacts',
    form: FORMS.correctFacts,
    tags: (houseId) => [tags.house(houseId)],
    notice: 'notice.manager-corrected',
  })
}

export async function changeOwner(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'changeOwner',
    form: FORMS.changeOwner,
    tags: (houseId) => [tags.house(houseId)],
    notice: 'notice.manager-corrected',
  })
}

export async function moveOwnership(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'moveOwnership',
    form: FORMS.moveOwnership,
    tags: (houseId) => [tags.house(houseId)],
    notice: 'notice.manager-corrected',
  })
}

export async function correctHeat(_: FormState, data: FormData): Promise<FormState> {
  return change(data, {
    route: 'correctHeat',
    form: FORMS.correctHeat,
    notice: 'notice.manager-corrected',
  })
}
