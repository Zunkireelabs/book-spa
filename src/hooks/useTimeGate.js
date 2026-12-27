import { createContext, useCallback, useState } from 'react';

// A half-typed or empty time sends no onChange, so the caller still holds the OLD time. A form that saves one wraps itself in
// TimeGateContext and keeps Save off while `incomplete` is true. TimeBoxInput reports into it.
export const TimeGateContext = createContext(null);
export const useTimeGate = () => {
  const [open, setOpen] = useState(0);
  const report = useCallback((d) => setOpen((n) => n + d), []);
  return [open > 0, report];
};
