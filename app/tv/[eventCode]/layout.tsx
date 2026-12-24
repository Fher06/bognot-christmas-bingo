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
        className="fixed inset-0 -z-10 bg-gradient-to-b from-midnight/50 via-midnight/40 to-midnight/75"
      />
      {children}
    </>
  );
}
