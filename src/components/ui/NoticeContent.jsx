import React from 'react';
import { Link } from 'react-router-dom';
import Icon from 'components/AppIcon';
import Tooltip from './Tooltip';
import { isExternalLink } from 'lib/notices';

const TONE_ICON = { celebration: 'Sparkles', info: 'Info', warning: 'AlertTriangle' };
const BTN = 'flex-none rounded-full bg-(--notice-btn) text-white text-[12.5px] font-semibold px-3 py-1 max-md:min-h-[32px] max-md:inline-flex max-md:items-center hover:opacity-90 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current';

/** Inside the top strip (ZNLY-466): icon or emoji, the message (wraps, never truncated), an optional link, and the dismiss x. onDismiss missing = the admin preview. */
export default function NoticeContent({ notice, onDismiss }) {
  const { message, tone, emoji, link_url: url, link_label: label } = notice;
  return (
    <>
      {emoji ? <span className="flex-none text-base leading-none mt-0.5" aria-hidden="true">{emoji}</span> : <Icon name={TONE_ICON[tone] || 'Info'} size={16} className="flex-none mt-0.5" />}
      <span className="font-medium min-w-0 text-left leading-[1.35] wrap-break-word">{message}</span>
      {url && (isExternalLink(url)
        ? <a href={url} target="_blank" rel="noopener noreferrer" className={BTN}>{label} →</a>
        : <Link to={url} className={BTN}>{label} →</Link>)}
      {onDismiss ? (
        <Tooltip label="Dismiss" className="absolute right-0 top-0 inline-flex">
          <button type="button" aria-label="Dismiss this notice" onClick={onDismiss}
            className="w-11 h-10 max-md:h-11 inline-flex items-center justify-center hover:bg-black/5 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-current">
            <Icon name="X" size={16} />
          </button>
        </Tooltip>
      ) : (
        <span className="absolute right-0 top-0 w-11 h-10 inline-flex items-center justify-center" aria-hidden="true"><Icon name="X" size={16} /></span>
      )}
    </>
  );
}
