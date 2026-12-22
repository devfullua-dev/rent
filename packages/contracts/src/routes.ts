import { z } from 'zod'
import {
  accountListSchema,
  myMetersSchema,
  myPaymentListSchema,
  myReceiptListSchema,
  receiptParamsSchema,
  receiptSchema,
  submitReadingsSchema,
  submittedReadingsSchema,
} from './account.ts'
import {
  localeSchema,
  signInSchema,
  userListSchema,
  userSchema,
  type Role,
} from './auth.ts'
import type { ErrorCode } from './errors.ts'
import {
  anomalyListSchema,
  changeOwnerSchema,
  correctFactsSchema,
  correctHeatSchema,
  correctionListSchema,
  correctReadingSchema,
  createdSchema,
  heatListSchema,
  houseDetailsSchema,
  houseListSchema,
  houseParamsSchema,
  meterParamsSchema,
  moveOwnershipSchema,
  readingDecisionSchema,
  readingParamsSchema,
  replaceMeterSchema,
  saveHeatSchema,
} from './manager.ts'
import {
  allocateSchema,
  allocationListSchema,
  allocationParamsSchema,
  notificationListSchema,
  paymentParamsSchema,
  reverseSchema,
  setClockSchema,
  statementListSchema,
  statementParamsSchema,
  statementSchema,
  unallocatedListSchema,
  uploadStatementSchema,
} from './payments.ts'
import {
  calculationQueuedSchema,
  periodDetailsSchema,
  periodListSchema,
  periodParamsSchema,
  periodSchema,
} from './periods.ts'

export interface RouteContract {
  method: 'get' | 'post' | 'put' | 'delete'
  path: string
  summary: string
  /** `public`, or the roles that may call it with a session. */
  access: 'public' | readonly Role[]
  params?: z.ZodObject
  body?: z.ZodType
  response: { status: 200 | 201 | 202 | 204; schema?: z.ZodType }
  errors: readonly ErrorCode[]
}

export const healthSchema = z.object({ status: z.literal('ok') })
export const setLocaleSchema = z.object({ locale: localeSchema })

const ANYONE = ['owner', 'manager', 'accountant'] as const
const OWNER = ['owner'] as const
const MANAGER = ['manager'] as const
const ACCOUNTANT = ['accountant'] as const

// What any route with a session, parameters or a body can answer.
const READ = ['unauthenticated', 'forbidden', 'internal'] as const
const ONE = ['validation-failed', 'unauthenticated', 'forbidden', 'not-found', 'internal'] as const
const WRITE = [...ONE, 'conflict', 'payload-too-large'] as const

export const ROUTES = {
  health: {
    method: 'get',
    path: '/health',
    summary: 'Liveness probe',
    access: 'public',
    response: { status: 200, schema: healthSchema },
    errors: ['internal'],
  },
  listUsers: {
    method: 'get',
    path: '/auth/users',
    summary: 'Seed users available for sign-in',
    access: 'public',
    response: { status: 200, schema: userListSchema },
    errors: ['internal'],
  },
  signIn: {
    method: 'post',
    path: '/auth/session',
    summary: 'Start a session for a seed user',
    access: 'public',
    body: signInSchema,
    response: { status: 201, schema: userSchema },
    errors: ['validation-failed', 'not-found', 'payload-too-large', 'internal'],
  },
  signOut: {
    method: 'delete',
    path: '/auth/session',
    summary: 'End the current session',
    access: ANYONE,
    response: { status: 204 },
    errors: ['unauthenticated', 'internal'],
  },
  currentUser: {
    method: 'get',
    path: '/auth/me',
    summary: 'User of the current session',
    access: ANYONE,
    response: { status: 200, schema: userSchema },
    errors: ['unauthenticated', 'internal'],
  },
  setLocale: {
    method: 'put',
    path: '/auth/locale',
    summary: 'Choose the interface language',
    access: ANYONE,
    body: setLocaleSchema,
    response: { status: 200, schema: userSchema },
    errors: WRITE,
  },

  myAccounts: {
    method: 'get',
    path: '/account',
    summary: 'Accounts of the owner with debt and penalty',
    access: OWNER,
    response: { status: 200, schema: accountListSchema },
    errors: READ,
  },
  myMeters: {
    method: 'get',
    path: '/account/meters',
    summary: 'Meters of the owner and the submission window',
    access: OWNER,
    response: { status: 200, schema: myMetersSchema },
    errors: [...READ, 'conflict'],
  },
  myReceipts: {
    method: 'get',
    path: '/account/receipts',
    summary: 'Closed receipts of the owner',
    access: OWNER,
    response: { status: 200, schema: myReceiptListSchema },
    errors: READ,
  },
  myPayments: {
    method: 'get',
    path: '/account/payments',
    summary: 'Payments given to the accounts of the owner',
    access: OWNER,
    response: { status: 200, schema: myPaymentListSchema },
    errors: READ,
  },
  submitReadings: {
    method: 'post',
    path: '/account/readings',
    summary: 'Submit water readings of the current window',
    access: OWNER,
    body: submitReadingsSchema,
    response: { status: 201, schema: submittedReadingsSchema },
    errors: [...WRITE, 'window-closed', 'reading-below-previous'],
  },
  receipt: {
    method: 'get',
    path: '/receipts/{accountId}/{month}',
    summary: 'One receipt',
    access: ANYONE,
    params: receiptParamsSchema,
    response: { status: 200, schema: receiptSchema },
    errors: ONE,
  },

  houses: {
    method: 'get',
    path: '/houses',
    summary: 'Houses of the manager',
    access: MANAGER,
    response: { status: 200, schema: houseListSchema },
    errors: READ,
  },
  house: {
    method: 'get',
    path: '/houses/{houseId}',
    summary: 'Apartments, owners and meters of a house',
    access: MANAGER,
    params: houseParamsSchema,
    response: { status: 200, schema: houseDetailsSchema },
    errors: ONE,
  },
  anomalies: {
    method: 'get',
    path: '/houses/{houseId}/anomalies',
    summary: 'Readings waiting for a decision',
    access: MANAGER,
    params: houseParamsSchema,
    response: { status: 200, schema: anomalyListSchema },
    errors: ONE,
  },
  decideReading: {
    method: 'post',
    path: '/readings/{readingId}/decision',
    summary: 'Accept or reject an anomalous reading',
    access: MANAGER,
    params: readingParamsSchema,
    body: readingDecisionSchema,
    response: { status: 204 },
    errors: [...WRITE, 'reading-below-previous'],
  },
  replaceMeter: {
    method: 'post',
    path: '/meters/{meterId}/replacement',
    summary: 'Replace a water meter',
    access: MANAGER,
    params: meterParamsSchema,
    body: replaceMeterSchema,
    response: { status: 201, schema: createdSchema },
    errors: WRITE,
  },
  heatReadings: {
    method: 'get',
    path: '/houses/{houseId}/heat',
    summary: 'Heat meter of a house by month',
    access: MANAGER,
    params: houseParamsSchema,
    response: { status: 200, schema: heatListSchema },
    errors: ONE,
  },
  saveHeat: {
    method: 'put',
    path: '/houses/{houseId}/heat',
    summary: 'Save the heat meter of an open month',
    access: MANAGER,
    params: houseParamsSchema,
    body: saveHeatSchema,
    response: { status: 204 },
    errors: WRITE,
  },
  corrections: {
    method: 'get',
    path: '/houses/{houseId}/corrections',
    summary: 'Corrections of a house',
    access: MANAGER,
    params: houseParamsSchema,
    response: { status: 200, schema: correctionListSchema },
    errors: ONE,
  },
  correctReading: {
    method: 'post',
    path: '/corrections/reading',
    summary: 'Correct a water reading',
    access: MANAGER,
    body: correctReadingSchema,
    response: { status: 201, schema: createdSchema },
    errors: [...WRITE, 'reading-below-previous'],
  },
  correctFacts: {
    method: 'post',
    path: '/corrections/facts',
    summary: 'Correct area or residents',
    access: MANAGER,
    body: correctFactsSchema,
    response: { status: 201, schema: createdSchema },
    errors: WRITE,
  },
  changeOwner: {
    method: 'post',
    path: '/corrections/owner',
    summary: 'Give an apartment a new owner',
    access: MANAGER,
    body: changeOwnerSchema,
    response: { status: 201, schema: createdSchema },
    errors: WRITE,
  },
  moveOwnership: {
    method: 'post',
    path: '/corrections/owner-date',
    summary: 'Correct the day an owner started',
    access: MANAGER,
    body: moveOwnershipSchema,
    response: { status: 201, schema: createdSchema },
    errors: WRITE,
  },
  correctHeat: {
    method: 'post',
    path: '/corrections/heat',
    summary: 'Correct the heat meter of a month',
    access: MANAGER,
    body: correctHeatSchema,
    response: { status: 201, schema: createdSchema },
    errors: WRITE,
  },

  periods: {
    method: 'get',
    path: '/periods',
    summary: 'All periods',
    access: ACCOUNTANT,
    response: { status: 200, schema: periodListSchema },
    errors: READ,
  },
  period: {
    method: 'get',
    path: '/periods/{month}',
    summary: 'Readiness and receipts of a period',
    access: ACCOUNTANT,
    params: periodParamsSchema,
    response: { status: 200, schema: periodDetailsSchema },
    errors: ONE,
  },
  calculatePeriod: {
    method: 'post',
    path: '/periods/{month}/calculation',
    summary: 'Ask for a calculation of an open period',
    access: ACCOUNTANT,
    params: periodParamsSchema,
    response: { status: 202, schema: calculationQueuedSchema },
    errors: WRITE,
  },
  closePeriod: {
    method: 'post',
    path: '/periods/{month}/closing',
    summary: 'Freeze the receipts of a period',
    access: ACCOUNTANT,
    params: periodParamsSchema,
    response: { status: 200, schema: periodSchema },
    errors: [...WRITE, 'period-not-ready'],
  },

  uploadStatement: {
    method: 'post',
    path: '/statements',
    summary: 'Upload a bank statement',
    access: ACCOUNTANT,
    body: uploadStatementSchema,
    response: { status: 202, schema: statementSchema },
    errors: [...WRITE, 'statement-invalid'],
  },
  statements: {
    method: 'get',
    path: '/statements',
    summary: 'Uploaded statements',
    access: ACCOUNTANT,
    response: { status: 200, schema: statementListSchema },
    errors: READ,
  },
  statement: {
    method: 'get',
    path: '/statements/{statementId}',
    summary: 'Result of one statement',
    access: ACCOUNTANT,
    params: statementParamsSchema,
    response: { status: 200, schema: statementSchema },
    errors: ONE,
  },
  unallocatedPayments: {
    method: 'get',
    path: '/payments/unallocated',
    summary: 'Payments waiting for manual allocation',
    access: ACCOUNTANT,
    response: { status: 200, schema: unallocatedListSchema },
    errors: READ,
  },
  allocations: {
    method: 'get',
    path: '/payments/allocations',
    summary: 'Journal of allocations',
    access: ACCOUNTANT,
    response: { status: 200, schema: allocationListSchema },
    errors: READ,
  },
  allocatePayment: {
    method: 'post',
    path: '/payments/{paymentId}/allocations',
    summary: 'Give a payment to accounts',
    access: ACCOUNTANT,
    params: paymentParamsSchema,
    body: allocateSchema,
    response: { status: 204 },
    errors: WRITE,
  },
  reverseAllocation: {
    method: 'post',
    path: '/allocations/{allocationId}/reversal',
    summary: 'Undo a wrong allocation',
    access: ACCOUNTANT,
    params: allocationParamsSchema,
    body: reverseSchema,
    response: { status: 204 },
    errors: WRITE,
  },

  notifications: {
    method: 'get',
    path: '/notifications',
    summary: 'Notification journal of the user',
    access: ANYONE,
    response: { status: 200, schema: notificationListSchema },
    errors: READ,
  },

  setTestClock: {
    method: 'put',
    path: '/test/clock',
    summary: 'Move the shifted clock; exists only when switched on, needs the secret header',
    access: 'public',
    body: setClockSchema,
    response: { status: 204 },
    errors: ['validation-failed', 'forbidden', 'not-found', 'payload-too-large', 'internal'],
  },
} as const satisfies Record<string, RouteContract>

export type RouteName = keyof typeof ROUTES
