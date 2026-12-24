// Phone menu of the platform admin: a floating bar with the main pages, the rest under More (as in StaffSidebar).
import React, { useEffect, useRef, useState } from 'react';
import { RiArrowLeftLine, RiArrowRightSLine, RiMoreLine } from '@remixicon/react';
import { Button } from 'components/base/buttons/button';

// main: [{ key, label, icon, onClick, badge? }]; groups: [[title, items]]; children sit under the groups.
export default function PhoneNav({ main, groups, selected, children }) {
  const [more, setMore] = useState(false); const [small, setSmall] = useState(false); const back = useRef(null); const opener = useRef(null);
  const close = () => { setMore(false); opener.current?.focus(); };
  useEffect(() => { let t; const on = () => { setSmall(true); clearTimeout(t); t = setTimeout(() => setSmall(false), 300); }; document.addEventListener('scroll', on, { capture: true, passive: true }); return () => { document.removeEventListener('scroll', on, { capture: true }); clearTimeout(t); }; }, []);
  useEffect(() => { if (!more) return undefined; back.current?.querySelector('button')?.focus(); document.body.style.overflow = 'hidden'; const key = (e) => e.key === 'Escape' && close(); window.addEventListener('keydown', key); return () => { document.body.style.overflow = ''; window.removeEventListener('keydown', key); }; }, [more]);
  const pill = (on) => `relative flex min-w-[58px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full px-2 transition-all duration-200 ${small ? 'py-1' : 'py-1.5'} ${on ? 'bg-status-lime-background text-status-lime-text' : 'text-text-secondary hover:bg-background-secondary-hover'}`;
  const word = 'text-[10px] leading-none font-medium whitespace-nowrap';
  const inMain = main.some((i) => i.key === selected);
  return (
    <div className="contents lg:hidden">
      <nav aria-label="Main menu" inert={more} className={`fixed bottom-1 left-1/2 z-sidebar flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-separator-border bg-background-primary-default shadow-spa-elevated transition-all duration-200 ease-out ${small ? 'px-1.5 py-1' : 'px-2 py-1.5'}`}>
        {main.map(({ key, label, icon: Icon, onClick, badge }) => <button key={key} type="button" aria-label={badge ? `${label}, ${badge} new` : label} aria-current={key === selected ? 'page' : undefined} onClick={onClick} className={pill(key === selected)}><Icon className="size-5" aria-hidden /><span className={word}>{label}</span>
          {badge > 0 && <span aria-hidden className="absolute top-0.5 left-[calc(50%+4px)] min-w-4 rounded-full bg-accent-500 px-1 text-center text-[10px] leading-4 font-medium text-white">{badge > 99 ? '99+' : badge}</span>}</button>)}
        <button ref={opener} type="button" aria-label="More" aria-expanded={more} onClick={() => setMore(true)} className={pill(more || !inMain)}><RiMoreLine className="size-5" aria-hidden /><span className={word}>More</span></button>
      </nav>
      {more && <div ref={back} role="dialog" aria-modal="true" aria-label="More" className="fixed inset-0 z-modal flex animate-slide-in-right flex-col bg-background-primary-default">
        <div className="flex shrink-0 items-center gap-2 border-b border-separator-border px-3 py-2.5"><Button variant="ghost" size="small" iconOnly leadingIcon={RiArrowLeftLine} aria-label="Back" onClick={close} /><h2 className="text-title-2-medium text-text-primary">More</h2></div>
        <div className="flex-1 overflow-y-auto pb-6">{groups.map(([title, items]) => <section key={title} className="border-b border-separator-border py-2"><h3 className="px-4 pt-2 pb-1 text-caption-1-medium text-text-tertiary">{title}</h3>
          {items.map(({ key, label, icon: Icon, onClick }) => <button key={key} type="button" aria-current={key === selected ? 'page' : undefined} onClick={() => { close(); onClick(); }} className={`flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-start hover:bg-background-secondary-hover ${key === selected ? 'bg-background-secondary-default' : ''}`}><Icon className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden /><span className="flex-1 text-body-medium text-text-primary">{label}</span><RiArrowRightSLine className="size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden /></button>)}</section>)}{children}</div>
      </div>}
    </div>
  );
}
