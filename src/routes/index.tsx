export default function Home() {
  return (
    <main class="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-4 p-6">
      <h1 class="text-3xl font-semibold text-brand-700">Scholar Analytics</h1>
      <p class="text-slate-700">
        School management for CBC Junior Secondary Schools in Kenya. This is the clean-room rebuild:
        milestone 1 (scaffold) is running.
      </p>
      <p class="text-sm text-slate-500">
        Health check:{' '}
        <a class="underline" href="/api/health">
          /api/health
        </a>
      </p>
    </main>
  );
}
