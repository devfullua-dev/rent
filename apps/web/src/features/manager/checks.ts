'use client'

import { errorsOf, FORMS } from './forms.ts'

export const checkDecision = (data: FormData) => errorsOf(FORMS.decision, data)
export const checkReplaceMeter = (data: FormData) => errorsOf(FORMS.replaceMeter, data)
export const checkInstallHeatMeter = (data: FormData) => errorsOf(FORMS.installHeatMeter, data)
export const checkSaveHeat = (data: FormData) => errorsOf(FORMS.saveHeat, data)
export const checkCorrectReading = (data: FormData) => errorsOf(FORMS.correctReading, data)
export const checkCorrectFacts = (data: FormData) => errorsOf(FORMS.correctFacts, data)
export const checkChangeOwner = (data: FormData) => errorsOf(FORMS.changeOwner, data)
export const checkMoveOwnership = (data: FormData) => errorsOf(FORMS.moveOwnership, data)
export const checkCorrectHeat = (data: FormData) => errorsOf(FORMS.correctHeat, data)
