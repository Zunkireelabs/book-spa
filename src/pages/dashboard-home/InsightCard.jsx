import React, { useState } from 'react';
import Button from 'components/ui/Button';
import Icon from '../../components/AppIcon';
import { sourceLine } from '../../lib/insightText';
import Tooltip from 'components/ui/Tooltip';

/**
 * One Insight ✦ (ZNLY-146): the key fact in bold, ONE primary action, "Why?" with the evidence, then 👍 👎 Snooze Dismiss.
 * The action opens something the user then confirms; it never acts on its own. `copy` is describeInsight(): { lead, evidence, cta }.
 * ✦ marks suggestions only, never facts.
 */
const InsightCard = ({ item, copy, onAct, onFeedback, busy = false, note = null, canAct = true }) => {
  const [why, setWhy] = useState(false);
  const [vote, setVote] = useState(null);
  const icon = 'w-7 h-7 grid place-items-center rounded-md text-gray-400 hover:text-gray-800 hover:bg-gray-100';

  const sendVote = (v) => { setVote(v); onFeedback(item, v); };

  return (
    <div className="py-3 first:pt-0 last:pb-0 border-b border-gray-100 last:border-b-0">
      <div className="flex items-start gap-2.5">
        <span className="text-accent text-[15px] leading-5 mt-px shrink-0" aria-hidden="true">✦</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-gray-700 leading-5">
            {copy.lead.map((seg, i) => (seg.b ? <b key={i} className="font-semibold text-gray-900">{seg.t}</b> : <span key={i}>{seg.t}</span>))}
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {copy.cta && canAct && (
              <Button size="sm" variant={copy.cta.kind === 'draft' ? 'primary' : 'secondary'} iconName={copy.cta.kind === 'draft' ? 'MessageSquare' : undefined} disabled={busy} onClick={() => onAct(item)}>{copy.cta.label}</Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setWhy((w) => !w)} aria-expanded={why}>Why?</Button>
            <span className="ml-auto flex items-center">
              <Tooltip label="Helpful" className="contents"><Button variant="ghost" size="small" iconOnly iconName="ThumbsUp" onClick={() => sendVote('up')} aria-pressed={vote === 'up'} aria-label="Helpful" /></Tooltip>
              <Tooltip label="Not helpful" className="contents"><Button variant="ghost" size="small" iconOnly iconName="ThumbsDown" onClick={() => sendVote('down')} aria-pressed={vote === 'down'} aria-label="Not helpful" /></Tooltip>
              <Tooltip label="Snooze" className="contents"><Button variant="ghost" size="small" iconOnly iconName="AlarmClock" onClick={() => onFeedback(item, 'snooze')} aria-label="Snooze" /></Tooltip>
              <Tooltip label="Dismiss" className="contents"><Button variant="ghost" size="small" iconOnly iconName="X" onClick={() => onFeedback(item, 'dismiss')} aria-label="Dismiss" /></Tooltip>
            </span>
          </div>
          {note && <p className="mt-1.5 text-caption-1-regular text-success" role="status">{note}</p>}
          {why && (
            <div className="mt-2 rounded-lg bg-background border border-gray-200 px-3 py-2.5">
              <p className="text-caption-1-semibold text-gray-900">Why am I seeing this?</p>
              <ul className="mt-1 list-disc pl-4 space-y-0.5 text-caption-1-regular text-gray-700">
                {copy.evidence.map(([k, v], i) => <li key={i}>{k}: {v}</li>)}
              </ul>
              <p className="mt-1.5 text-caption-2-regular text-gray-400">{sourceLine(item)}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default InsightCard;
