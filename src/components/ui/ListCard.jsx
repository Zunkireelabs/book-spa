// A table in a card: how many rows on the left, filters on the right.
export default function ListCard({ count, noun, plural = `${noun}s`, filters, children }) {
  return (
    <section className="rounded-2xl border border-separator-border">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator-border p-3">
        <p className="flex items-baseline gap-2 text-body-medium"><span className="text-text-tertiary">Total Results</span><span className="tabular-nums text-text-primary">{`${count} ${count === 1 ? noun : plural}`}</span></p>
        <div className="flex flex-wrap items-center gap-2">{filters}</div>
      </div>
      <div className="px-1 pb-1">{children}</div>
    </section>
  );
}
