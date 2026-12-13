import React, { useCallback, useEffect, useState } from 'react';
import Button from 'components/ui/Button';
import { useAuth } from '../../../../contexts/AuthContext';
import { useIndustry } from '../../../../hooks/useIndustry';
import { fetchLinkConflicts, resolveLinkConflict } from '../../../../services/api';
import { friendlyError } from '../../../../utils/friendlyError';
import { conflictSentence, canLinkNow } from '../../../../services/staffAccessRules';

// "Link needs review" (board B1.4 #3): admins only, shown at the top of the team member list while migration 377 left logins it could not
// link on its own. One plain sentence per row; "Link to <name>" does what the row suggested, "Keep as is" settles it without changing anything.
const LinkConflictsNotice = () => {
  const { profile } = useAuth();
  const { staffLabel } = useIndustry();
  const isAdmin = profile?.role === 'admin';
  const [rows, setRows] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [errors, setErrors] = useState({});

  const load = useCallback(async () => {
    const { data } = await fetchLinkConflicts();
    setRows(data || []);
  }, []);
  useEffect(() => { if (isAdmin) load(); }, [isAdmin, load]);

  if (!isAdmin || rows.length === 0) return null;

  const settle = async (row, action) => {
    setBusyId(row.id);
    setErrors((e) => ({ ...e, [row.id]: null }));
    const res = await resolveLinkConflict({ id: row.id, action });
    setBusyId(null);
    if (res.error) { setErrors((e) => ({ ...e, [row.id]: friendlyError(res.error, 'Couldn\'t save. Try again.') })); return; }
    load();
  };

  return (
    <div className="mb-4 space-y-2.5" data-link-conflicts>
      {rows.map((r) => (
        <section key={r.id} className="bg-[#FEF3C7] border border-[#F3D78A] rounded-xl p-3.5 space-y-2" data-link-conflict={r.reason}>
          <b className="block text-body-2-regular text-[#6B3A04]">This login could not be linked automatically</b>
          <p className="text-caption-1-regular text-[#6B3A04] leading-relaxed">{conflictSentence(r, staffLabel)}</p>
          <div className="flex gap-2 flex-wrap">
            {canLinkNow(r) && <Button variant="secondary" size="sm" disabled={busyId === r.id} onClick={() => settle(r, 'link')}>Link to {r.therapistName}</Button>}
            <Button variant="secondary" size="sm" disabled={busyId === r.id} onClick={() => settle(r, 'keep')}>Keep as is</Button>
          </div>
          {errors[r.id] && <p className="text-caption-1-regular text-error">{errors[r.id]}</p>}
        </section>
      ))}
    </div>
  );
};

export default LinkConflictsNotice;
