import Button from 'components/ui/Button';
import React, { useState, useRef, useCallback } from 'react';
import { wordBranch, wordBranches, wordBranchesCap } from '../../utils/industryTerms';
import Icon from '../AppIcon';
import { useBranch, OVERALL_BRANCH_ID } from 'contexts/BranchContext';
import { useMenuNav } from './useMenuNav';
import { MENU_CARD } from './ListToolbarKit';

const TRIGGER_BASE = 'h-(--control-h) flex items-center gap-2 px-2 -ml-2 rounded-spa-lg min-w-0';

// Workspace-style branch switcher. Admins get "Overall" + every branch, multi-branch managers
// get their accessible branches, single-branch managers and staff see the name as plain text.
const BranchSwitcher = () => {
  const { branchId, branchName, branches, isAdmin, isManager, isOverall, switchBranch } = useBranch();
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const close = useCallback(() => setIsOpen(false), []);
  useMenuNav({ open: isOpen, onClose: close, menuRef, triggerRef });

  const withOverall = isAdmin && branches.length > 1;
  const switchable = withOverall || (isManager && branches.length > 1);
  const selectedName = isOverall ? 'Overall' : (branches.find((b) => b.id === branchId)?.name || branchName || 'Select branch');

  if (!switchable) {
    if (!branchName) return null;
    return (
      <div className={`${TRIGGER_BASE} cursor-default`}>
        <Icon name="Building2" size={16} className="hidden sm:block text-text-tertiary shrink-0" />
        <span className="text-body-medium text-text-primary truncate">{branchName}</span>
      </div>
    );
  }

  const choose = (id) => {
    switchBranch(id);
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const rowBase = 'w-full h-9 flex items-center gap-2 px-2.5 rounded-spa text-left text-body-regular text-text-primary hover:bg-black/4 focus:bg-black/4 focus:outline-hidden';

  return (
    <div className="relative min-w-0 flex">
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        onClick={() => setIsOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={`min-w-0 ${isOpen ? 'bg-black/4' : ''}`}
      >
        <Icon name={isOverall ? 'Globe' : 'Building2'} size={16} className="hidden sm:block text-text-tertiary shrink-0" />
        <span className="truncate">{selectedName}</span>
        <Icon name="ChevronDown" size={14} className="text-text-tertiary shrink-0" />
      </Button>
      {isOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Switch ${wordBranch()}`}
          className={`absolute left-0 top-[calc(50%+32px)] min-w-[240px] z-dropdown ${MENU_CARD}`}
        >
          {withOverall && (
            <>
              <button
                type="button"
                role="menuitem"
                aria-checked={isOverall}
                onClick={() => choose(OVERALL_BRANCH_ID)}
                className={`${rowBase} h-auto! py-2`}
              >
                <Icon name="Globe" size={16} className="text-text-tertiary shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-body-regular">Overall</span>
                  <span className="block text-caption-1-regular text-text-tertiary mt-0.5">All {wordBranches()} · read-only</span>
                </span>
                {isOverall && <Icon name="Check" size={16} className="text-text-primary shrink-0" />}
              </button>
              <div className="my-1.5 h-px bg-border" />
            </>
          )}
          <p className="px-2.5 pt-1 pb-1.5 text-caption-2-regular font-body font-body-medium uppercase tracking-wider text-text-tertiary">{wordBranchesCap()}</p>
          <div className="max-h-72 overflow-y-auto">
            {branches.map((b) => {
              const selected = !isOverall && branchId === b.id;
              return (
                <Button
                  key={b.id}
                  variant="ghost"
                  size="sm"
                  role="menuitem"
                  aria-checked={selected}
                  onClick={() => choose(b.id)}
                  className={`w-full justify-start ${b.is_active ? '' : 'text-text-tertiary'}`}
                >
                  <span className="flex w-full items-center gap-2 text-left">
                    <span className="flex-1 min-w-0 truncate">{b.name}</span>
                    {!b.is_active && (
                      <span className="text-caption-2-regular px-1.5 py-0.5 rounded-sm bg-black/5 text-text-tertiary shrink-0">Inactive</span>
                    )}
                    {selected && <Icon name="Check" size={16} className="text-text-primary shrink-0" />}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default BranchSwitcher;
