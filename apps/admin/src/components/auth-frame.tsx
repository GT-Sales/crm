import type { ReactNode } from 'react';
import { ArrowUpRightIcon, CheckIcon, Layers3Icon, LockKeyholeIcon } from 'lucide-react';
import { ThemeToggle } from './theme-toggle';

function AuthBrand({ className }: { className?: string }) {
  return (
    <div className={className}>
      <span className="auth-monogram" aria-hidden="true">
        GT
      </span>
      <span className="auth-wordmark">GT Sales CRM</span>
    </div>
  );
}

/** A decorative stack of lead records built from the same shapes as the workspace. */
function LeadIllustration() {
  return (
    <div className="auth-illustration" aria-hidden="true">
      <span className="auth-paper auth-paper-back" />
      <span className="auth-paper auth-paper-middle" />
      <div className="auth-paper auth-paper-front">
        <div className="auth-paper-toolbar">
          <span className="auth-paper-icon">
            <Layers3Icon />
          </span>
          <div className="auth-paper-lines">
            <span />
            <span />
          </div>
          <ArrowUpRightIcon />
        </div>
        {[1, 2, 3].map((row) => (
          <div className="auth-paper-row" key={row}>
            <span />
            <div className="auth-paper-lines">
              <span />
              <span />
            </div>
            <i />
          </div>
        ))}
      </div>
      <span className="auth-illustration-check">
        <CheckIcon />
      </span>
    </div>
  );
}

/** Shared staff entry layout; the forms retain their existing auth behavior. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="auth-frame">
      <aside className="auth-brand-panel">
        <AuthBrand className="auth-brand" />
        <div className="auth-brand-content">
          <p className="auth-brand-title">From first enquiry to follow-through.</p>
          <p className="auth-brand-description">
            Work your leads, orders and follow-ups across all your sites.
          </p>
          <LeadIllustration />
        </div>
        <p className="auth-staff-label">
          <LockKeyholeIcon aria-hidden="true" />
          Staff workspace
        </p>
      </aside>
      <section className="auth-form-area">
        <div className="auth-form-top">
          <AuthBrand className="auth-brand auth-mobile-brand" />
          <ThemeToggle />
        </div>
        {children}
      </section>
    </main>
  );
}
