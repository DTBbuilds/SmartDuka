import { ArrowUpRight } from 'lucide-react';

export function DTBAuthCredit(){
 return <footer className="mt-6 flex justify-center pb-2">
   <a href="https://www.dtbtech.org/" target="_blank" rel="noopener noreferrer" className="group inline-flex max-w-full min-h-16 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-left shadow-sm transition-colors hover:border-primary/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" aria-label="Powered by DTB Technologies — visit website (opens in a new tab)">
     {/* Local brand asset, no third-party request on the authentication page. */}
     <img src="/brand/dtb-technologies.svg" alt="" width="52" height="52" className="h-[52px] w-[52px] shrink-0 rounded-lg object-contain"/>
     <span className="min-w-0 leading-tight"><span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Powered by</span><span className="mt-1 block text-sm font-bold text-foreground sm:text-base">DTB Technologies</span></span>
     <ArrowUpRight aria-hidden="true" className="ml-1 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary"/>
   </a>
 </footer>;
}
