'use client';

export default function ErrorPage({ reset }) {
  return (
    <main className="narrow message" role="alert">
      <h1>This page could not load</h1>
      <p>Nothing was changed. Try again, and check the server log if it keeps happening.</p>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
