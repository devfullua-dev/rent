import { LoginForm } from '../../src/features/resident/login-form.tsx'
import { signInUsers } from '../../src/features/resident/sign-in-users.ts'
import { userOptions } from '../../src/features/resident/user-options.ts'
import { ui } from '../../src/server/session.ts'

export default async function LoginPage() {
  const [{ t }, users] = await Promise.all([ui(), signInUsers()])
  return (
    <>
      <h1>{t('login.title')}</h1>
      <LoginForm
        formName={t('login.form')}
        fieldLabel={t('login.user')}
        submitLabel={t('auth.signIn')}
        options={userOptions(t, users)}
      />
    </>
  )
}
