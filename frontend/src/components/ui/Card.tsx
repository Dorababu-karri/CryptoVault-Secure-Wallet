import type { ReactNode } from 'react';

interface CardProps {
  children: ReactNode;
  className?: string;
}

export function Card({ children, className = '' }: CardProps) {
  return (
    <div className={`bg-cv-surface/90 backdrop-blur-xl border border-cv-border rounded-2xl shadow-2xl p-6 md:p-8 ${className}`}>
      {children}
    </div>
  );
}
