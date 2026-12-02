import { Suspense } from 'react';
import { Activity } from 'lucide-react';
import { LoginForm } from './login-form';

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-xl">
            <Activity className="size-6" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">VitalsPulse</h1>
            <p className="text-muted-foreground text-sm">
              Monitoramento de PageSpeed e Core Web Vitals
            </p>
          </div>
        </div>
        {/* useSearchParams needs a Suspense boundary under cacheComponents. */}
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
