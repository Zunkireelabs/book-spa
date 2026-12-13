// BoardUI's SegmentedControl / Tabs measure with ResizeObserver, which jsdom lacks.
// Per-test stubs (assigned in a test file) still win over this one.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
