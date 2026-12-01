export default function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <div className="w-full max-w-xl rounded-xl border bg-card p-10 shadow-sm">
        <p className="text-sm font-semibold tracking-tight text-primary">roister</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">
          Lead List Qualification
        </h1>
        <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
          Bootstrap complete. The campaign workspace, CSV/ICP ingestion and the
          qualification pipeline are being built.
        </p>
        <div className="mt-6 h-2 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full w-1/5 rounded-full bg-primary" />
        </div>
      </div>
    </main>
  );
}
