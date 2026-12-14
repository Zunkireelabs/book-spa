import { Dropdown, DropdownTrigger, DropdownPopover, DropdownItem, DropdownGroup, DropdownDivider } from 'components/base/dropdown/dropdown';
import React, { useState } from 'react';
import { wordBranch, wordBranches, wordBranchesCap } from '../../utils/industryTerms';
import Icon from '../AppIcon';
import { useBranch, OVERALL_BRANCH_ID } from 'contexts/BranchContext';

const TRIGGER_BASE = 'h-(--control-h) flex items-center gap-2 px-2 -ml-2 rounded-spa-lg min-w-0';

// Workspace-style branch switcher. Admins get "Overall" + every branch, multi-branch managers
// get their accessible branches, single-branch managers and staff see the name as plain text.
const BranchSwitcher = () => {
  const { branchId, branchName, branches, isAdmin, isManager, isOverall, switchBranch } = useBranch();
  const [isOpen, setIsOpen] = useState(false);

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
  };

  return (
    <Dropdown isOpen={isOpen} onOpenChange={setIsOpen}>
      <DropdownTrigger
        aria-label={`Switch ${wordBranch()}`}
        className={`min-w-0 h-8 flex items-center gap-1.5 px-2 -ml-2 rounded-lg text-body-medium text-text-primary hover:bg-black/4 ${isOpen ? 'bg-black/4' : ''}`}
      >
        <Icon name={isOverall ? 'Globe' : 'Building2'} size={16} className="hidden sm:block text-text-tertiary shrink-0" />
        <span className="truncate">{selectedName}</span>
        <Icon name="ChevronDown" size={14} className="text-text-tertiary shrink-0" />
      </DropdownTrigger>
      <DropdownPopover aria-label={`Switch ${wordBranch()}`} placement="bottom start" variant="compact" className="w-auto min-w-[200px]">
        {withOverall && (
          <>
            <DropdownItem className="text-body-medium" selected={isOverall} onSelect={() => choose(OVERALL_BRANCH_ID)}>
              <Icon name="Globe" size={16} className="text-text-tertiary shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block">Overall</span>
                <span className="block text-caption-1-regular text-text-tertiary">All {wordBranches()} · read-only</span>
              </span>
            </DropdownItem>
            <DropdownDivider />
          </>
        )}
        <DropdownGroup label={wordBranchesCap()}>
          {branches.map((b) => (
            <DropdownItem key={b.id} className="text-body-medium" selected={!isOverall && branchId === b.id} onSelect={() => choose(b.id)}>
              <span className={`flex-1 min-w-0 truncate ${b.is_active ? '' : 'text-text-tertiary'}`}>{b.name}</span>
              {!b.is_active && <span className="text-caption-2-regular px-1.5 py-0.5 rounded-sm bg-black/5 text-text-tertiary shrink-0">Inactive</span>}
            </DropdownItem>
          ))}
        </DropdownGroup>
      </DropdownPopover>
    </Dropdown>
  );
};

export default BranchSwitcher;
