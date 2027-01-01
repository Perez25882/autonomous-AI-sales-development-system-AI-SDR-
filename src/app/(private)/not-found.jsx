import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="message">
      <h1>Not found</h1>
      <p>This item does not exist, or it was deleted.</p>
      <Link href="/">Back to Today</Link>
    </section>
  );
}
