/** The Scalivo mark turning over while something loads. The motion is `.logo-turn` in globals.css. */
export function LogoLoader() {
  return (
    <div role="status" className="flex justify-center py-16">
      <img src="/brand/scalivo-mark.svg" alt="Loading" width={38} height={44} className="logo-turn" />
    </div>
  );
}
