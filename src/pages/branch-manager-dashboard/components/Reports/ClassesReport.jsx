import React, { useEffect, useMemo, useState } from 'react';
import { useBranch } from 'contexts/BranchContext';
import { useIndustry } from 'hooks/useIndustry';
import { downloadCsv } from 'utils/csvExport';
import { getReportRange } from 'utils/reportPeriod';
import { nepalLocalDate } from 'utils/periodPresets';
import { fetchClassesReport } from 'services/api';
import ReportFrame from './ReportFrame';
import { fillLabels } from './reportRegistry';
import { num } from './businessHealthView';
import { COLUMNS, DEFINITIONS, buildTiles, exportRows, totalsOf } from './classesReportView';

const th = 'px-3.5 py-2 text-[11px] font-medium text-text-tertiary bg-background border-b border-border whitespace-nowrap';
const td = 'px-3.5 py-2.5 border-b border-border text-[12.5px]';
const numTd = `${td} text-right font-data tabular-nums whitespace-nowrap`;

// Fitness only: what each instructor taught, for the header's branch scope (one branch, or all) and the chosen period.
const ClassesReport = ({ periodId, onPeriod, custom, onCustom, reopen, onBack, onHome, titleExtra, isFavourite, onToggleFav }) => {
  const { branchId, branches, isOverall, loading: branchLoading } = useBranch();
  const { staffLabel } = useIndustry();
  const range = useMemo(() => getReportRange(periodId, nepalLocalDate(), custom), [periodId, custom?.from, custom?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = (isOverall ? branches.map((b) => b.id) : [branchId]).filter(Boolean).join(',');
  const [state, setState] = useState({ rows: null, previous: null, failed: false });

  useEffect(() => {
    if (branchLoading || !key) return undefined;
    let alive = true;
    setState({ rows: null, previous: null, failed: false });
    const branchIds = key.split(',');
    Promise.all([fetchClassesReport({ branchIds, from: range.from, to: range.to }), fetchClassesReport({ branchIds, ...range.prev })]).then(([now, before]) => {
      if (!alive) return;
      const failed = [now, before].some((r) => r.error || !r.data?.rows); // no rows at all: no branch in scope for this caller
      setState({ rows: failed ? null : now.data.rows, previous: failed ? null : before.data.rows, failed });
    });
    return () => { alive = false; };
  }, [branchLoading, key, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const { rows, previous, failed } = state;
  const ready = !!rows?.length;
  const total = ready ? totalsOf(rows) : null;

  return (
    <ReportFrame
      groupLabel="Team" title="Classes" subtitle={fillLabels('What each {staff} taught, who came and who did not.', { staffLabel: staffLabel.toLowerCase() })}
      titleExtra={titleExtra} reopen={reopen} onBack={onBack} onHome={onHome}
      range={range} periodId={periodId} onPeriod={onPeriod} onCustom={onCustom}
      tiles={ready ? buildTiles(rows, previous) : []}
      previousNote={ready && !previous.length ? `No data for the previous ${range.days} days yet.` : null}
      definitions={DEFINITIONS.map((d) => ({ ...d, term: fillLabels(d.term, { staffLabel }) }))}
      isFavourite={isFavourite} onToggleFav={onToggleFav}
      onExport={ready ? () => downloadCsv(`classes-${range.from}-to-${range.to}.csv`, exportRows(rows, staffLabel)) : null}
    >
      {!rows && !failed && <p className="py-12 text-center text-sm text-text-secondary">Loading…</p>}
      {failed && <p className="py-12 text-center text-sm text-error">Couldn't load Classes. Please try again.</p>}
      {rows && !ready && (
        <div className="border border-dashed border-border rounded-spa-lg bg-surface p-7 text-center text-sm text-text-secondary leading-relaxed">
          <b className="block text-text-primary mb-1">No classes in this period</b>A class shows here once it is closed or cancelled.
        </div>
      )}
      {ready && (
        <div className="bg-surface border border-border rounded-spa-lg overflow-x-auto">
          <table className="w-full border-collapse">
            <thead><tr><th className={`${th} text-left`}>{staffLabel}</th>{COLUMNS.map((c) => <th key={c.key} className={`${th} text-right`}>{c.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.therapist_id}><td className={`${td} whitespace-nowrap`}>{r.name}</td>{COLUMNS.map((c) => <td key={c.key} className={numTd}>{num(r[c.key])}</td>)}</tr>
              ))}
              <tr><td className={`${td} font-semibold`}>Total</td>{COLUMNS.map((c) => <td key={c.key} className={`${numTd} font-semibold`}>{num(total[c.key])}</td>)}</tr>
            </tbody>
          </table>
        </div>
      )}
    </ReportFrame>
  );
};

export default ClassesReport;
