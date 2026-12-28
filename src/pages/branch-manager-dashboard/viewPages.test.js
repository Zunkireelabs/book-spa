import { describe, it, expect } from 'vitest';
import { VIEW_FILES, settingsFile, reportsFile } from './viewPages';
import { REPORT_VIEWS } from './components/Reports/reportRegistry';
import { SETTINGS_VIEWS } from './components/Settings/settingsRegistry';

const listed = (file) => VIEW_FILES.find(([f]) => f === file)[1].split(' ');

describe('viewPages view lists', () => {
  it('cover every registry view, so a direct URL starts the frame with the page', () => {
    expect([...REPORT_VIEWS].filter((v) => !listed(reportsFile).includes(v))).toEqual([]);
    expect([...SETTINGS_VIEWS].filter((v) => !listed(settingsFile).includes(v))).toEqual([]);
  });
});
