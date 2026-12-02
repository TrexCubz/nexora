// Placeholder body: the remaining Stitch modules (sidebar, chart, order book, positions, AI panel) are ported next,
// each bound to a real data source. Until then nothing here shows market or account numbers.
export default function Home() {
  return (
    <main className="pt-24 px-space-lg pb-space-lg">
      <section className="bg-surface-container-low rounded p-space-lg max-w-3xl">
        <h1 className="font-headline-md text-headline-md text-secondary">Terminal modules</h1>
        <p className="mt-space-sm text-on-surface-variant">
          The trading dashboard from the Stitch design is being ported module by module. The header above shows live
          service state; values without a connected data source are shown as —.
        </p>
      </section>
    </main>
  );
}
