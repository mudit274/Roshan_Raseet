export function ReceiptQrSvg({ seed }: { seed: number }) {
  const cells: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 21; x++) {
      const finder = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
      const hash = Math.sin((x + 1) * 12.9898 + (y + 1) * 78.233 + seed * 3.17) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const on = finder
        ? x % 6 === 0 ||
          y % 6 === 0 ||
          x === 14 ||
          x === 20 ||
          y === 14 ||
          y === 20 ||
          (x % 7 > 1 && x % 7 < 5 && y % 7 > 1 && y % 7 < 5)
        : frac > 0.52;
      if (on) cells.push({ x, y });
    }
  }

  return (
    <svg viewBox="0 0 21 21" className="h-[54px] w-[54px] flex-none" aria-hidden="true">
      <rect width="21" height="21" fill="#F6F1E1" />
      {cells.map((c) => (
        <rect key={`${c.x}-${c.y}`} x={c.x} y={c.y} width="1" height="1" fill="#17221A" />
      ))}
    </svg>
  );
}
