// Shows the Bognot Family Superheroes picture as a small banner
// at the top of the player's phone, above the game.
export default function PlayLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <div className="relative w-full max-w-md mx-auto flex-shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/heroes-bg.jpg"
          alt="The Bognot Family Superheroes"
          className="w-full h-auto block"
        />
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-b from-transparent to-midnight/90"
        />
      </div>
      <div className="flex-1 flex flex-col [&>main]:!min-h-0 [&>main]:flex-1">{children}</div>
    </div>
  );
}
