// Shows the Bognot Family Superheroes picture behind this screen,
// with a dark shade on top so the text and numbers stay easy to read.
export default function HeroBackgroundLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div
        aria-hidden
        className="fixed inset-0 -z-10 bg-cover bg-center"
        style={{ backgroundImage: "url('/heroes-bg.jpg')" }}
      />
      <div
        aria-hidden
        className="fixed inset-0 -z-10 bg-gradient-to-b from-midnight/60 via-midnight/50 to-midnight/80"
      />
      {children}
    </>
  );
}
