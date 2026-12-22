'use client'

import { useSearchParams } from 'next/navigation'
import {
  createContext,
  useActionState,
  useContext,
  useId,
  useState,
  type SubmitEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import { IDLE, type FieldErrors, type FormAction, type FormState } from '../lib/form.ts'
import { translateCode, type Translate } from '../lib/i18n.ts'
import { useT } from './i18n-provider.tsx'

const FormContext = createContext<FormState>(IDLE)

export interface ActionFormProps {
  action: FormAction
  /** The same check the Server Action makes; `null` when the form is right. */
  check?: (data: FormData) => FieldErrors | null
  submitLabel: string
  /** Names the form for assistive technology and for tests. */
  label: string
  children?: ReactNode
  className?: string
  danger?: boolean
}

function problemText(t: Translate, state: FormState): string | null {
  return state.status === 'error' && state.code !== undefined
    ? translateCode(t, 'error', state.code)
    : null
}

/** A form of a Server Action: works without scripts, shows errors at the fields. */
export function ActionForm(props: ActionFormProps) {
  // Each success changes `done` in the address: the next use of the form starts afresh, with a
  // new idempotency key and without the old error.
  return <FormInstance key={useSearchParams().get('done') ?? ''} {...props} />
}

function FormInstance(props: ActionFormProps) {
  const t = useT()
  const [state, action, pending] = useActionState(props.action, IDLE)
  const [local, setLocal] = useState<FieldErrors | null>(null)
  const shown: FormState = local
    ? { ...state, status: 'error', code: 'validation-failed', fields: local }
    : state

  function onSubmit(event: SubmitEvent<HTMLFormElement>): void {
    const errors = props.check?.(new FormData(event.currentTarget)) ?? null
    setLocal(errors)
    if (errors) event.preventDefault()
  }

  const problem = problemText(t, shown)
  return (
    <FormContext.Provider value={shown}>
      <form
        action={action}
        onSubmit={onSubmit}
        aria-label={props.label}
        className={props.className}
        noValidate
      >
        {problem !== null && (
          <div role="alert" className="alert">
            <p>{problem}</p>
            {shown.blockers && (
              <ul>
                {shown.blockers.map((blocker) => (
                  <li key={blocker}>{translateCode(t, 'blocker', blocker)}</li>
                ))}
              </ul>
            )}
            {shown.lines && (
              <ul>
                {shown.lines.map(({ line, reason }) => (
                  <li key={`${String(line)}-${reason}`}>
                    {t('error.line', { line, reason: translateCode(t, 'reason', reason) })}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {props.children}
        <button type="submit" disabled={pending} className={props.danger ? 'danger' : undefined}>
          {props.submitLabel}
        </button>
      </form>
    </FormContext.Provider>
  )
}

/** What the last attempt typed, or the given value, and what is wrong with it. */
function useField(name: string, initial: string | undefined) {
  const t = useT()
  const state = useContext(FormContext)
  const id = useId()
  const code = state.fields?.[name]
  return {
    id,
    value: state.values?.[name] ?? initial,
    error: code === undefined ? null : translateCode(t, 'field', code),
  }
}

function Labelled(props: {
  id: string
  label: string
  error: string | null
  hint?: string | undefined
  children: ReactNode
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      {props.children}
      {props.hint !== undefined && <small id={`${props.id}-hint`}>{props.hint}</small>}
      {props.error !== null && (
        <span id={`${props.id}-error`} className="field-error">
          {props.error}
        </span>
      )}
    </div>
  )
}

function described(id: string, hint: string | undefined, error: string | null) {
  const ids = [hint === undefined ? '' : `${id}-hint`, error === null ? '' : `${id}-error`]
  const value = ids.filter(Boolean).join(' ')
  return { 'aria-describedby': value || undefined, 'aria-invalid': error !== null || undefined }
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'name' | 'defaultValue'> & {
  name: string
  label: string
  hint?: string
  initial?: string
}

export function Field({ name, label, hint, initial, ...input }: InputProps) {
  const field = useField(name, initial)
  return (
    <Labelled id={field.id} label={label} error={field.error} hint={hint}>
      <input
        {...input}
        {...described(field.id, hint, field.error)}
        id={field.id}
        name={name}
        defaultValue={field.value}
      />
    </Labelled>
  )
}

export function Select(props: {
  name: string
  label: string
  initial?: string
  options: { value: string; label: string }[]
}) {
  const field = useField(props.name, props.initial)
  return (
    <Labelled id={field.id} label={props.label} error={field.error}>
      <select
        key={field.value}
        {...described(field.id, undefined, field.error)}
        id={field.id}
        name={props.name}
        defaultValue={field.value}
      >
        {props.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Labelled>
  )
}

export function TextArea(props: { name: string; label: string; initial?: string; rows?: number }) {
  const field = useField(props.name, props.initial)
  return (
    <Labelled id={field.id} label={props.label} error={field.error}>
      <textarea
        {...described(field.id, undefined, field.error)}
        id={field.id}
        name={props.name}
        rows={props.rows ?? 3}
        defaultValue={field.value}
      />
    </Labelled>
  )
}

/** A value fixed when the form is first shown, such as an idempotency key, kept after an error. */
export function Hidden({ name, value }: { name: string; value: string }) {
  const state = useContext(FormContext)
  return <input type="hidden" name={name} value={state.values?.[name] ?? value} />
}
