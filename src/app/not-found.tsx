import Link from "next/link";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-background text-foreground">
      <div className="space-y-4 text-center">
        <h1 className="font-display text-2xl">Page not found</h1>
        <Link href="/" className="underline">Return to Talent Lab</Link>
      </div>
    </main>
  );
}
