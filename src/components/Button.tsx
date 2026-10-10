import type { ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline';
  fullWidth?: boolean;
}

export function Button({ 
  children, 
  variant = 'primary', 
  fullWidth = false, 
  className = '', 
  ...props 
}: ButtonProps) {
  const baseStyles = 'inline-flex items-center justify-center rounded-xl font-medium transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-cv-base disabled:opacity-50 disabled:cursor-not-allowed';
  
  const variants = {
    primary: 'bg-cv-accent hover:bg-cv-accent/90 text-white shadow-lg shadow-cv-accent/20 border border-cv-accent/50 focus:ring-cv-accent px-6 py-3 text-lg',
    secondary: 'bg-cv-surface hover:bg-cv-surface-light text-cv-text-primary border border-cv-border focus:ring-cv-border-light px-4 py-2 text-sm',
    outline: 'bg-transparent hover:bg-cv-surface text-cv-text-secondary border border-cv-border focus:ring-cv-border-light px-4 py-2 text-sm'
  };

  const widthClass = fullWidth ? 'w-full' : '';

  return (
    <button 
      className={`${baseStyles} ${variants[variant]} ${widthClass} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
