import React, { useMemo } from 'react';
import QuickCreatePanel from './QuickCreatePanel';
import BookPrivatePanel from './BookPrivatePanel';
import { useIndustry } from '../../../../hooks/useIndustry';

// "New booking": a fitness studio has its own private session form. Editing a booking and adding to one keep the shared form everywhere.
const NewBookingPanel = (props) => {
  const { isFitness } = useIndustry();
  const { slotInfo } = props;
  const opening = useMemo(() => crypto.randomUUID(), [slotInfo]); // eslint-disable-line react-hooks/exhaustive-deps -- every opening starts clean
  const own = isFitness && slotInfo && !slotInfo.edit && !slotInfo.lockedClient && !slotInfo.joinVisitOfBookingId;
  return own ? <BookPrivatePanel key={opening} {...props} /> : <QuickCreatePanel {...props} />;
};

export default NewBookingPanel;
