import { httpStatus } from '@solidjs/web';

export default function NotFound() {
  httpStatus(404, 'Not Found');
  return (
    <main class="mx-auto max-w-xl p-6">
      <h1 class="text-2xl font-semibold">Page not found</h1>
      <p class="mt-2 text-slate-600">
        <a class="underline" href="/">
          Go to the home page
        </a>
      </p>
    </main>
  );
}
