/**
 * 시니어 UI 2단계 (Tim 2026-12-18, 검토 얼굴 사진): what a good face photo is, as two small drawings instead of three
 * lines to read — ✓ one person, face to the front; ✗ sunglasses, more than one person.
 */
function Person({ x, glasses = false, scale = 1 }: { x: number; glasses?: boolean; scale?: number }) {
  return (
    <g transform={`translate(${x} 0) scale(${scale})`}>
      <circle cx="0" cy="30" r="13" fill="#f3e3d3" stroke="#1c1917" strokeWidth="2" />
      <path d="M-24 74c2-17 12-26 24-26s22 9 24 26" fill="#e7e1d6" stroke="#1c1917" strokeWidth="2" />
      {glasses ? (
        <path d="M-10 28h8M2 28h8" stroke="#1c1917" strokeWidth="6" strokeLinecap="round" />
      ) : (
        <>
          <circle cx="-5" cy="28" r="1.6" fill="#1c1917" />
          <circle cx="5" cy="28" r="1.6" fill="#1c1917" />
          <path d="M-4 35q4 3 8 0" stroke="#1c1917" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </>
      )}
    </g>
  );
}

export function FaceGuide() {
  return (
    <div className="k-faceg">
      <figure>
        <svg viewBox="0 0 100 76" role="img" aria-label="좋은 사진: 혼자, 얼굴이 정면으로 보이는 사진">
          <rect x="1" y="1" width="98" height="74" rx="10" fill="#fff" stroke="#0f4c45" strokeWidth="2" />
          <Person x={50} />
        </svg>
        <figcaption>
          <b className="ok">✓ 좋은 사진</b>
          혼자, 얼굴이 정면으로
        </figcaption>
      </figure>
      <figure>
        <svg viewBox="0 0 100 76" role="img" aria-label="피할 사진: 선글라스를 쓰거나 여러 사람이 함께 나온 사진">
          <rect x="1" y="1" width="98" height="74" rx="10" fill="#fff" stroke="#a8a29e" strokeWidth="2" />
          <Person x={34} glasses scale={0.9} />
          <Person x={68} scale={0.9} />
        </svg>
        <figcaption>
          <b className="no">✗ 피할 사진</b>
          선글라스·마스크, 여러 사람
        </figcaption>
      </figure>
    </div>
  );
}
