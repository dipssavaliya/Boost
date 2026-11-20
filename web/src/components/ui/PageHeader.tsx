import { useEffect, type ReactNode } from "react";

/**
 * Every page starts with one h1. The app shell moves focus here after navigation, so
 * screen reader and keyboard users land at the top of the new page.
 */
export function PageHeader({ title, description, actions, docTitle }: { title: string; description?: ReactNode; actions?: ReactNode; docTitle?: string }) {
  useEffect(() => {
    document.title = `${docTitle ?? title} · Boost`;
  }, [title, docTitle]);
  return (
    <header className="page-header">
      <div className="page-header__text">
        <h1 id="page-title" tabIndex={-1}>
          {title}
        </h1>
        {description && <div className="page-header__description">{description}</div>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  );
}

export function Section({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="section" aria-labelledby={id ? `${id}-title` : undefined} id={id}>
      <div className="section__header">
        <h2 id={id ? `${id}-title` : undefined}>{title}</h2>
        {description && <div className="section__description">{description}</div>}
      </div>
      {children}
    </section>
  );
}
