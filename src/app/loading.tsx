export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="grid min-h-[40vh] place-items-center">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-primary" />
    </div>
  );
}
