export function Header() {
  return (
    <header className="w-full py-5 px-8 border-b border-cv-border bg-cv-base/80 backdrop-blur-md sticky top-0 z-50">
      <div className="max-w-7xl mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2 cursor-pointer">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cv-accent to-cv-accent-blue flex items-center justify-center shadow-lg shadow-cv-accent/20">
            <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>
          <span className="text-xl font-bold tracking-tight text-cv-text-primary">
            CryptoVault
          </span>
        </div>
        
        <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-cv-text-secondary">
          <span className="hover:text-cv-text-primary cursor-not-allowed opacity-50 transition-colors">Exchange</span>
          <span className="hover:text-cv-text-primary cursor-not-allowed opacity-50 transition-colors">Pools</span>
          <span className="hover:text-cv-text-primary cursor-not-allowed opacity-50 transition-colors">Portfolio</span>
        </nav>

        <div className="flex items-center">
          <div className="px-4 py-1.5 rounded-full border border-cv-accent/30 bg-cv-accent/10 text-cv-accent text-xs font-semibold tracking-wide flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-cv-accent animate-pulse"></span>
            Sepolia Testnet
          </div>
        </div>
      </div>
    </header>
  );
}
